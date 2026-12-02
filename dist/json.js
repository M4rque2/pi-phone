import fs from "node:fs";
import path from "node:path";
export function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8"));
}
export function readJsonIfExists(file) {
    return fs.existsSync(file) ? readJson(file) : undefined;
}
/** 原子写：先写同目录的临时文件，再 rename 覆盖。 */
export function writeJsonAtomic(file, value, mode) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode });
    fs.renameSync(tmp, file);
}
export function writeFileEnsured(file, data) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, data);
}
