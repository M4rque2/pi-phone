import fs from "node:fs";
import path from "node:path";
import { fileSafe, homePaths } from "./config.js";
import { readJson } from "./json.js";
function lockPath(serial) {
    return path.join(homePaths.locks, `${fileSafe(serial)}.lock`);
}
function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error.code === "EPERM";
    }
}
/** 当前持有这台手机的进程；没人持有时返回 null。持有进程已退出的孤儿锁在这里回收。 */
export function holderOf(serial) {
    const file = lockPath(serial);
    if (!fs.existsSync(file))
        return null;
    const lock = readJson(file);
    if (alive(lock.pid))
        return lock;
    fs.unlinkSync(file);
    return null;
}
/** 取设备锁。取到返回 true；被别的活着的进程持有时返回 false。 */
export function acquire(serial, instanceDir) {
    if (holderOf(serial))
        return false;
    fs.mkdirSync(homePaths.locks, { recursive: true });
    const lock = { pid: process.pid, instance_dir: instanceDir, time: new Date().toISOString() };
    try {
        fs.writeFileSync(lockPath(serial), JSON.stringify(lock), { flag: "wx" });
        return true;
    }
    catch (error) {
        if (error.code === "EEXIST")
            return false;
        throw error;
    }
}
export function release(serial) {
    const file = lockPath(serial);
    if (fs.existsSync(file) && readJson(file).pid === process.pid)
        fs.unlinkSync(file);
}
