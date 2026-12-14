import fs from "node:fs";
import { homePaths, settings } from "./config.js";
import { readJsonIfExists, writeJsonAtomic } from "./json.js";
import { AdbError, AdbUnavailable, adbDevices, type AdbDevice } from "./phone.js";

/** 设备注册表里的一条。serial 和手机号只留在注册表和程序内部，给模型的只有 label。 */
export interface DeviceEntry {
  serial: string;
  label: string;
  root?: boolean | null;
  capture?: boolean | null;
  sim?: { number?: string; carrier?: string } | null;
  accounts?: Record<string, string>;
}

interface Registry {
  devices: DeviceEntry[];
}

/** adb 本身能不能用。不能用时 devices 只剩注册表里的，states 是空的。 */
export type AdbStatus =
  | { ok: true; path: string }
  | { ok: false; path: string; summary: string; hint: string | null; problem: string };

export interface Pool {
  devices: DeviceEntry[];
  /** serial → `adb devices` 的状态；不在里面就是没连着。 */
  states: Map<string, string>;
  adb: AdbStatus;
}

function oneLine(text: string): string {
  return text.split(/\r?\n/)[0]!.trim();
}

function nextLabel(registry: Registry): string {
  for (let n = 1; ; n++) {
    const label = `phone-${n}`;
    if (!registry.devices.some((d) => d.label === label)) return label;
  }
}

/** 读注册表（没有就创建），把连着但没登记的手机补成一条记录。adb 用不了时不抛错，把原因放进 pool.adb。 */
export async function syncRegistry(): Promise<Pool> {
  let online: AdbDevice[] = [];
  let adb: AdbStatus = { ok: true, path: settings.adb };
  try {
    online = await adbDevices();
  } catch (error) {
    // adb 本身的问题不该让整个手机池查不出来：注册表照读，状态标成 adb 不可用
    if (!(error instanceof AdbError)) throw error;
    adb = {
      ok: false,
      path: settings.adb,
      summary: error instanceof AdbUnavailable ? error.summary : oneLine(error.message),
      hint: error instanceof AdbUnavailable ? error.hint : null,
      problem: error.message,
    };
  }
  const exists = fs.existsSync(homePaths.registry);
  const registry = readJsonIfExists<Registry>(homePaths.registry) ?? { devices: [] };
  let changed = !exists;
  for (const device of online) {
    if (registry.devices.some((d) => d.serial === device.serial)) continue;
    registry.devices.push({ serial: device.serial, label: nextLabel(registry), root: null, capture: null, sim: null });
    changed = true;
  }
  if (changed) writeJsonAtomic(homePaths.registry, registry, 0o600);
  return { devices: registry.devices, states: new Map(online.map((d) => [d.serial, d.state])), adb };
}

export function findDevice(pool: Pool, name: string): DeviceEntry | undefined {
  return pool.devices.find((d) => d.label === name || d.serial === name);
}

/** 一台手机现在为什么用不了；能用时返回 null。不看锁。 */
export function unavailable(pool: Pool, device: DeviceEntry): string | null {
  // 具体原因在 pool.adb 里，这里只标一句，免得每台手机都重复一大段
  if (!pool.adb.ok) return "adb 不可用";
  const state = pool.states.get(device.serial);
  if (state === undefined) return "没有连接";
  if (state === "unauthorized") return "未授权 adb 调试";
  if (state !== "device") return `adb 状态是 ${state}`;
  return null;
}
