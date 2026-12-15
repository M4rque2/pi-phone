export declare function readJson<T>(file: string): T;
export declare function readJsonIfExists<T>(file: string): T | undefined;
/** 原子写：先写同目录的临时文件，再 rename 覆盖。 */
export declare function writeJsonAtomic(file: string, value: unknown, mode?: number): void;
export declare function writeFileEnsured(file: string, data: string | Uint8Array): void;
