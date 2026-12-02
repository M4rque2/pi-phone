import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { phoneHome, fileSafe, homePaths, settings, type Launch } from "./config.js";
import { findDevice, syncRegistry } from "./devices.js";
import { readJson, writeFileEnsured } from "./json.js";
import type { Phone } from "./phone.js";
import { sleep } from "./process.js";
import { appendLine, formatLine } from "./stream.js";

/** 抓包自己的状态，和手机是否已绑定是两回事（§6.2）。 */
export type CaptureState = "不可用" | "未启动" | "已接好" | "已断开" | "失败";

/** 工作区里 apps/<app>/capture.json 的内容。 */
export interface AppConfig {
  /** app 的包名，也是主进程的进程名。 */
  package: string;
  /** 要入库的 API：URL 的路径，`*` 匹配任意一段字符。 */
  apis?: string[];
}

export function readAppConfig(workspace: string, app: string): AppConfig | undefined {
  const file = path.join(workspace, "apps", app, "capture.json");
  return fs.existsSync(file) ? readJson<AppConfig>(file) : undefined;
}

// frida 不是 package 的依赖（§14.3），这里只声明用到的那一小部分接口。
interface Signal<H> {
  connect(handler: H): void;
}
interface FridaMessage {
  type: "send" | "error";
  payload?: unknown;
  description?: string;
  stack?: string;
}
interface FridaScript {
  message: Signal<(message: FridaMessage, data: Buffer | null) => void>;
  logHandler: (level: string, text: string) => void;
  load(): Promise<void>;
  unload(): Promise<void>;
}
interface FridaSession {
  detached: Signal<(reason: string) => void>;
  createScript(source: string, options?: { name?: string }): Promise<FridaScript>;
  detach(): Promise<void>;
}
interface FridaModule {
  getDevice(id: string, options?: { timeout?: number }): Promise<{ attach(pid: number): Promise<FridaSession> }>;
}

/** 抓包的某一项前提不满足。state 是抓包因此落到的状态。 */
class Unmet extends Error {
  constructor(
    readonly state: "不可用" | "失败",
    reason: string,
  ) {
    super(reason);
  }
}

/** 其余前提都满足，只是目标 app 现在没有在运行。 */
class NotRunning extends Unmet {
  constructor(
    readonly app: string,
    reason: string,
  ) {
    super("失败", reason);
  }
}

/** 接上之后不到这么久就断开，算"刚接上就断"。 */
const QUICK_MS = 15_000;
/** 连续这么多次刚接上就断，就不再自动重接：多半是 hook 让 app 崩溃，重接只会再崩一次。 */
const QUICK_LIMIT = 2;
/** 自动重接时，目标 app 在运行却接不上，最多试这么多次。 */
const REATTACH_LIMIT = 3;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

let frida: { module: FridaModule; version: string } | undefined;

/** 第一次启动抓包时才加载宿主机上的 frida 模块。 */
async function loadFrida(): Promise<{ module: FridaModule; version: string }> {
  if (frida) return frida;
  const dir = settings.frida;
  const manifest = path.join(dir, "package.json");
  const install = `抓包是可选的；要用的话在宿主机上装一个和手机上 frida server 同版本的 frida 模块（例如 npm install --prefix "${phoneHome}" frida@<版本>），或者在 ${homePaths.config} 里用 "frida" 指到已有的模块目录。`;
  if (!fs.existsSync(manifest)) throw new Unmet("不可用", `宿主机上没有装 frida 模块（${dir} 不存在）。${install}`);
  const pkg = readJson<{ version: string; main: string }>(manifest);
  try {
    frida = { module: (await import(pathToFileURL(path.join(dir, pkg.main)).href)) as FridaModule, version: pkg.version };
  } catch (error) {
    throw new Unmet("不可用", `宿主机上的 frida 模块（${dir}）加载不了：${message(error)}`);
  }
  return frida;
}

