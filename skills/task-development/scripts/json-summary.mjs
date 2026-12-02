// 把 `pi --mode json` 的输出压成一份可读的摘要：每条消息的角色、文字开头、图片大小、工具调用。
//
//   node json-summary.mjs <输出文件.jsonl>
import fs from "node:fs";

const clip = (text, n = 300) => (text.length > n ? `${text.slice(0, n)}…(${text.length})` : text);

function parts(content) {
  if (typeof content === "string") return [clip(content)];
  return content.map((part) => {
    if (part.type === "text") return clip(part.text);
    if (part.type === "image") return `[image ${part.mimeType} ${Math.round((part.data.length * 3) / 4 / 1024)} KB]`;
    if (part.type === "toolCall") return `→ ${part.name} ${clip(JSON.stringify(part.arguments))}`;
    if (part.type === "thinking") return `(thinking ${part.thinking.length})`;
    return `[${part.type}]`;
  });
}

const counts = {};
for (const line of fs.readFileSync(process.argv[2], "utf8").split("\n")) {
  if (!line) continue;
  const event = JSON.parse(line);
  counts[event.type] = (counts[event.type] ?? 0) + 1;
  if (event.type === "message_end") {
    const m = event.message;
    const head = [m.role, m.customType, m.toolName, m.isError ? "isError" : "", m.stopReason, m.errorMessage].filter(Boolean).join(" ");
    console.log(`## ${head}\n${parts(m.content).join("\n")}\n`);
  }
}
console.log(JSON.stringify(counts));
