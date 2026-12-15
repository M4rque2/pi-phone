import { type Launch } from "./config.js";
import { Capture } from "./capture.js";
import { type InstanceRecord } from "./binding.js";
import { Phone } from "./phone.js";
/** 工具的结果：一段文本，可选一张截图（base64 的 PNG）。 */
export interface ToolOutput {
    text: string;
    image?: string;
    isError?: boolean;
}
/** 如实告诉模型的错误：没有执行任何手机动作，或者执行不了。 */
export declare class ToolError extends Error {
}
export declare const ACTIONS: readonly ["click", "long_press", "double_tap", "swipe", "type", "key", "open", "wait"];
export interface ActionInput {
    observation_id: string;
    expectation: string;
    action: (typeof ACTIONS)[number];
    coordinate?: number[];
    start?: number[];
    end?: number[];
    duration_ms?: number;
    text?: string;
    key?: string;
    app?: string;
    seconds?: number;
}
/** 一个 pi 会话对应的手机控制状态：当前手机、当前 observation、实例目录里的各种记录。 */
export declare class Session {
    readonly launch: Launch;
    readonly resumed: boolean;
    record: InstanceRecord;
    phone: Phone | null;
    label: string | null;
    unboundReason: string;
    /** 手机准备（§6.1）跑完的时刻；不管成没成。 */
    prepared: Promise<void>;
    readonly capture: Capture;
    private steps;
    /** 还没告诉过模型的准备问题。 */
    private problems;
    /** 还没告诉过模型的宿主机环境问题：重试没有用，得人处理。 */
    private errors;
    /** 下一次输入需要首帧时，这里是原因；不需要时是 null。 */
    private pendingFrame;
    private observation;
    private lastRaster;
    private lastExpectation;
    private counter;
    private tail;
    constructor(launch: Launch);
    /** 实例目录下某个文件在工作区内的相对路径，给模型用。 */
    rel(...parts: string[]): string;
    private file;
    private save;
    /** 手机操作排队，一次只做一个。 */
    enqueue<T>(fn: () => Promise<T>): Promise<T>;
    private requirePhone;
    private invalidate;
    private step;
    /** 握手之后做的手机准备：选机加锁 → 输入法、回桌面（只有新会话）→ 抓包 → 首帧。哪一步不成就记下原因，不重试。 */
    prepare(): Promise<void>;
    private selectNew;
    private selectResumed;
    /** 按工作区的手机策略选：指定了手机就用那台，否则在手机池里找一台。 */
    private selectByPolicy;
    /** 选一台手机并加锁。成功返回 null，失败返回原因。name 为 null 时在整个手机池里找。 */
    private select;
    private attach;
    /** 输入法自愈：切到 ADB Keyboard，原来的输入法记进 device-state 等着还原。返回问题；没问题返回 null。 */
    private imeStep;
    private homeStep;
    /**
     * extension 在每次 agent 运行开始前来问：手机准备得怎么样、要不要首帧（§7.4）。
     * 要不要首帧由这里判断：已绑定手机，且这个进程还没交付过首帧、刚重新绑定，或者正从 handoff 恢复。
     */
    initialObservation(fresh?: boolean): Promise<{
        phone: string | null;
        unbound_reason: string | null;
        problems: string[];
        errors: string[];
        frame: ToolOutput | null;
    }>;
    /** 新实例、恢复、handoff 之后共用的首帧入口：旧 observation 作废，按和 gui_observe 相同的流程产生一张新的。 */
    private prepareInitialObservation;
    private observe;
    guiObserve(): Promise<ToolOutput>;
    guiAction(input: ActionInput): Promise<ToolOutput>;
    private echo;
    private logAction;
    /** 校验动作的参数并换算坐标，返回执行它的函数。参数不对时抛 ToolError，这时还没有动过手机。 */
    private plan;
    /** app 别名 → 包名：工作区 apps/<别名>/capture.json 里的 package；没有这个文件就把它当包名。 */
    private packageOf;
    guiTree(): Promise<ToolOutput>;
    adbShell(command: string, timeoutSeconds: number): Promise<ToolOutput>;
    captureStart(app: string | undefined): Promise<ToolOutput>;
    captureStop(): Promise<ToolOutput>;
    captureStatus(): ToolOutput;
    captureList(filter: string | undefined, offset: number | undefined, limit: number): ToolOutput;
    captureGet(seq: number): ToolOutput;
    recordAppend(type: string, record: unknown): ToolOutput;
    handoff(reason: string, requiredOperation: string): ToolOutput;
    deviceList(): Promise<ToolOutput>;
    deviceBind(name: string | undefined): Promise<ToolOutput>;
    deviceUnbind(): Promise<ToolOutput>;
    deviceCurrent(): ToolOutput;
    /** 给 extension 的状态栏用。unbound_summary 是一行版，状态栏放不下整段修复说明。 */
    status(): {
        phone: string | null;
        unbound_reason: string | null;
        unbound_summary: string | null;
        task: string | null;
    };
    /** 退出前唯一必须做的事：释放设备锁。 */
    shutdown(): void;
}
