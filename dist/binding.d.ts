import type { Launch } from "./config.js";
export type StepName = "select" | "ime" | "home" | "capture" | "first_frame";
export interface StepResult {
    step: StepName;
    status: "ok" | "failed" | "skipped";
    reason?: string;
    time: string;
}
/** 实例 → 手机的绑定记录，实例目录下的 instance.json（§8.5）。手机只记 label。 */
export interface InstanceRecord {
    version: 1;
    task: string | null;
    session_id: string | null;
    session_file: string | null;
    started_at: string;
    ended_at: string | null;
    /** 当前绑定的手机的 label；未绑定是 null。进程正常退出时保留，恢复时只认它。 */
    phone: string | null;
    bindings: {
        time: string;
        event: "bind" | "unbind";
        phone: string;
        reason: string;
    }[];
    /** 每个手机控制程序进程一条：手机准备各步的结果和原因。 */
    processes: {
        pid: number;
        started_at: string;
        resumed: boolean;
        steps: StepResult[];
    }[];
    needs_operator: boolean;
}
export declare function instanceFile(instanceDir: string): string;
export declare function loadInstance(instanceDir: string): InstanceRecord | undefined;
export declare function newInstance(launch: Launch): InstanceRecord;
export declare function saveInstance(instanceDir: string, record: InstanceRecord): void;