/** 请求头、响应头只留这些，其余的（Cookie、Authorization、各种签名头）不落盘。 */
const HEADERS = new Set(["content-type", "content-length", "content-encoding", "accept", "accept-language", "user-agent"]);
/** URL 和表单里名字像凭据的参数，值换成 REDACTED。 */
const CREDENTIAL = /token|session|auth(?!or)|secret|passw|pwd|cookie|credential|(^|[_-])(sid|key|sign|sig|signature)($|[_-])/i;

function keepHeaders(headers: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, value] of Object.entries((headers ?? {}) as Record<string, unknown>)) {
    if (HEADERS.has(name.toLowerCase())) result[name.toLowerCase()] = String(value);
  }
  return result;
}

function scrubUrl(url: URL): string {
  for (const name of new Set(url.searchParams.keys())) if (CREDENTIAL.test(name)) url.searchParams.set(name, "REDACTED");
  return url.href;
}

function scrubForm(form: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(form).map(([name, value]) => [name, CREDENTIAL.test(name) ? "REDACTED" : value]));
}

const DETACH: Record<string, string> = {
  "application-requested": "连接被主动关闭",
  "process-replaced": "目标进程被替换",
  "process-terminated": "目标 app 的进程结束了",
  "connection-terminated": "和 frida server 的连接断了",
  "device-lost": "手机断开了",
};

/** 等一个 Frida 调用，最多等 ms。按时完成返回 null，否则返回出了什么问题。 */
function within(promise: Promise<unknown>, ms: number): Promise<string | null> {
  return Promise.race([promise.then(() => null, message), sleep(ms).then(() => `超过 ${ms} ms 没有返回`)]);
}

/** 数据文件里一行的索引，给 capture_list / capture_get 用。 */
interface Entry {
  seq: number;
  time: string;
  kind: "response" | "media";
  method: string;
  status: number;
  size: number;
  host: string;
  path: string;
  offset: number;
  length: number;
}

/** 数据文件每一行里和索引相同的那几项。 */
const INDEX = ["seq", "time", "kind", "method", "status", "size", "host", "path"] as const;

interface Target {
  app: string;
  package: string;
  pid: number;
  apis: RegExp[];
}

/**
 * 抓包（§6.2）：把工作区的 apps/<app>/hook.js 加载进目标 app，hook 用 send() 发回来的响应原样写到实例目录。
 * 有 task 的会话只写 capture.json 清单内的 API（入库）；没有 task 的会话全部都写（探索）。
 * 接上之后意外断开的，等目标 app 再次运行起来自动重新接上，中间这一段记为缺口。
 */
export class Capture {
  state: CaptureState = "未启动";
  reason: string | null = null;

  private readonly mode: "ingest" | "explore";
  private readonly dataName: string;
  private readonly dataFile: string;
  private readonly eventsFile: string;
  private entries: Entry[] = [];
  private bytes = 0;
  private target: Target | null = null;
  private live: { session: FridaSession; script: FridaScript } | null = null;
  /** 等着自动接上的 app：它的主进程一出现就接。不等时是 null。 */
  private pending: string | null = null;
  /** 连续几次刚接上就断。 */
  private quick = 0;
  /** 自动重接连续失败了几次。 */
  private failures = 0;
  /** 入库方式下，不在清单里、没有写入的响应数。 */
  private notListed = 0;
  private hook = { ready: 0, warnings: 0, errors: 0, last_problem: null as string | null };

  constructor(
    private readonly launch: Launch,
    private readonly rel: (...parts: string[]) => string,
  ) {
    this.mode = launch.task ? "ingest" : "explore";
    this.dataName = this.mode === "ingest" ? "capture.jsonl" : "capture-explore.jsonl";
    this.dataFile = path.join(launch.instanceDir, this.dataName);
    this.eventsFile = path.join(launch.instanceDir, "capture-events.jsonl");
    this.loadExisting();
  }

