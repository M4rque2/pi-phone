#!/usr/bin/env node
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { readLaunch } from "./config.js";
import { readJson, writeJsonAtomic } from "./json.js";
import { KEYS } from "./phone.js";
import { ACTIONS, Session, type ToolOutput } from "./session.js";

const launch = readLaunch();
const session = new Session(launch);
const version = readJson<{ version: string }>(fileURLToPath(new URL("../package.json", import.meta.url))).version;

const hasTemplate = fs.existsSync(path.join(launch.instanceDir, "records.template.json"));

const server = new McpServer(
  { name: "phone", version },
  {
    instructions: [
      "手机控制：看屏幕、操作手机、读界面层级、提交记录、请求人工接管、管理手机绑定、抓包。",
      `本次会话的实例目录：${session.rel()}（相对工作区）。截图在 screenshots/，界面层级在 ui/，动作日志是 actions.jsonl。`,
      launch.task
        ? "抓包是可选的：接好之后，app 的接口响应里只有 apps/<app>/capture.json 清单内的写进实例目录的 capture.jsonl。"
        : "抓包是可选的：这个会话没有任务，接好之后 app 的全部接口响应都写进实例目录的 capture-explore.jsonl，用来摸清有哪些接口。",
      hasTemplate ? "本次会话有记录模板，采到的数据用 record_append 提交。" : "本次会话没有记录模板，不提供 record_append。",
      "坐标一律是 0..1000 的整数归一化坐标，不是截图的像素：横、纵轴分别按当前 observation 截图的 width、height 归一化。(0,0) 是左上角，(1000,1000) 是右下边界，(500,500) 是中心。",
      "每帧截图的实际像素尺寸见每次 observation 的 width/height，以它为准。",
    ].join("\n"),
  },
);

type Content = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };

function result(output: ToolOutput): { content: Content[]; isError?: boolean } {
  const content: Content[] = [{ type: "text", text: output.text }];
  if (output.image) content.push({ type: "image", data: output.image, mimeType: "image/png" });
  return { content, ...(output.isError ? { isError: true } : {}) };
}

/** 工具出错时把原因如实交给模型，不重试。 */
async function reply(fn: () => ToolOutput | Promise<ToolOutput>) {
  try {
    return result(await fn());
  } catch (error) {
    return result({ isError: true, text: error instanceof Error ? error.message : String(error) });
  }
}

const point = (what: string) => z.array(z.number()).describe(`${what}，[x, y]，0..1000 的整数，按当前 observation 的 width/height 归一化`);

