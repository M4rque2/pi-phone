export interface RunResult {
    stdout: Buffer;
    stderr: string;
    code: number;
}
export declare class ProcessTimeout extends Error {
}
/** 运行一个子进程，收集输出。非零退出码不抛错，由调用方判断；超时杀掉进程并抛 ProcessTimeout。 */
export declare function run(command: string, args: string[], timeoutMs: number): Promise<RunResult>;
export declare function sleep(ms: number): Promise<void>;
