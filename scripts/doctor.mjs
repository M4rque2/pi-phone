// 逐层检查这台宿主机、连着的手机和当前工作区能不能跑 pi-phone，说清楚缺什么。
// 只读：不改手机上的任何设置，不启动也不停止 frida server。输出里手机只用设备注册表里的名字。
//
//   cd <工作区目录>
//   node <package 目录>/scripts/doctor.mjs
//
// 每行开头的标记：ok 正常；缺 = 必需的东西没有，这一层用不了；注意 = 能跑，但建议处理；-- 只是说明。
// 手机操作和抓包分开检查：抓包是可选的，抓包那一节里的"缺"不影响手机操作。
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { phoneHome, homePaths, settings } from "../dist/config.js";
import { syncRegistry, unavailable } from "../dist/devices.js";
import { holderOf } from "../dist/lock.js";
import { ADB_KEYBOARD, Phone } from "../dist/phone.js";

const packageRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const workspace = process.cwd();
let missingRequired = false;

const ok = (text) => `  ok    ${text}`;
const note = (text) => `  注意  ${text}`;
const info = (text) => `  --    ${text}`;
const missing = (text) => `  缺    ${text}`;
function required(text) {
  missingRequired = true;
  return missing(text);
}
function section(title, lines) {
  console.log(`\n${title}\n${lines.join("\n")}`);
}
function sh(command) {
  const result = spawnSync(command, { shell: true, encoding: "utf8" });
  return { code: result.status, out: (result.stdout ?? "").trim(), err: (result.stderr ?? "").trim() };
}
function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

// ------------------------------------------------------------------ 1. 宿主机

const host = [];
const [major, minor] = process.versions.node.split(".").map(Number);
host.push(major > 22 || (major === 22 && minor >= 19) ? ok(`Node ${process.versions.node}`) : required(`Node ${process.versions.node}，需要 22.19 或更高`));

// pi 版本：PI_VERSION 是安装基线（scripts/bootstrap.ps1 装这个版本）；PI_VERIFIED 是已验证过的 pi 版本，
// 已验证版本按正常报告，其他版本提示安装基线。升级或验证新版本时和 package.json、scripts/bootstrap.ps1、docs/design.md 一起改。
const PI_VERSION = "1.10.0";
const PI_VERIFIED = ["1.7.0", "1.8.0", "1.10.0"];
const piInstall = `npm install -g --ignore-scripts @earendil-works/pi-coding-agent@${PI_VERSION}`;
const pi = sh("pi --version");
if (pi.code !== 0) host.push(required(`找不到 pi。安装：${piInstall}`));
else {
  const version = /\d+\.\d+\.\d+/.exec(pi.out)?.[0];
  host.push(
    version && PI_VERIFIED.includes(version)
      ? ok(`pi ${pi.out}`)
      : note(`pi ${pi.out}，pi-phone 已验证的是 ${PI_VERIFIED.join(" / ")}。可以换成安装基线 ${PI_VERSION}：${piInstall}`),
  );
}
if (pi.code === 0) {
  const rows = sh("pi --list-models")
    .out.split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/))
    .filter((cells) => cells.length >= 6 && cells[0] !== "provider");
  const vision = rows.filter((cells) => cells.at(-1) === "yes");
  host.push(
    vision.length > 0
      ? ok(`pi 里有 ${rows.length} 个可用的模型，其中 ${vision.length} 个支持图片输入。实际用哪个由 --model 或 pi 的默认设置决定`)
      : required(`pi 里没有支持图片输入的可用模型（可用的模型共 ${rows.length} 个）。在 pi 里配置一个支持视觉和原生 tool call 的模型`),
  );
}

const adb = sh(`"${settings.adb}" version`);
host.push(adb.code === 0 ? ok(adb.out.split(/\r?\n/)[0]) : required(`找不到 adb（${settings.adb}）。装 Android platform-tools，或在 ${homePaths.config} 里用 "adb" 指到它`));

host.push(
  fs.existsSync(path.join(packageRoot, "node_modules", "@modelcontextprotocol", "sdk"))
    ? ok(`package：${packageRoot}`)
    : required(`package 的依赖没有装：在 ${packageRoot} 里执行 npm install --omit=dev`),
);
host.push(info(`pi-phone-home：${phoneHome}（设备注册表 ${homePaths.registry}）`));
section("一、宿主机", host);

// ------------------------------------------------------------------ 2. 工作区