server.registerTool(
  "gui_observe",
  {
    description: "截一张当前屏幕，得到新的 observation_id。屏幕灭着会先点亮。之前的 observation 随即作废。",
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  () => reply(() => session.guiObserve()),
);

server.registerTool(
  "gui_action",
  {
    description: [
      "在手机上执行一个动作，返回回执和动作之后的截图（新的 observation_id）。",
      "observation_id 必须是最新的那个；过期时不执行，先 gui_observe。",
      "动作：click / long_press / double_tap（coordinate）；swipe（start、end，可选 duration_ms，拖拽用长一点的时间）；",
      `type（text，往当前焦点输入，不带回车）；key（key：${Object.keys(KEYS).join(" / ")}）；open（app：别名或包名）；wait（seconds）。`,
      "回执里 execution_status 只说明 adb 命令执行了，effect_status 永远是 unverified：动作有没有达到预期，要看返回的截图自己判断。",
    ].join("\n"),
    inputSchema: {
      observation_id: z.string().describe("这个动作所依据的 observation"),
      expectation: z.string().describe("预期这个动作之后屏幕上出现什么"),
      action: z.enum(ACTIONS),
      coordinate: point("click / long_press / double_tap 的位置").optional(),
      start: point("swipe 的起点").optional(),
      end: point("swipe 的终点").optional(),
      duration_ms: z.number().optional().describe("swipe / long_press 的时长，毫秒"),
      text: z.string().optional().describe("type 要输入的文本"),
      key: z.string().optional().describe("key 的按键名"),
      app: z.string().optional().describe("open 的 app 别名或包名"),
      seconds: z.number().optional().describe("wait 的秒数"),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
  (input) => reply(() => session.guiAction(input)),
);

server.registerTool(
  "gui_tree",
  {
    description: "把当前屏幕的界面层级（文字、描述、resource-id、可交互属性、0..1000 的区域坐标）写到实例目录的 ui/ 下，返回文件路径，用 read 读。不改变屏幕，不让 observation 失效。界面一直在动（视频、动画）时可能拿不到。",
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  () => reply(() => session.guiTree()),
);

server.registerTool(
  "adb_shell",
  {
    description: "在绑定的手机上执行一条 adb shell 命令，返回输出和退出码。用于 GUI 动作做不了的事（查包名、查设置、切输入法等）。调用后当前 observation 失效。",
    inputSchema: {
      command: z.string().describe("手机 shell 里执行的命令"),
      timeout_seconds: z.number().optional().describe("超时秒数，默认 30"),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
  ({ command, timeout_seconds }) => reply(() => session.adbShell(command, timeout_seconds ?? 30)),
);

if (hasTemplate) {
  server.registerTool(
    "record_append",
    {
      description: "提交一条采集到的记录。type 是记录模板里的记录类型，record 的 key 必须和模板完全一致，看不到的内容填 null。结构不对时不写入，并指出缺了或多了哪个 key。",
      inputSchema: {
        type: z.string().describe("记录类型，记录模板最外层的 key"),
        record: z.unknown().describe("记录内容，结构和模板里这个类型的一致"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    ({ type, record }) => reply(() => session.recordAppend(type, record)),
  );
}

server.registerTool(
  "handoff",
  {
    description: "请求人工接管：遇到必须由人完成的操作（登录、验证码、滑块、实名确认等）时调用。只做记录、立即返回，不等人。调用后这一轮不要再操作手机。",
    inputSchema: {
      reason: z.string().describe("为什么需要人"),
      required_operation: z.string().describe("需要人在手机上做什么，做到什么状态算完成"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  ({ reason, required_operation }) => reply(() => session.handoff(reason, required_operation)),
);

server.registerTool(
  "device_list",
  {
    description: "列出设备注册表里的手机：名字、是否在线、root、抓包能力、是否登记了 SIM、是否已被绑定，以及注册表文件的路径。新连上的手机会自动登记。",
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  () => reply(() => session.deviceList()),
);

server.registerTool(
  "device_bind",
  {
    description: "给本会话绑定一台手机并加锁。不给 phone 时按工作区的手机策略选一台；给了就绑定那一台（device_list 里的名字）。已经绑定着手机时拒绝。绑定后手机留在当前页面。",
    inputSchema: { phone: z.string().optional().describe("device_list 里的手机名字") },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  ({ phone }) => reply(() => session.deviceBind(phone)),
);

server.registerTool(
  "device_unbind",
  {
    description: "解绑本会话的手机并解锁，让别的会话可以用它。手机停在当前页面，不做任何清理。",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  () => reply(() => session.deviceUnbind()),
);

server.registerTool(
  "device_current",
  {
    description: "本会话现在的状态：绑定了哪台手机（没绑定时给出原因）、实例目录、任务、当前有效的 observation、退出前要还原的输入法。",
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  () => reply(() => session.deviceCurrent()),
);

server.registerTool(
  "capture_start",
  {
    description: [
      "接上目标 app 开始抓包：按顺序检查 ①设备注册表登记了这台手机能抓包 ②手机上有 frida server ③它和宿主机 frida 模块版本一致 ④frida server 在运行（没在运行就启动它）⑤接上 app 并加载 apps/<app>/hook.js。",
      "哪一项不满足就停在哪一项并说明原因，不重试。不打开也不重启 app：app 要已经在运行。已经接着同一个 app 时什么都不做。",
      "接上之后意外断开（app 退出、重启）的，app 再次运行起来之后程序会自动重新接上，不需要再调用；中间没抓到的那一段记为缺口。",
    ].join("\n"),
    inputSchema: { app: z.string().optional().describe("apps/ 下的 app 别名；不给就用工作区的 app") },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  ({ app }) => reply(() => session.captureStart(app)),
);

server.registerTool(
  "capture_stop",
  {
    description: "卸载 hook 并断开抓包，也不再自动重新接。app 和 frida server 照常运行，已经抓到的数据留在实例目录。",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  () => reply(() => session.captureStop()),
);

server.registerTool(
  "capture_status",
  {
    description: "抓包现在的状态（不可用 / 未启动 / 已接好 / 已断开 / 失败，及原因）、是否在等 app 运行起来自动重新接上、数据文件的路径、各接口抓到的条数、hook 报的问题、中间断开造成的缺口。",
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  () => reply(() => session.captureStatus()),
);

server.registerTool(
  "capture_list",
  {
    description: "列出抓到的请求，一条一行：序号、时间、方法、状态码、大小、主机和路径，不含响应体。默认给最新的 50 条；filter 按主机和路径里的一段文字筛。",
    inputSchema: {
      filter: z.string().optional().describe("主机和路径里包含的一段文字"),
      offset: z.number().int().min(0).optional().describe("从筛选结果的第几条开始（0 起）；不给就取最新的 limit 条"),
      limit: z.number().int().min(1).max(200).optional().describe("最多多少条，默认 50"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  ({ filter, offset, limit }) => reply(() => session.captureList(filter, offset, limit ?? 50)),
);

server.registerTool(
  "capture_get",
  {
    description: "把一条抓包记录的详情（请求信息和完整的响应体）写到实例目录的 capture-detail/ 下，返回文件路径和一句摘要，用 read 读。",
    inputSchema: { seq: z.number().int().min(1).describe("capture_list 里的序号") },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  ({ seq }) => reply(() => session.captureGet(seq)),
);

// ------------------------------------------------------------------ 控制通道（给 extension，§7.4）

let markInitialized!: () => void;
const initialized = new Promise<void>((resolve) => (markInitialized = resolve));
const bootstrapFile = path.join(launch.instanceDir, "control.json");
let address = "";

function writeBootstrap(preparation: "pending" | "running" | "done"): void {
  writeJsonAtomic(bootstrapFile, { address, token: launch.controlToken, pid: process.pid, preparation });
}

const control = http.createServer(async (request, response) => {
  const send = (status: number, body: unknown) => {
    response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
    response.end(JSON.stringify(body));
  };
  if (request.headers.authorization !== `Bearer ${launch.controlToken}`) return send(401, { error: "令牌不对" });
  const url = new URL(request.url ?? "/", address);
  if (url.pathname === "/status") return send(200, session.status());
  if (url.pathname === "/initial-observation") {
    await initialized;
    await session.prepared;
    return send(200, await session.initialObservation());
  }
  // /phone 命令用：和四个手机管理工具做同样的事
  const device: Record<string, () => ToolOutput | Promise<ToolOutput>> = {
    "/device-list": () => session.deviceList(),
    "/device-current": () => session.deviceCurrent(),
    "/device-bind": () => session.deviceBind(url.searchParams.get("phone") ?? undefined),
    "/device-unbind": () => session.deviceUnbind(),
  };
  const handler = device[url.pathname];
  if (handler) {
    await initialized;
    await session.prepared;
    try {
      return send(200, await handler());
    } catch (error) {
      return send(200, { isError: true, text: error instanceof Error ? error.message : String(error) });
    }
  }
  send(404, { error: "没有这个地址" });
});

await new Promise<void>((resolve) => control.listen(0, "127.0.0.1", resolve));
address = `http://127.0.0.1:${(control.address() as { port: number }).port}`;
writeBootstrap("pending");

// ------------------------------------------------------------------ 启动与退出

server.server.oninitialized = () => {
  writeBootstrap("running");
  void session.prepare().then(() => writeBootstrap("done"));
  markInitialized();
};

let closing = false;
function shutdown(): void {
  if (closing) return;
  closing = true;
  session.shutdown();
  fs.rmSync(bootstrapFile, { force: true });
  process.exit(0);
}
process.stdin.on("end", shutdown);
process.stdin.on("close", shutdown);
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await server.connect(new StdioServerTransport());
if (launch.standalone) console.error(`[pi-phone] 实例目录：${launch.instanceDir}`);