  /** 恢复的会话：把之前写下的数据重新建成索引；上一个进程没来得及记断开的，补记成缺口。 */
  private loadExisting(): void {
    // 上一个进程写到一半被强行结束时，文件末尾会留下不完整的一行（§5.3）。它不是一条记录，下游也不会读它；
    // 去掉它，免得接着追加的那一行和它连在一起。
    if (fs.existsSync(this.eventsFile)) {
      const events = fs.readFileSync(this.eventsFile);
      const complete = events.lastIndexOf(0x0a) + 1;
      if (complete < events.length) fs.truncateSync(this.eventsFile, complete);
    }
    if (fs.existsSync(this.dataFile)) {
      const data = fs.readFileSync(this.dataFile);
      let start = 0;
      for (let end = data.indexOf(0x0a); end >= 0; end = data.indexOf(0x0a, start)) {
        const line = JSON.parse(data.toString("utf8", start, end)) as Entry;
        this.entries.push({ ...INDEX.reduce((entry, key) => ({ ...entry, [key]: line[key] }), {} as Entry), offset: start, length: end + 1 - start });
        start = end + 1;
      }
      if (start < data.length) {
        fs.truncateSync(this.dataFile, start);
        this.event("truncated", { file: this.dataName, bytes: data.length - start, reason: "末尾有一行没有写完，已去掉" });
      }
      this.bytes = start;
    }
    const last = this.events().at(-1);
    if (last && last.event !== "detached") {
      this.event("detached", {
        reason: "上一个手机控制程序进程结束时抓包还接着，没有来得及断开",
        gap_from: this.entries.at(-1)?.time ?? last.time,
      });
    }
  }

  private events(): Record<string, any>[] {
    if (!fs.existsSync(this.eventsFile)) return [];
    const events = fs.readFileSync(this.eventsFile, "utf8").split("\n").filter(Boolean);
    return events.map((line) => JSON.parse(line) as Record<string, any>).filter((e) => e.event === "attached" || e.event === "detached");
  }

  private event(event: string, detail: Record<string, unknown>): void {
    appendLine(this.eventsFile, { event, ...detail });
  }

  // ---------------------------------------------------------------- 接上与断开

  /**
   * 按 §6.2 的顺序检查各项前提，接上目标 app。接没接上看 state。
   * wait：只差目标 app 没在运行时，等它运行起来再自动接上（任务启动时程序自己接抓包用）。
   */
  async start(phone: Phone, options: { app?: string; open: boolean; wait?: boolean }): Promise<void> {
    try {
      await this.connect(phone, options);
    } catch (error) {
      const reason = phone.redact(message(error));
      if (this.live) throw new Error(`${reason}
抓包还接着 ${this.target!.app}，没有变化。`);
      // 本来就在等这个 app 的，接着等
      this.pending = error instanceof NotRunning && (options.wait || this.pending === error.app) ? error.app : null;
      this.state = error instanceof Unmet ? error.state : "失败";
      if (error instanceof NotRunning) {
        this.reason = this.pending
          ? `${reason}它运行起来之后程序会自动接上，不需要再调用 mcp__phone__capture_start。`
          : `${reason}先用 mcp__phone__gui_action 的 open 打开它，再调用 mcp__phone__capture_start。`;
      } else this.reason = reason;
      return;
    }
    this.quick = 0;
  }

  /** 是不是在等目标 app 运行起来好自动接上。 */
  get waiting(): boolean {
    return this.pending !== null && !this.live;
  }

  /**
   * 自动重接（§6.2、§18.2）：抓包意外断开之后，等目标 app 的主进程再次出现就重新接上。
   * 不打开 app，不动屏幕；app 没在运行时什么都不做，下次再看。由会话在每次看过屏幕之后调用，和手机操作排在同一个队里。
   */
  async reattach(phone: Phone): Promise<void> {
    const app = this.pending;
    if (!app || this.live) return;
    const config = readAppConfig(this.launch.workspace, app);
    // 手机这时连不上的话，下次再看
    if (!config || !(await mainPid(phone, config.package).catch(() => null))) return;
    try {
      await this.connect(phone, { app, open: false }, true);
    } catch (error) {
      if (error instanceof NotRunning) return;
      const reason = phone.redact(message(error));
      const giveUp = (error instanceof Unmet && error.state === "不可用") || ++this.failures >= REATTACH_LIMIT;
      if (giveUp) this.pending = null;
      this.state = error instanceof Unmet ? error.state : "失败";
      this.reason = `自动重新接抓包没有成功：${reason}${giveUp ? "\n不再自动重试；处理之后调用 mcp__phone__capture_start。" : ""}`;
      this.event("reattach_failed", { reason, gave_up: giveUp });
    }
  }

