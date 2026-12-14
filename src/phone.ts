import path from "node:path";
import { fileURLToPath } from "node:url";
import { homePaths, settings } from "./config.js";
import { ProcessTimeout, run, sleep, type RunResult } from "./process.js";

export class AdbError extends Error {}

/** 逐层检查脚本的位置，写在「adb 用不了」的提示里。 */
const DOCTOR = path.resolve(fileURLToPath(new URL("../scripts/doctor.mjs", import.meta.url)));

/**
 * 宿主机上的 adb 本身用不了：找不到、没执行权限、被系统拦下。
 * 这是人的环境问题，重试没有用；提示里要带上怎么装、怎么指到它。
 */
export class AdbUnavailable extends AdbError {
  /** 一行说明，用在状态栏和手机列表里。 */
  readonly summary: string;
  /** 一行怎么修。 */
  readonly hint: string;

  constructor(readonly adbPath: string, readonly cause: string) {
    const summary = `adb 用不了（${adbPath}）：${cause}`;
    const hint = `装 Android platform-tools（Windows 可以 winget install Google.PlatformTools）；已经装了的，在 ${homePaths.config} 里把 "adb" 写成它的完整路径`;
    super(
      [
        `${summary}。${hint}。`,
        "装好之后不用重启：再调一次 mcp__phone__device_list 或 mcp__phone__device_bind 就会重新找。",
        `逐层检查：node ${DOCTOR}`,
      ].join("\n"),
    );
    this.summary = summary;
    this.hint = hint;
  }
}

/** 把 spawn 失败归一成 AdbUnavailable；其它错误原样返回，交给调用方判断。 */
function adbFailure(error: unknown): unknown {
  const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
  if (code === "ENOENT") return new AdbUnavailable(settings.adb, "找不到这个命令（ENOENT）");
  if (code === "EACCES" || code === "EPERM") return new AdbUnavailable(settings.adb, `没有执行权限或者被系统拦下（${code}）`);
  return error;
}

export interface AdbDevice {
  serial: string;
  /** `adb devices` 的状态列：device / unauthorized / offline … */
  state: string;
}

export async function adbDevices(): Promise<AdbDevice[]> {
  let result: RunResult;
  try {
    result = await run(settings.adb, ["devices"], settings.adbTimeoutMs);
  } catch (error) {
    throw adbFailure(error);
  }
  if (result.code !== 0) throw new AdbError(`adb devices 失败：${result.stderr.trim()}`);
  const lines = result.stdout.toString("utf8").split(/\r?\n/);
  const devices: AdbDevice[] = [];
  for (const line of lines.slice(lines.findIndex((l) => l.startsWith("List of devices")) + 1)) {
    const [serial, state] = line.trim().split(/\s+/);
    if (serial && state) devices.push({ serial, state });
  }
  return devices;
}

export interface ScreenState {
  awake: boolean;
  activity: string | null;
  taskDepth: number | null;
}

export const KEYS = {
  Back: "KEYCODE_BACK",
  Home: "KEYCODE_HOME",
  Enter: "KEYCODE_ENTER",
  AppSwitch: "KEYCODE_APP_SWITCH",
  Delete: "KEYCODE_DEL",
} as const;

export const ADB_KEYBOARD = "com.android.adbkeyboard/.AdbIME";

