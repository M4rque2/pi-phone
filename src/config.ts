import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { readJsonIfExists } from "./json.js";

/** host runtime 目录：默认 ~/.pi-phone，PI_PHONE_HOME 可覆盖。 */
export const phoneHome = path.resolve(process.env.PI_PHONE_HOME || path.join(os.homedir(), ".pi-phone"));

export const homePaths = {
  config: path.join(phoneHome, "phone.config.json"),
  registry: path.join(phoneHome, "devices.json"),
  locks: path.join(phoneHome, "device-locks"),
  deviceState: (serial: string) => path.join(phoneHome, "device-state", `${fileSafe(serial)}.json`),
};

export function fileSafe(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]/g, "_");
}

interface HomeConfig {
  adb?: string;
  settle_ms?: number;
  adb_timeout_ms?: number;
  frida?: string;
  frida_server?: string;
  capture_unload_ms?: number;
}

const homeConfig = readJsonIfExists<HomeConfig>(homePaths.config) ?? {};

export const settings = {
  adb: homeConfig.adb ?? "adb",
  settleMs: homeConfig.settle_ms ?? 1000,
  adbTimeoutMs: homeConfig.adb_timeout_ms ?? 30_000,
  /** 宿主机上 frida 模块的目录。不是 package 的依赖，要抓包的宿主机自己装（§14.3）。 */
  frida: homeConfig.frida ?? path.join(phoneHome, "node_modules", "frida"),
  /** 手机上 frida server 的位置。 */
  fridaServer: homeConfig.frida_server ?? "/data/local/tmp/frida-server",
  /** 卸载 hook、断开连接各自最多等多久。 */
  captureUnloadMs: homeConfig.capture_unload_ms ?? 5000,
};

export function stamp(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

export function shortId(): string {
  return crypto.randomBytes(3).toString("hex");
}

/** extension 通过环境变量交给手机控制程序的启动信息（§7.1）。独立于 pi 使用时这些都可以不给。 */
export interface Launch {
  workspace: string;
  instanceDir: string;
  /** 实例目录是不是程序自己建的（独立于 pi 使用）。 */
  standalone: boolean;
  /** 由 pi extension 提供模型视图层：MCP 只收发设备像素，动作日志由 extension 写。 */
  modelView: boolean;
  sessionId: string | null;
  sessionFile: string | null;
  task: string | null;
  /** auto | none | <serial 或 label> */
  phone: string;
  app: string | null;
  capture: boolean;
  device: string | null;
  controlToken: string;
}

export function readLaunch(): Launch {
  const e = process.env;
  const workspace = path.resolve(e.PI_PHONE_WORKSPACE || process.cwd());
  const given = e.PI_PHONE_INSTANCE_DIR;
  return {
    workspace,
    instanceDir: given ? path.resolve(given) : path.join(workspace, "dev", `${stamp()}-${shortId()}`),
    standalone: !given,
    modelView: e.PI_PHONE_MODEL_VIEW === "true",
    sessionId: e.PI_PHONE_SESSION_ID || null,
    sessionFile: e.PI_PHONE_SESSION_FILE || null,
    task: e.PI_PHONE_TASK || null,
    phone: e.PI_PHONE_TARGET || "auto",
    app: e.PI_PHONE_APP || null,
    capture: e.PI_PHONE_CAPTURE === "true",
    device: e.PI_PHONE_DEVICE || null,
    controlToken: e.PI_PHONE_CONTROL_TOKEN || crypto.randomBytes(16).toString("hex"),
  };
}
