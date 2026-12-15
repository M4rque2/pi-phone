import { type RunResult } from "./process.js";
export declare class AdbError extends Error {
}
/**
 * 宿主机上的 adb 本身用不了：找不到、没执行权限、被系统拦下。
 * 这是人的环境问题，重试没有用；提示里要带上怎么装、怎么指到它。
 */
export declare class AdbUnavailable extends AdbError {
    readonly adbPath: string;
    readonly cause: string;
    /** 一行说明，用在状态栏和手机列表里。 */
    readonly summary: string;
    /** 一行怎么修。 */
    readonly hint: string;
    constructor(adbPath: string, cause: string);
}
export interface AdbDevice {
    serial: string;
    /** `adb devices` 的状态列：device / unauthorized / offline … */
    state: string;
}
export declare function adbDevices(): Promise<AdbDevice[]>;
export interface ScreenState {
    awake: boolean;
    activity: string | null;
    taskDepth: number | null;
}
export declare const KEYS: {
    readonly Back: "KEYCODE_BACK";
    readonly Home: "KEYCODE_HOME";
    readonly Enter: "KEYCODE_ENTER";
    readonly AppSwitch: "KEYCODE_APP_SWITCH";
    readonly Delete: "KEYCODE_DEL";
};
export declare const ADB_KEYBOARD = "com.android.adbkeyboard/.AdbIME";
/** 一台手机上的 adb 操作。报错信息里不带 serial。 */
export declare class Phone {
    readonly serial: string;
    constructor(serial: string);
    redact(text: string): string;
    adb(args: string[], timeoutMs?: number): Promise<RunResult>;
    /** 执行一条 shell 命令，返回标准输出；退出码非零时抛 AdbError。 */
    shell(command: string, timeoutMs?: number): Promise<string>;
    screencap(): Promise<Buffer>;
    screenState(): Promise<ScreenState>;
    wake(): Promise<void>;
    tap(x: number, y: number): Promise<void>;
    longPress(x: number, y: number, durationMs: number): Promise<void>;
    doubleTap(x: number, y: number): Promise<void>;
    swipe(x1: number, y1: number, x2: number, y2: number, durationMs: number): Promise<void>;
    key(key: keyof typeof KEYS): Promise<void>;
    currentIme(): Promise<string>;
    installedImes(): Promise<string[]>;
    setIme(ime: string): Promise<void>;
    /** 往当前焦点输入文本。输入法是 ADB Keyboard 时什么字符都能输；否则只能输 ASCII。 */
    typeText(text: string): Promise<void>;
    open(packageName: string): Promise<void>;
    /** `uiautomator dump` 的原始 XML。界面还在动、拿不到层级时抛 AdbError。 */
    dumpUi(): Promise<string>;
}