function quote(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/** 一台手机上的 adb 操作。报错信息里不带 serial。 */
export class Phone {
  constructor(readonly serial: string) {}

  redact(text: string): string {
    return text.replaceAll(this.serial, "<serial>");
  }

  async adb(args: string[], timeoutMs = settings.adbTimeoutMs): Promise<RunResult> {
    try {
      return await run(settings.adb, ["-s", this.serial, ...args], timeoutMs);
    } catch (error) {
      const failed = adbFailure(error);
      if (failed instanceof ProcessTimeout) throw new ProcessTimeout(this.redact(failed.message));
      if (failed instanceof AdbUnavailable) throw new AdbUnavailable(this.redact(failed.adbPath), failed.cause);
      throw failed;
    }
  }

  /** 执行一条 shell 命令，返回标准输出；退出码非零时抛 AdbError。 */
  async shell(command: string, timeoutMs?: number): Promise<string> {
    const result = await this.adb(["shell", command], timeoutMs);
    if (result.code !== 0) {
      const detail = (result.stderr.trim() || result.stdout.toString("utf8").trim()).slice(0, 2000);
      throw new AdbError(this.redact(`adb shell 失败（退出码 ${result.code}）：${command}\n${detail}`));
    }
    return result.stdout.toString("utf8");
  }

  async screencap(): Promise<Buffer> {
    const result = await this.adb(["exec-out", "screencap", "-p"]);
    if (result.code !== 0 || result.stdout.length === 0) {
      throw new AdbError(this.redact(`screencap 失败（退出码 ${result.code}）：${result.stderr.trim()}`));
    }
    return result.stdout;
  }

  async screenState(): Promise<ScreenState> {
    const out = await this.shell(
      "dumpsys power | grep mWakefulness=; dumpsys activity activities | grep -E 'ResumedActivity|\\* Task'; true",
    );
    const resumed = /ResumedActivity[:=]\s*ActivityRecord\{\S+ \S+ (\S+) t(\d+)/.exec(out);
    let taskDepth: number | null = null;
    if (resumed) {
      const size = new RegExp(`\\* Task(?:Record)?\\{\\S+ #${resumed[2]} .*?sz=(\\d+)`).exec(out);
      if (size) taskDepth = Number(size[1]);
    }
    return { awake: /mWakefulness=Awake/.test(out), activity: resumed?.[1] ?? null, taskDepth };
  }

  async wake(): Promise<void> {
    await this.shell("input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard");
    await sleep(800);
  }

  async tap(x: number, y: number): Promise<void> {
    await this.shell(`input tap ${x} ${y}`);
  }

  async longPress(x: number, y: number, durationMs: number): Promise<void> {
    await this.shell(`input swipe ${x} ${y} ${x} ${y} ${durationMs}`);
  }

  async doubleTap(x: number, y: number): Promise<void> {
    await this.shell(`input tap ${x} ${y} & sleep 0.12; input tap ${x} ${y}; wait`);
  }

  async swipe(x1: number, y1: number, x2: number, y2: number, durationMs: number): Promise<void> {
    await this.shell(`input swipe ${x1} ${y1} ${x2} ${y2} ${durationMs}`);
  }

  async key(key: keyof typeof KEYS): Promise<void> {
    await this.shell(`input keyevent ${KEYS[key]}`);
  }

  async currentIme(): Promise<string> {
    return (await this.shell("settings get secure default_input_method")).trim();
  }

  async installedImes(): Promise<string[]> {
    return (await this.shell("ime list -a -s")).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  }

  async setIme(ime: string): Promise<void> {
    await this.shell(`ime enable ${ime} && ime set ${ime}`);
  }

  /** 往当前焦点输入文本。输入法是 ADB Keyboard 时什么字符都能输；否则只能输 ASCII。 */
  async typeText(text: string): Promise<void> {
    if ((await this.currentIme()) === ADB_KEYBOARD) {
      const out = await this.shell(`am broadcast -a ADB_INPUT_B64 --es msg ${Buffer.from(text, "utf8").toString("base64")}`);
      if (!out.includes("Broadcast completed")) throw new AdbError(`ADB Keyboard 没有收下输入：${out.trim()}`);
      return;
    }
    if (!/^[\x20-\x7e]*$/.test(text)) {
      throw new AdbError("当前输入法不是 ADB Keyboard，只能输入 ASCII 文本；这段文本里有非 ASCII 字符，没有输入");
    }
    await this.shell(`input text ${quote(text.replaceAll(" ", "%s"))}`);
  }

  async open(packageName: string): Promise<void> {
    const out = await this.shell(`monkey -p ${quote(packageName)} -c android.intent.category.LAUNCHER 1 2>&1; true`);
    if (!out.includes("Events injected: 1")) throw new AdbError(`打不开 ${packageName}：${out.trim().slice(0, 500)}`);
  }

  /** `uiautomator dump` 的原始 XML。界面还在动、拿不到层级时抛 AdbError。 */
  async dumpUi(): Promise<string> {
    const file = "/data/local/tmp/pi-phone-ui.xml";
    const out = await this.shell(`rm -f ${file}; uiautomator dump ${file} 2>&1; true`);
    if (!out.includes("dumped to")) throw new AdbError(`uiautomator dump 没有拿到界面层级：${out.trim().slice(0, 500)}`);
    return await this.shell(`cat ${file}`);
  }
}
