import { type Launch } from "./config.js";
import type { Phone } from "./phone.js";
/** 抓包自己的状态，和手机是否已绑定是两回事（§6.2）。 */
export type CaptureState = "不可用" | "未启动" | "已接好" | "已断开" | "失败";
/** 工作区里 apps/<app>/capture.json 的内容。 */
export interface AppConfig {
    /** app 的包名，也是主进程的进程名。 */
    package: string;
    /** 要入库的 API：URL 的路径，`*` 匹配任意一段字符。 */
    apis?: string[];
}
export declare function readAppConfig(workspace: string, app: string): AppConfig | undefined;
/**
 * 抓包（§6.2）：把工作区的 apps/<app>/hook.js 加载进目标 app，hook 用 send() 发回来的响应原样写到实例目录。
 * 有 task 的会话只写 capture.json 清单内的 API（入库）；没有 task 的会话全部都写（探索）。
 * 接上之后意外断开的，等目标 app 再次运行起来自动重新接上，中间这一段记为缺口。
 */
export declare class Capture {
    private readonly launch;
    private readonly rel;
    state: CaptureState;
    reason: string | null;
    private readonly mode;
    private readonly dataName;
    private readonly dataFile;
    private readonly eventsFile;
    private entries;
    private bytes;
    private target;
    private live;
    /** 等着自动接上的 app：它的主进程一出现就接。不等时是 null。 */
    private pending;
    /** 连续几次刚接上就断。 */
    private quick;
    /** 自动重接连续失败了几次。 */
    private failures;
    /** 入库方式下，不在清单里、没有写入的响应数。 */
    private notListed;
    private hook;
    constructor(launch: Launch, rel: (...parts: string[]) => string);
    /** 恢复的会话：把之前写下的数据重新建成索引；上一个进程没来得及记断开的，补记成缺口。 */
    private loadExisting;
    private events;
    private event;
    /**
     * 按 §6.2 的顺序检查各项前提，接上目标 app。接没接上看 state。
     * wait：只差目标 app 没在运行时，等它运行起来再自动接上（任务启动时程序自己接抓包用）。
     */
    start(phone: Phone, options: {
        app?: string;
        open: boolean;
        wait?: boolean;
    }): Promise<void>;
    /** 是不是在等目标 app 运行起来好自动接上。 */
    get waiting(): boolean;
    /**
     * 自动重接（§6.2、§18.2）：抓包意外断开之后，等目标 app 的主进程再次出现就重新接上。
     * 不打开 app，不动屏幕；app 没在运行时什么都不做，下次再看。由会话在每次看过屏幕之后调用，和手机操作排在同一个队里。
     */
    reattach(phone: Phone): Promise<void>;
    private connect;
    /** 卸载 hook 并断开。app 和 frida server 照常运行。卸载有时限，到时直接断开，这一段记为缺口。 */
    stop(why: string): Promise<void>;
    /** 进程退出前：只来得及记一笔。 */
    shutdown(): void;
    private onMessage;
    private problem;
    private onResponse;
    /** 随抓包取下的媒体文件：字节存到 media/<产物类型>/，数据文件里记一行。 */
    private onMedia;
    private write;
    status(): Record<string, unknown>;
    /** 列出抓到的请求，一条一行，不含响应体。不给 offset 时给最新的 limit 条。 */
    list(filter: string | undefined, offset: number | undefined, limit: number): Record<string, unknown>;
    /** 把一条的详情写成多行的 JSON 文件，返回路径和一句摘要。响应体是 JSON 时展开，方便按行读。 */
    get(seq: number): Record<string, unknown>;
}
