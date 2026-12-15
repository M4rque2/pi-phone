/** 数据流文件里的一行：带一个本实例内唯一的 id 和时间。 */
export declare function formatLine(value: Record<string, unknown>): {
    id: string;
    time: string;
    line: string;
};
/** 往实例的数据流文件末尾追加一行 JSON。 */
export declare function appendLine(file: string, value: Record<string, unknown>): string;