const ws = [];
let config = null;
let appPackage = null;
const configFile = path.join(workspace, "phone.workspace.json");
if (!fs.existsSync(configFile)) {
  ws.push(note(`${workspace} 不是 pi-phone 工作区（根目录下没有 phone.workspace.json）。在这个目录里启动 pi，用 /phone-init 初始化`));
} else {
  config = readJson(configFile);
  ws.push(ok(`phone.workspace.json：${JSON.stringify(config)}`));
  if (!config.app) {
    ws.push(note("没有定目标 app（app）。用别名打开 app 和抓包都要它"));
  } else {
    const appFile = path.join(workspace, "apps", config.app, "capture.json");
    if (!fs.existsSync(appFile)) {
      ws.push(note(`没有 apps/${config.app}/capture.json，${config.app} 会被直接当成包名`));
      appPackage = config.app;
    } else {
      const app = readJson(appFile);
      appPackage = app.package;
      ws.push(ok(`目标 app：${config.app} = ${app.package}，要入库的接口 ${app.apis?.length ?? 0} 个`));
    }
  }
  const tasksDir = path.join(workspace, "tasks");
  const tasks = fs.existsSync(tasksDir) ? fs.readdirSync(tasksDir).filter((name) => fs.existsSync(path.join(tasksDir, name, "task.md"))) : [];
  if (tasks.length === 0) ws.push(note("还没有任务（tasks/<任务>/task.md）"));
  for (const task of tasks) {
    const dir = path.join(tasksDir, task);
    const template = path.join(dir, "records.template.json");
    const runs = fs.existsSync(path.join(dir, "runs")) ? fs.readdirSync(path.join(dir, "runs")).length : 0;
    const extraction = fs.existsSync(template) ? `屏幕提取：${Object.keys(readJson(template)).join("、")}` : "没有屏幕提取";
    ws.push(ok(`任务 ${task}：${extraction}；已有 ${runs} 次运行`));
  }
  if (tasks.length > 1) ws.push(info("有多个任务，运行时要用 --task tasks/<任务>/task.md 指明"));
}
section("二、工作区", ws);

// ------------------------------------------------------------------ 3. 手机

async function probe(device, pool) {
  const lines = [];
  const facts = { label: device.label, usable: false, appVersion: null, server: null, running: false };
  const why = unavailable(pool, device);
  if (why) {
    lines.push(info(`${device.label}：${why}`));
    return { lines, facts };
  }
  const phone = new Phone(device.serial);
  const shell = async (command) => {
    const result = await phone.adb(["shell", command]);
    return { code: result.code, out: result.stdout.toString("utf8").trim() };
  };
  const value = async (command) => (await shell(command)).out;

  const holder = holderOf(device.serial);
  const size = /(\d+x\d+)\s*$/.exec(await value("wm size"))?.[1];
  const density = /(\d+)\s*$/.exec(await value("wm density"))?.[1];
  lines.push(ok(`${device.label}：已连接，Android ${await value("getprop ro.build.version.release")}，${await value("getprop ro.product.cpu.abi")}，屏幕 ${size}，密度 ${density}`));
  lines.push(holder ? info(`  正被一个会话占用（进程 ${holder.pid}，${holder.instance_dir}）`) : ok("  空闲，没有会话占用"));
  facts.usable = true;

  const imes = await value("ime list -a -s");
  lines.push(imes.includes(ADB_KEYBOARD) ? ok("  ADB Keyboard 已安装") : note("  没有安装 ADB Keyboard（com.android.adbkeyboard），type 动作只能输入 ASCII 字符"));

  // 设了密码 / PIN 的手机，这条命令不带密码查不出来，输出是空的
  const lockDisabled = await value("locksettings get-disabled");
  if (lockDisabled === "true") lines.push(ok("  锁屏已关闭"));
  else lines.push(note(`  ${lockDisabled === "" ? "设了锁屏密码" : "锁屏没有关闭"}。手机锁上之后程序解不开，要人来解锁；无人值守时建议关掉锁屏`));
  const timeout = Number(await value("settings get system screen_off_timeout"));
  const stayOn = await value("settings get global stay_on_while_plugged_in");
  lines.push(info(`  充电时保持亮屏：${stayOn === "0" ? "否" : "是"}；自动熄屏：${Math.round(timeout / 60000)} 分钟。熄屏后程序会在下一次操作前点亮屏幕`));
  lines.push((await value("settings get system accelerometer_rotation")) === "0" ? ok("  自动旋转已关闭") : note("  自动旋转开着，建议关掉：屏幕方向变了之后坐标会对不上"));

  const before = Date.now();
  const phoneClock = Number(await value("date +%s")) * 1000;
  const drift = Math.round((phoneClock - (before + Date.now()) / 2) / 1000);
  const zone = await value("getprop persist.sys.timezone");
  lines.push(Math.abs(drift) <= 30 ? ok(`  时间和宿主机一致（差 ${drift} 秒），时区 ${zone}`) : note(`  时间和宿主机差 ${drift} 秒（时区 ${zone}）。app 里显示的时间和记录的时间戳会对不上`));

  if (appPackage) {
    if ((await shell(`pm path ${appPackage}`)).code !== 0) {
      lines.push(note(`  没有安装目标 app（${appPackage}）`));
    } else {
      facts.appVersion = /versionName=(\S+)/.exec(await value(`dumpsys package ${appPackage} | grep -m1 versionName`))?.[1] ?? "未知";
      lines.push(ok(`  目标 app ${appPackage} 版本 ${facts.appVersion}。是否已登录要人确认`));
    }
  }

  if ((await shell(`test -f ${settings.fridaServer}`)).code === 0) {
    facts.server = await value(`${settings.fridaServer} --version`);
    facts.running = (await shell("pidof frida-server")).code === 0;
  }
  return { lines, facts };
}

