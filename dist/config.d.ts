/** host runtime 目录：默认 ~/.pi-phone，PI_PHONE_HOME 可覆盖。 */
export declare const phoneHome: string;
export declare const homePaths: {
    config: string;
    registry: string;
    locks: string;
    deviceState: (serial: string) => string;
};
export declare function fileSafe(name: string): string;
export declare const settings: {
    adb: string;
    settleMs: number;
    adbTimeoutMs: number;
    /** 宿主机上 frida 模块的目录。不是 package 的依赖，要抓包的宿主机自己装（§14.3）。 */
    frida: string;
    /** 手机上 frida server 的位置。 */
    fridaServer: string;
    /** 卸载 hook、断开连接各自最多等多久。 */
    captureUnloadMs: number;
};
export declare function stamp(date?: Date): string;
export declare function shortId(): string;
/** extension 通过环境变量交给手机控制程序的启动信息（§7.1）。独立于 pi 使用时这些都可以不给。 */
export interface Launch {
    workspace: string;
    instanceDir: string;
    /** 实例目录是不是程序自己建的（独立于 pi 使用）。 */
    standalone: boolean;
    /** 由 pi extension 提供模型视图层：MCP 只收发设备像素，动作日志由 extension 写。 */
    modelView: boolean;
    sessionId: string | null;
    sessionFile: string | null;
    task: string | null;
    /** auto | none | <serial 或 label> */
    phone: string;
    app: string | null;
    capture: boolean;
    device: string | null;
    controlToken: string;
}
export declare function readLaunch(): Launch;
