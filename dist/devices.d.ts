/** 设备注册表里的一条。serial 和手机号只留在注册表和程序内部，给模型的只有 label。 */
export interface DeviceEntry {
    serial: string;
    label: string;
    root?: boolean | null;
    capture?: boolean | null;
    sim?: {
        number?: string;
        carrier?: string;
    } | null;
    accounts?: Record<string, string>;
}
/** adb 本身能不能用。不能用时 devices 只剩注册表里的，states 是空的。 */
export type AdbStatus = {
    ok: true;
    path: string;
} | {
    ok: false;
    path: string;
    summary: string;
    hint: string | null;
    problem: string;
};
export interface Pool {
    devices: DeviceEntry[];
    /** serial → `adb devices` 的状态；不在里面就是没连着。 */
    states: Map<string, string>;
    adb: AdbStatus;
}
/** 读注册表（没有就创建），把连着但没登记的手机补成一条记录。adb 用不了时不抛错，把原因放进 pool.adb。 */
export declare function syncRegistry(): Promise<Pool>;
export declare function findDevice(pool: Pool, name: string): DeviceEntry | undefined;
/** 一台手机现在为什么用不了；能用时返回 null。不看锁。 */
export declare function unavailable(pool: Pool, device: DeviceEntry): string | null;