  private async connect(phone: Phone, options: { app?: string; open: boolean }, auto = false): Promise<void> {
    const app = options.app ?? this.launch.app;
    if (!app) throw new Unmet("失败", "不知道要抓哪个 app：phone.workspace.json 里没有 app，mcp__phone__capture_start 也没有给 app。");
    const config = readAppConfig(this.launch.workspace, app);
    if (!config) throw new Unmet("失败", `没有 apps/${app}/capture.json。里面至少要写目标 app 的包名：{"package": "…"}。`);
    if (this.live) {
      if (this.target?.package === config.package) return;
      await this.stop(`换成抓 ${app}`);
    }

    const device = findDevice(await syncRegistry(), phone.serial);
    if (device?.capture !== true) {
      throw new Unmet(
        "不可用",
        `条件 1 不满足：设备注册表里没有登记 ${device?.label} 能抓包（capture 不是 true）。确认这台手机已 root、装好 frida server 之后，在 ${homePaths.registry} 里把它的 root 和 capture 改成 true。`,
      );
    }
    const { module, version } = await loadFrida();

    const server = settings.fridaServer;
    if ((await phone.adb(["shell", `test -f ${server}`])).code !== 0) {
      throw new Unmet("不可用", `条件 2 不满足：手机上没有 frida server（${server} 不存在）。要装的是 ${version} 版、和手机 CPU 架构对应的 frida-server。`);
    }
    const onPhone = (await phone.shell(`${server} --version`)).trim();
    if (onPhone !== version) {
      throw new Unmet("不可用", `条件 3 不满足：手机上的 frida server 是 ${onPhone}，宿主机上的 frida 模块是 ${version}，两边版本必须一致。`);
    }

    const name = path.posix.basename(server);
    const running = async () => (await phone.adb(["shell", `pidof ${name}`])).code === 0;
    if (!(await running())) {
      // 输入输出都要重定向掉：转到后台的 frida server 会一直占着 adb shell 的输入输出，adb 就不返回了
      const started = await phone.adb(["shell", `su -c '${server} -D </dev/null >/dev/null 2>&1'`]);
      for (let i = 0; i < 10 && !(await running()); i++) await sleep(500);
      if (!(await running())) {
        const detail = `${started.stdout.toString("utf8")}${started.stderr}`.trim().slice(0, 500);
        throw new Unmet("失败", `条件 4 不满足：frida server 没有在运行，用 su 启动它也没有起来（退出码 ${started.code}）${detail ? `：${detail}` : ""}`);
      }
    }

    const hookFile = path.join(this.launch.workspace, "apps", app, "hook.js");
    if (!fs.existsSync(hookFile)) throw new Unmet("失败", `条件 5 不满足：没有 hook 脚本 apps/${app}/hook.js。`);
    if (options.open) await phone.open(config.package);
    let pid = await mainPid(phone, config.package);
    for (let i = 0; options.open && i < 10 && !pid; i++) {
      await sleep(500);
      pid = await mainPid(phone, config.package);
    }
    if (!pid) {
      throw new NotRunning(app, `条件 5 不满足：${config.package} 没有在运行。`);
    }

    let session: FridaSession;
    try {
      session = await (await module.getDevice(phone.serial, { timeout: 5000 })).attach(pid);
    } catch (error) {
      throw new Unmet("失败", `条件 5 不满足：attach ${config.package} 失败：${message(error)}`);
    }
    try {
      const script = await session.createScript(fs.readFileSync(hookFile, "utf8"), { name: "hook" });
      // frida 默认把 hook 里的 console.log 打到标准输出，那是 MCP 的通道，必须接走
      script.logHandler = (level, text) => this.event("hook_log", { level, text });
      script.message.connect((incoming, data) => this.onMessage(incoming, data));
      this.target = { app, package: config.package, pid, apis: (config.apis ?? []).map(pattern) };
      this.hook = { ready: 0, warnings: 0, errors: 0, last_problem: null };
      this.notListed = 0;
      await script.load();
      this.live = { session, script };
    } catch (error) {
      void session.detach().catch(() => undefined);
      throw new Unmet("失败", `条件 5 不满足：加载 apps/${app}/hook.js 失败：${message(error)}`);
    }
    const attachedAt = Date.now();
    session.detached.connect((reason) => {
      if (this.live?.session !== session) return;
      this.live = null;
      const why = DETACH[reason] ?? reason;
      this.quick = Date.now() - attachedAt < QUICK_MS ? this.quick + 1 : 0;
      const retry = this.quick < QUICK_LIMIT;
      this.pending = retry ? app : null;
      this.state = "已断开";
      this.reason = retry
        ? `抓包连接断开了：${why}。从这时起的数据没有记录。${config.package} 再次运行起来之后程序会自动重新接上（不打开它，不动屏幕）；也可以调用 mcp__phone__capture_start。`
        : `抓包连接断开了：${why}。已经连续 ${QUICK_LIMIT} 次接上不到 ${QUICK_MS / 1000} 秒就断开，不再自动重接：多半是 hook 让 app 崩溃，或者 app 检测到了注入。处理之后调用 mcp__phone__capture_start。`;
      this.event("detached", { reason: why, gap_from: new Date().toISOString(), auto_reattach: retry });
    });
    this.pending = null;
    this.failures = 0;
    this.state = "已接好";
    this.reason = null;
    this.event("attached", { app, package: config.package, pid, mode: this.mode, ...(auto ? { auto_reattach: true } : {}) });
  }

