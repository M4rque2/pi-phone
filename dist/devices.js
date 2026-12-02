import fs from "node:fs";
import { homePaths } from "./config.js";
import { readJsonIfExists, writeJsonAtomic } from "./json.js";
import { adbDevices } from "./phone.js";
function nextLabel(registry) {
    for (let n = 1;; n++) {
        const label = `phone-${n}`;
        if (!registry.devices.some((d) => d.label === label))
            return label;
    }
}
/** 读注册表（没有就创建），把连着但没登记的手机补成一条记录。 */
export async function syncRegistry() {
    const online = await adbDevices();
    const exists = fs.existsSync(homePaths.registry);
    const registry = readJsonIfExists(homePaths.registry) ?? { devices: [] };
    let changed = !exists;
    for (const device of online) {
        if (registry.devices.some((d) => d.serial === device.serial))
            continue;
        registry.devices.push({ serial: device.serial, label: nextLabel(registry), root: null, capture: null, sim: null });
        changed = true;
    }
    if (changed)
        writeJsonAtomic(homePaths.registry, registry, 0o600);
    return { devices: registry.devices, states: new Map(online.map((d) => [d.serial, d.state])) };
}
export function findDevice(pool, name) {
    return pool.devices.find((d) => d.label === name || d.serial === name);
}
/** 一台手机现在为什么用不了；能用时返回 null。不看锁。 */
export function unavailable(pool, device) {
    const state = pool.states.get(device.serial);
    if (state === undefined)
        return "没有连接";
    if (state === "unauthorized")
        return "未授权 adb 调试";
    if (state !== "device")
        return `adb 状态是 ${state}`;
    return null;
}
