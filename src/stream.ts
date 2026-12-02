import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** 数据流文件里的一行：带一个本实例内唯一的 id 和时间。 */
export function formatLine(value: Record<string, unknown>): { id: string; time: string; line: string } {
  const id = crypto.randomUUID();
  const time = new Date().toISOString();
  return { id, time, line: `${JSON.stringify({ id, time, ...value })}\n` };
}

/** 往实例的数据流文件末尾追加一行 JSON。 */
export function appendLine(file: string, value: Record<string, unknown>): string {
  const { id, line } = formatLine(value);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, line);
  return id;
}