  /** 卸载 hook 并断开。app 和 frida server 照常运行。卸载有时限，到时直接断开，这一段记为缺口。 */
  async stop(why: string): Promise<void> {
    const waiting = this.waiting;
    this.pending = null;
    const live = this.live;
    if (!live) {
      if (waiting) this.reason = `${why}，不再等目标 app 运行起来自动接上。之前的情况：${this.reason}`;
      return;
    }
    this.live = null;
    const from = new Date().toISOString();
    const unload = await within(live.script.unload(), settings.captureUnloadMs);
    await within(live.session.detach(), settings.captureUnloadMs);
    this.state = "已断开";
    this.reason = unload ? `${why}；卸载 hook ${unload}，已直接断开` : why;
    this.event("detached", { reason: this.reason, ...(unload ? { gap_from: from, gap_to: new Date().toISOString() } : {}) });
  }

  /** 进程退出前：只来得及记一笔。 */
  shutdown(): void {
    if (this.live) this.event("detached", { reason: "手机控制程序退出", gap_from: new Date().toISOString() });
  }

  // ---------------------------------------------------------------- hook 发回来的消息

  private onMessage(incoming: FridaMessage, data: Buffer | null): void {
    try {
      if (incoming.type === "error") return this.problem("hook_error", incoming.stack ?? incoming.description ?? "");
      const payload = incoming.payload as Record<string, any> | null;
      switch (payload?.type) {
        case "response":
          return this.onResponse(payload, data);
        case "media":
          return this.onMedia(payload, data);
        case "ready":
          this.hook.ready++;
          return this.event("hook_ready", { detail: payload.detail ?? null });
        case "warning":
          return this.problem("hook_warning", String(payload.message));
        default:
          return this.problem("bad_message", `hook 发来了不认识的消息：${JSON.stringify(payload).slice(0, 500)}`);
      }
    } catch (error) {
      this.problem("bad_message", `处理 hook 的消息时出错：${message(error)}`);
    }
  }

