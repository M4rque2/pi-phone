import { settings } from "./config.js";
import { ProcessTimeout, run, sleep, type RunResult } from "./process.js";

export class AdbError extends Error {}

export interface AdbDevice {
  serial: string;
  /** `adb devices` 的状态列：device / unauthorized / offline … */
  state: string;
}

export async function adbDevices(): Promise<AdbDevice[]> {
  const result = await run(settings.adb, ["devices"], settings.adbTimeoutMs);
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
      if (error instanceof ProcessTimeout) throw new ProcessTimeout(this.redact(error.message));
      throw error;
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
