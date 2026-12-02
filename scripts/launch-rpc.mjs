// 实例启动器的示例：用 RPC 模式跑一次任务，跑完让 pi 退出，把结果记进实例目录的 outcome.json。
// 这是一份可以照着改的示例，不是运行任务的必需品：直接用 pi 的 print / json 模式一样能跑。
//
//   cd <工作区目录>
//   node <package 目录>/scripts/launch-rpc.mjs "<第一条输入>" [传给 pi 的参数…]
//
// 例：node …/launch-rpc.mjs "关键词：露营" --task tasks/search/task.md --model <provider>/<模型> --phone phone-2
// 继续上一轮：node …/launch-rpc.mjs "已处理完，继续" --session "<会话文件的完整路径>" --model <provider>/<模型>
//
// 它做的事：
//   1. 在当前目录（工作区）启动 pi --mode rpc，标准输入一直开着。
//   2. get_state 取会话 id、会话文件和实际用的模型，据此在 .pi-phone/sessions/ 里查到实例目录。
//   3. 发第一条输入，把事件流原样写进 <实例目录>/events.jsonl。
//   4. 等 agent_settled（不是 agent_end）。这时如果模型请求了人工接管，在终端里等值守的人回复，
//      把回复作为下一条输入发给同一个会话；否则关闭 pi 的标准输入，让它有序退出。
//   5. pi 退出后写 outcome.json。
// 它不做的事：不设时间上限，不重试，不排队，不判断任务做成没有。刹车由外面加（任务计划的超时、人手动结束）。
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { spawn } from "node:child_process";

const IDLE_MINUTES = 5;
const [firstInput, ...piArgs] = process.argv.slice(2);
const workspace = process.cwd();
const startedAt = new Date().toISOString();

// pi 在 Windows 上是 pi.cmd，要经过 shell 启动
const quote = (arg) => (/[\s"]/.test(arg) ? `"${arg.replaceAll('"', '\\"')}"` : arg);
const child = spawn(["pi", "--mode", "rpc", ...piArgs].map(quote).join(" "), { cwd: workspace, shell: true, stdio: ["pipe", "pipe", "inherit"] });

let seq = 0;
const waiting = new Map();
/** 发一条命令，等它的 response。 */
function command(body) {
  const id = `req-${++seq}`;
  child.stdin.write(`${JSON.stringify({ id, ...body })}\n`);
  return new Promise((resolve) => waiting.set(id, resolve));
}

let events = null;
let settled = null;
let lastEvent = Date.now();
const tools = {};
let finalText = null;
let aborted = false;

function onRecord(line) {
  const record = JSON.parse(line);
  lastEvent = Date.now();
  if (record.type === "response") {
    waiting.get(record.id)?.(record);
    waiting.delete(record.id);
    return;
  }
  events?.write(`${line}\n`);
  if (record.type === "tool_execution_start") tools[record.toolName] = (tools[record.toolName] ?? 0) + 1;
  if (record.type === "message_end" && record.message.role === "assistant") {
    const text = record.message.content.filter((part) => part.type === "text").map((part) => part.text).join("");
    if (text) finalText = text;
  }
  if (record.type === "agent_settled") {
    aborted = record.aborted;
    settled?.();
  }
}

// 严格按 LF 分行：readline 会把 JSON 字符串里合法的 U+2028 / U+2029 也当成换行。
// 只扫新到的这一块：带截图的事件一行就有几 MB、分很多块到达，每块都从头重扫会越来越慢（同 pi 1.6.1 的修复）。
let pending = "";
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  let start = 0;
  for (let at = chunk.indexOf("\n"); at >= 0; at = chunk.indexOf("\n", start)) {
    const line = (pending + chunk.slice(start, at)).replace(/\r$/, "");
    pending = "";
    start = at + 1;
    if (line) onRecord(line);
  }
  pending += chunk.slice(start);
});
const exited = new Promise((resolve) => child.on("close", resolve));

const idle = setInterval(() => {
  const minutes = Math.floor((Date.now() - lastEvent) / 60_000);
  if (minutes >= IDLE_MINUTES) console.error(`[启动器] 已经 ${minutes} 分钟没有事件了。只是提示，不会中止。`);
}, 60_000);

const state = (await command({ type: "get_state" })).data;
const model = state.model ? `${state.model.provider}/${state.model.id}` : null;
const binding = JSON.parse(fs.readFileSync(path.join(workspace, ".pi-phone", "sessions", `${state.sessionId}.json`), "utf8"));
const instanceDir = path.resolve(workspace, binding.instance_dir);
const instance = () => JSON.parse(fs.readFileSync(path.join(instanceDir, "instance.json"), "utf8"));
events = fs.createWriteStream(path.join(instanceDir, "events.jsonl"), { flags: "a" });
console.error(`[启动器] 会话 ${state.sessionId}，模型 ${model}，实例目录 ${binding.instance_dir}`);

const operator = readline.createInterface({ input: process.stdin });
let handoffs = 0;
for (let input = firstInput; ; ) {
  const done = new Promise((resolve) => (settled = resolve));
  const accepted = await command({ type: "prompt", message: input });
  if (!accepted.success) {
    console.error(`[启动器] pi 没有接受这条输入：${accepted.error}`);
    break;
  }
  await done;
  if (!instance().needs_operator) break;
  // 模型请求了人工接管：进程留着，手机一直绑着，等值守的人处理完
  handoffs++;
  const request = fs.readFileSync(path.join(instanceDir, "handoffs.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).findLast((l) => l.event === "requested");
  console.error(`[启动器] 需要人工接管（手机 ${request.phone}）。原因：${request.reason}\n          要做的操作：${request.required_operation}\n          处理完之后在这里输入给模型的回复并回车：`);
  input = await new Promise((resolve) => operator.once("line", resolve));
}
operator.close();

// 关闭标准输入是 pi 约定的退出方式；它会停掉手机控制程序、释放设备锁，要等它自己退出
child.stdin.end();
const exitCode = await exited;
clearInterval(idle);
events.end();

const count = (name) => {
  const file = path.join(instanceDir, name);
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).length : 0;
};
const record = instance();
const outcome = {
  session_id: state.sessionId,
  session_file: state.sessionFile,
  task: record.task,
  phone: record.bindings.at(-1)?.phone ?? null,
  model,
  started_at: startedAt,
  ended_at: new Date().toISOString(),
  // 退出码和 aborted 只说明进程和这次运行是怎么结束的，不说明任务做成没有
  exit_code: exitCode,
  aborted,
  needs_operator: record.needs_operator,
  handoffs,
  preparation: record.processes.at(-1).steps,
  tool_calls: tools,
  actions: count("actions.jsonl"),
  records: count("records.jsonl"),
  capture: count("capture.jsonl"),
  final_text: finalText,
};
fs.writeFileSync(path.join(instanceDir, "outcome.json"), `${JSON.stringify(outcome, null, 2)}\n`);
console.log(JSON.stringify({ instance_dir: binding.instance_dir, ...outcome }, null, 2));