  private problem(event: "hook_error" | "hook_warning" | "bad_message", text: string): void {
    if (event === "hook_warning") this.hook.warnings++;
    else this.hook.errors++;
    this.hook.last_problem = text.slice(0, 1000);
    this.event(event, { message: text });
  }

  private onResponse(payload: Record<string, any>, data: Buffer | null): void {
    const target = this.target!;
    const url = new URL(String(payload.url));
    if (this.mode === "ingest" && !target.apis.some((api) => api.test(url.pathname))) {
      this.notListed++;
      return;
    }
    const body = data ? data.toString("utf8") : typeof payload.body === "string" ? payload.body : null;
    const size = data ? data.length : body !== null ? Buffer.byteLength(body) : Number(payload.size ?? 0);
    const method = String(payload.method ?? "GET");
    const status = Number(payload.status ?? 0);
    this.write(
      { kind: "response", method, status, size, host: url.host, path: url.pathname },
      {
        app: target.app,
        url: scrubUrl(url),
        request: {
          headers: keepHeaders(payload.request_headers),
          ...(payload.request_form ? { form: scrubForm(payload.request_form) } : {}),
          ...(typeof payload.request_body === "string" ? { body: payload.request_body } : {}),
        },
        response: {
          headers: keepHeaders(payload.response_headers),
          mime: payload.mime ?? null,
          size,
          body_state: payload.body_state ?? (body === null ? "metadata_only" : "complete"),
          body,
        },
      },
    );
  }

  /** 随抓包取下的媒体文件：字节存到 media/<产物类型>/，数据文件里记一行。 */
  private onMedia(payload: Record<string, any>, data: Buffer | null): void {
    if (!data) return this.problem("bad_message", "hook 发来的 media 消息没有带字节");
    const url = new URL(String(payload.url));
    const kind = fileSafe(String(payload.kind ?? "file"));
    const sha256 = crypto.createHash("sha256").update(data).digest("hex");
    const extension = /^\.[A-Za-z0-9]{1,5}$/.exec(path.posix.extname(String(payload.name ?? url.pathname)))?.[0] ?? "";
    const name = `${sha256.slice(0, 32)}${extension}`;
    const file = path.join(this.launch.instanceDir, "media", kind, name);
    if (!fs.existsSync(file)) writeFileEnsured(file, data);
    this.write(
      { kind: "media", method: "-", status: 0, size: data.length, host: url.host, path: url.pathname },
      { app: this.target!.app, url: scrubUrl(url), mime: payload.mime ?? null, media_kind: kind, file: this.rel("media", kind, name), sha256 },
    );
  }

  private write(index: Omit<Entry, "seq" | "time" | "offset" | "length">, rest: Record<string, unknown>): void {
    const seq = this.entries.length + 1;
    const { time, line } = formatLine({ seq, ...index, ...rest });
    fs.appendFileSync(this.dataFile, line);
    const length = Buffer.byteLength(line);
    this.entries.push({ seq, time, ...index, offset: this.bytes, length });
    this.bytes += length;
  }

  // ---------------------------------------------------------------- 只读的三个工具