let probes = [];
if (adb.code === 0) {
  const pool = await syncRegistry();
  probes = await Promise.all(pool.devices.map((device) => probe(device, pool).then((result) => ({ ...result, device }))));
  const phones = probes.flatMap((p) => p.lines);
  const usable = probes.filter((p) => p.facts.usable);
  if (pool.devices.length === 0) phones.push(required("设备注册表里没有手机，也没有手机连着。接上手机并在手机上允许 USB 调试"));
  else if (usable.length === 0) phones.push(required("没有一台手机能用"));
  const versions = new Set(usable.map((p) => p.facts.appVersion).filter(Boolean));
  if (versions.size > 1) phones.push(note(`各台手机上目标 app 的版本不一样（${[...versions].join("、")}）。页面布局和 hook 的表现可能不同，建议统一并关掉自动更新`));
  if (config?.device && !pool.devices.some((d) => d.label === config.device)) phones.push(note(`工作区指定的手机 ${config.device} 不在设备注册表里`));
  section("三、手机操作", phones);
} else {
  section("三、手机操作", [missing("没有 adb，查不了手机")]);
}

// ------------------------------------------------------------------ 4. 抓包（可选）

const cap = [];
let hostFrida = null;
const manifest = path.join(settings.frida, "package.json");
if (!fs.existsSync(manifest)) {
  cap.push(missing(`宿主机上没有 frida 模块（${settings.frida}）。要抓包时装一个和手机上 frida server 同版本的：npm install --prefix "${phoneHome}" frida@<版本>`));
} else {
  const pkg = readJson(manifest);
  try {
    await import(pathToFileURL(path.join(settings.frida, pkg.main)).href);
    hostFrida = pkg.version;
    cap.push(ok(`宿主机的 frida 模块 ${pkg.version}（${settings.frida}）`));
  } catch (error) {
    cap.push(missing(`宿主机的 frida 模块 ${pkg.version}（${settings.frida}）加载不了：${error.message.split("\n")[0]}`));
  }
}
if (config?.app) {
  const hook = path.join(workspace, "apps", config.app, "hook.js");
  cap.push(fs.existsSync(hook) ? ok(`hook 脚本 apps/${config.app}/hook.js`) : missing(`没有 hook 脚本 apps/${config.app}/hook.js`));
}
for (const { device, facts } of probes) {
  if (!facts.usable) continue;
  const registered = device.capture === true ? "注册表里登记了能抓包" : `注册表里没有登记能抓包（capture = ${device.capture ?? null}）`;
  if (!facts.server) {
    cap.push((device.capture === true ? missing : info)(`${device.label}：${registered}；手机上没有 frida server（${settings.fridaServer}）`));
    continue;
  }
  const state = facts.running ? "在运行" : "没在运行（接抓包时程序会用 su 启动它）";
  const match = hostFrida === null ? "" : facts.server === hostFrida ? "，和宿主机一致" : `，和宿主机的 ${hostFrida} 不一致`;
  const line = `${device.label}：${registered}；frida server ${facts.server}${match}，${state}`;
  if (hostFrida !== null && facts.server !== hostFrida) cap.push(missing(line));
  else if (device.capture === true && hostFrida !== null) cap.push(ok(line));
  else cap.push(info(line));
}
if (config?.capture === true && !probes.some((p) => p.facts.usable && p.device.capture === true)) {
  cap.push(missing("工作区要求能抓包的手机（capture: true），但现在没有一台登记了能抓包的手机连着：自动选手机时会选不到"));
}
section("四、抓包（可选）", cap);

console.log(missingRequired ? "\n结论：必需的东西不齐，见上面标了「缺」的行。" : "\n结论：必需的东西齐了。标了「注意」的行建议处理；抓包一节按需要处理。");
process.exit(missingRequired ? 1 : 0);
