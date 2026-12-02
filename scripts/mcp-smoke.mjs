// 用官方 SDK 的客户端起一个手机控制程序，按顺序调用工具，把结果打印出来。用真手机。
//
//   node scripts/mcp-smoke.mjs <工作区目录> [步骤...]
//
// 步骤的写法：
//   tools                      列出工具
//   @initial                   走控制通道要首帧（extension 在 before_agent_start 里做的事）
//   @sleep:2                   等 2 秒
//   gui_observe                调用工具，没有参数
//   gui_action:{"action":"key","key":"Home","expectation":"回到桌面"}
//                              调用工具；observation_id 不写时自动填最近一次的，写 "$obs" 也一样
// 截图存到 <工作区>/smoke/ 下。实例目录、--phone 等用环境变量给（PI_PHONE_INSTANCE_DIR、PI_PHONE_TARGET…）。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const [workspaceArg, ...steps] = process.argv.slice(2);
const workspace = path.resolve(workspaceArg);
fs.mkdirSync(path.join(workspace, "smoke"), { recursive: true });
let instanceDir = process.env.PI_PHONE_INSTANCE_DIR ? path.resolve(process.env.PI_PHONE_INSTANCE_DIR) : null;

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL("../dist/mcp.js", import.meta.url))],
  env: { ...process.env, PI_PHONE_WORKSPACE: workspace, ...(instanceDir ? { PI_PHONE_INSTANCE_DIR: instanceDir } : {}) },
  cwd: workspace,
  stderr: "pipe",
});
transport.stderr.on("data", (chunk) => {
  const text = chunk.toString();
  process.stderr.write(text);
  const m = /实例目录：(.+)/.exec(text);
  if (m) instanceDir = m[1].trim();
});

const client = new Client({ name: "mcp-smoke", version: "0" });
await client.connect(transport);
console.log(`# instructions\n${client.getInstructions()}\n`);

let obs = null;
let shot = 0;

function show(label, content, isError) {
  console.log(`# ${label}${isError ? "  [isError]" : ""}`);
  for (const block of content) {
    if (block.type === "text") {
      console.log(block.text);
      const m = /"observation_id": "(obs-\d+)"/.exec(block.text);
      if (m) obs = m[1];
    } else if (block.type === "image") {
      const file = path.join(workspace, "smoke", `${String(++shot).padStart(2, "0")}-${obs}.png`);
      fs.writeFileSync(file, Buffer.from(block.data, "base64"));
      console.log(`[image ${block.mimeType} ${Math.round((block.data.length * 3) / 4 / 1024)} KB → ${file}]`);
    }
  }
  console.log();
}

for (const step of steps) {
  const started = Date.now();
  if (step === "tools") {
    const { tools } = await client.listTools();
    console.log(`# tools\n${tools.map((t) => `${t.name}  ${JSON.stringify(t.annotations ?? {})}`).join("\n")}\n`);
  } else if (step.startsWith("@sleep:")) {
    await new Promise((resolve) => setTimeout(resolve, Number(step.slice(7)) * 1000));
  } else if (step === "@initial") {
    for (let i = 0; !instanceDir && i < 50; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    const control = JSON.parse(fs.readFileSync(path.join(instanceDir, "control.json"), "utf8"));
    const response = await fetch(`${control.address}/initial-observation`, { headers: { authorization: `Bearer ${control.token}` } });
    const body = await response.json();
    const { frame, ...rest } = body;
    console.log(`# @initial (${Date.now() - started} ms)\n${JSON.stringify(rest, null, 2)}`);
    if (frame) show("首帧", [{ type: "text", text: frame.text }, { type: "image", data: frame.image, mimeType: "image/png" }], false);
    else console.log("（没有首帧）\n");
  } else {
    const colon = step.indexOf(":");
    const name = colon < 0 ? step : step.slice(0, colon);
    const args = colon < 0 ? {} : JSON.parse(step.slice(colon + 1));
    if (name === "gui_action" && (!args.observation_id || args.observation_id === "$obs")) args.observation_id = obs;
    const result = await client.callTool({ name, arguments: args });
    show(`${name} ${JSON.stringify(args)} (${Date.now() - started} ms)`, result.content, result.isError);
  }
}

await client.close();