  status(): Record<string, unknown> {
    const counts = new Map<string, number>();
    for (const entry of this.entries) {
      const key = entry.kind === "media" ? "（媒体文件）" : `${entry.host}${entry.path}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const ranked = [...counts].sort((a, b) => b[1] - a[1]);
    const gaps: { from: string; to: string | null; reason: string }[] = [];
    for (const event of this.events()) {
      const open = gaps.at(-1);
      if (event.event === "attached" && open && open.to === null) open.to = event.time;
      if (event.event === "detached" && event.gap_from) gaps.push({ from: event.gap_from, to: event.gap_to ?? null, reason: event.reason });
    }
    return {
      state: this.state,
      ...(this.reason ? { reason: this.reason } : {}),
      ...(this.waiting ? { auto_reattach: `在等 ${this.pending} 运行起来，之后自动接上` } : {}),
      mode: this.mode === "ingest" ? "入库：只写 capture.json 清单内的 API" : "探索：全部请求都写",
      ...(this.target ? { app: this.target.app, package: this.target.package } : {}),
      file: this.rel(this.dataName),
      total: this.entries.length,
      by_api: Object.fromEntries(ranked.slice(0, 30)),
      ...(ranked.length > 30 ? { more_apis: ranked.length - 30 } : {}),
      ...(this.mode === "ingest" ? { not_listed: this.notListed } : {}),
      hook: this.hook,
      gaps,
    };
  }

  /** 列出抓到的请求，一条一行，不含响应体。不给 offset 时给最新的 limit 条。 */
  list(filter: string | undefined, offset: number | undefined, limit: number): Record<string, unknown> {
    const matched = filter ? this.entries.filter((entry) => `${entry.host}${entry.path}`.includes(filter)) : this.entries;
    const from = offset ?? Math.max(0, matched.length - limit);
    const page = matched.slice(from, from + limit);
    return {
      total: this.entries.length,
      matched: matched.length,
      offset: from,
      columns: "序号 时间 方法 状态码 大小（字节） 主机和路径",
      items: page.map((e) => `#${e.seq} ${e.time.slice(11, 19)} ${e.kind === "media" ? "media" : e.method} ${e.status} ${e.size} ${e.host}${e.path}`),
    };
  }

  /** 把一条的详情写成多行的 JSON 文件，返回路径和一句摘要。响应体是 JSON 时展开，方便按行读。 */
  get(seq: number): Record<string, unknown> {
    const entry = this.entries[seq - 1];
    if (!entry) throw new Error(`没有序号 ${seq} 的记录，现在一共 ${this.entries.length} 条。序号看 mcp__phone__capture_list。`);
    const buffer = Buffer.alloc(entry.length);
    const fd = fs.openSync(this.dataFile, "r");
    fs.readSync(fd, buffer, 0, entry.length, entry.offset);
    fs.closeSync(fd);
    const line = JSON.parse(buffer.toString("utf8")) as Record<string, any>;
    let shape = "";
    if (typeof line.response?.body === "string") {
      const text: string = line.response.body;
      try {
        const parsed: unknown = JSON.parse(text);
        line.response.body = parsed;
        if (parsed && typeof parsed === "object") shape = `，JSON 顶层 key：${Object.keys(parsed).slice(0, 20).join("、")}`;
      } catch {
        line.response.body = text.split("\n").flatMap((row) => row.match(/.{1,500}/gs) ?? [""]);
        shape = "，不是 JSON，按行切开存的";
      }
    }
    const name = `${seq}.json`;
    writeFileEnsured(path.join(this.launch.instanceDir, "capture-detail", name), `${JSON.stringify(line, null, 2)}\n`);
    return {
      path: this.rel("capture-detail", name),
      summary:
        entry.kind === "media"
          ? `媒体文件 ${line.file}，${entry.size} 字节，来自 ${entry.host}${entry.path}`
          : `${entry.method} ${entry.host}${entry.path} → ${entry.status}，响应体 ${entry.size} 字节（${line.response.body_state}）${shape}。用 read 读这个文件。`,
    };
  }
}

/** capture.json 里的一条 API → 匹配 URL 路径的正则。 */
function pattern(api: string): RegExp {
  return new RegExp(`^${api.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replaceAll("*", ".*")}$`);
}

/** 按完整的进程名找主进程：名字就是包名、父进程是 zygote 的那一个。带冒号的是子进程，同名但父进程不是 zygote 的是沙箱进程。 */
async function mainPid(phone: Phone, packageName: string): Promise<number | null> {
  const rows = (await phone.shell("ps -A -o PID,PPID,NAME")).split("\n").map((row) => row.trim().split(/\s+/));
  const names = new Map(rows.map(([pid, , name]) => [pid, name]));
  const main = rows.find(([, ppid, name]) => name === packageName && names.get(ppid)?.startsWith("zygote"));
  return main ? Number(main[0]) : null;
}
