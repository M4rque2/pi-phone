interface LockFile {
    pid: number;
    instance_dir: string;
    time: string;
}
/** 当前持有这台手机的进程；没人持有时返回 null。持有进程已退出的孤儿锁在这里回收。 */
export declare function holderOf(serial: string): LockFile | null;
/** 取设备锁。取到返回 true；被别的活着的进程持有时返回 false。 */
export declare function acquire(serial: string, instanceDir: string): boolean;
export declare function release(serial: string): void;
export {};
