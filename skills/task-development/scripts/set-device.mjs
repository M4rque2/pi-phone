// 按名字改设备注册表里一台手机的 root / capture 标记。只打印名字和标记，不打印注册表的其它内容。
//
//   node set-device.mjs <手机名字> root=true capture=true
//
// 值可以是 true、false、null（未知）。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [label, ...pairs] = process.argv.slice(2);
const file = path.join(process.env.PI_PHONE_HOME || path.join(os.homedir(), ".pi-phone"), "devices.json");
const registry = JSON.parse(fs.readFileSync(file, "utf8"));
const device = registry.devices.find((d) => d.label === label);
if (!device) {
  console.error(`设备注册表里没有叫 ${label} 的手机。现有的名字：${registry.devices.map((d) => d.label).join("、")}`);
  process.exit(1);
}
if (pairs.length === 0) {
  console.error("用法：node set-device.mjs <手机名字> root=true capture=true");
  process.exit(1);
}
for (const pair of pairs) {
  const [key, value] = pair.split("=");
  if (!["root", "capture"].includes(key) || !["true", "false", "null"].includes(value)) {
    console.error(`看不懂 ${pair}。只能写 root=… 或 capture=…，值是 true、false 或 null。没有改动。`);
    process.exit(1);
  }
  device[key] = JSON.parse(value);
}
fs.writeFileSync(file, `${JSON.stringify(registry, null, 2)}\n`);
console.log(`${device.label}：root=${device.root ?? null}，capture=${device.capture ?? null}`);
