import fs from "node:fs";
import path from "node:path";
import { homePaths } from "./config.js";
import { Capture, readAppConfig } from "./capture.js";
import { loadInstance, newInstance, saveInstance } from "./binding.js";
import { findDevice, syncRegistry, unavailable } from "./devices.js";
import { readJson, readJsonIfExists, writeFileEnsured, writeJsonAtomic } from "./json.js";
import { acquire, holderOf, release } from "./lock.js";
import { ADB_KEYBOARD, AdbUnavailable, KEYS, Phone } from "./phone.js";
import { changeRatio, decodePng, downscale } from "./png.js";
import { ProcessTimeout, sleep } from "./process.js";
import { settings } from "./config.js";
import { validateShape } from "./records.js";
import { appendLine } from "./stream.js";
import { compressUiTree } from "./tree.js";
/** 如实告诉模型的错误：没有执行任何手机动作，或者执行不了。 */
export class ToolError extends Error {
}
export const ACTIONS = ["click", "long_press", "double_tap", "swipe", "type", "key", "open", "wait"];
const STEP_LABEL = {
    select: "选手机",
    ime: "输入法",
    home: "回桌面",
    capture: "抓包",
    first_frame: "首帧",
};
function json(value) {
    return JSON.stringify(value, null, 2);
}
function message(error) {
    return error instanceof Error ? error.message : String(error);
}
/** 一个 pi 会话对应的手机控制状态：当前手机、当前 observation、实例目录里的各种记录。 */
export class Session {
    launch;
    resumed;
    record;
    phone = null;
    label = null;
    unboundReason = "手机准备还没有完成";
    /** 手机准备（§6.1）跑完的时刻；不管成没成。 */
    prepared = Promise.resolve();
    capture;
    steps = [];
    /** 还没告诉过模型的准备问题。 */
    problems = [];
    /** 还没告诉过模型的宿主机环境问题：重试没有用，得人处理。 */
    errors = [];
    /** 下一次输入需要首帧时，这里是原因；不需要时是 null。 */
    pendingFrame = null;
    observation = null;
    lastRaster = null;
    lastExpectation = null;
    counter = 0;
    tail = Promise.resolve();
    constructor(launch) {
        this.launch = launch;
        fs.mkdirSync(launch.instanceDir, { recursive: true });
        const existing = loadInstance(launch.instanceDir);
        this.resumed = existing !== undefined;
        this.record = existing ?? newInstance(launch);
        this.record.ended_at = null;
        this.record.processes.push({ pid: process.pid, started_at: new Date().toISOString(), resumed: this.resumed, steps: this.steps });
        this.save();
        this.capture = new Capture(launch, (...parts) => this.rel(...parts));
        const shots = path.join(launch.instanceDir, "screenshots");
        if (fs.existsSync(shots)) {
            for (const name of fs.readdirSync(shots)) {
                const n = /^obs-(\d+)\.png$/.exec(name);
                if (n)
                    this.counter = Math.max(this.counter, Number(n[1]));
            }
        }
    }
    /** 实例目录下某个文件在工作区内的相对路径，给模型用。 */
    rel(...parts) {
        return path.relative(this.launch.workspace, path.join(this.launch.instanceDir, ...parts)).replaceAll("\\", "/");
    }
    file(...parts) {
        return path.join(this.launch.instanceDir, ...parts);
    }
    save() {
        saveInstance(this.launch.instanceDir, this.record);
    }
    /** 手机操作排队，一次只做一个。 */
    enqueue(fn) {
        const next = this.tail.then(fn);
        this.tail = next.catch(() => undefined);
        return next;
    }
    requirePhone() {
        if (!this.phone)
            throw new ToolError(`未绑定手机：${this.unboundReason}`);
        return this.phone;
    }
    invalidate() {
        if (this.observation)
            this.observation.valid = false;
    }
    // ---------------------------------------------------------------- 手机准备
    step(step, status, reason) {
        this.steps.push({ step, status, ...(reason ? { reason } : {}), time: new Date().toISOString() });
        if (status === "failed")
            this.problems.push(`${STEP_LABEL[step]}：${reason}`);
        this.save();
    }
    /** 握手之后做的手机准备：选机加锁 → 输入法、回桌面（只有新会话）→ 抓包 → 首帧。哪一步不成就记下原因，不重试。 */
    prepare() {
        this.prepared = this.enqueue(async () => {
            try {
                const why = this.resumed ? await this.selectResumed() : await this.selectNew();
                if (why)
                    this.unboundReason = why;
            }
            catch (error) {
                // adb 用不了是宿主机环境问题：给模型的未绑定原因用能照着做的说法，完整修复说明单独进 errors
                if (error instanceof AdbUnavailable) {
                    this.unboundReason = `${error.summary}\n${error.hint}`;
                    this.errors.push(error.message);
                }
                else {
                    this.unboundReason = message(error);
                    this.problems.push(`${STEP_LABEL.select}：${this.unboundReason}`);
                }
                this.steps.push({ step: "select", status: "failed", reason: this.unboundReason, time: new Date().toISOString() });
                this.save();
            }
            if (!this.phone)
                return;
            if (!this.resumed) {
                await this.imeStep().then((problem) => this.step("ime", problem ? "failed" : "ok", problem ?? undefined), (error) => this.step("ime", "failed", message(error)));
                await this.homeStep().then(() => this.step("home", "ok"), (error) => this.step("home", "failed", message(error)));
            }
            // 新任务先把目标 app 拉到前台再接；恢复时只接，不动当前页面。目标 app 这时没在运行的，等它运行起来再自动接
            if (this.launch.task && this.launch.capture) {
                await this.capture.start(this.phone, { open: !this.resumed, wait: true });
                const attached = this.capture.state === "已接好";
                const outlook = this.capture.waiting ? "现在还没有抓包数据" : "这次没有抓包数据";
                this.step("capture", attached ? "ok" : "failed", attached ? undefined : `${this.capture.state}，${outlook}。${this.capture.reason}`);
            }
            this.pendingFrame = this.resumed ? "resume" : "new_instance";
            await this.observe().then(() => this.step("first_frame", "ok"), (error) => this.step("first_frame", "failed", message(error)));
        });
        return this.prepared;
    }
    async selectNew() {
        const { phone } = this.launch;
        if (phone === "none") {
            this.step("select", "skipped", "启动时指定了 --phone none");
            return "启动时指定了不要手机（--phone none）";
        }
        const why = phone === "auto" ? await this.selectByPolicy() : await this.select(phone, false, "启动时点名");
        this.step("select", why ? "failed" : "ok", why ?? undefined);
        return why;
    }
    async selectResumed() {
        const original = this.record.phone;
        if (!original) {
            this.step("select", "skipped", "恢复的会话原本没有绑定手机");
            return "恢复的会话原本没有绑定手机";
        }
        const { phone } = this.launch;
        if (phone !== "auto") {
            // adb 用不了时别按 label 对不上报"和 --phone 不一致"，那是另一回事
            if (phone !== "none") {
                const pool = await syncRegistry();
                if (!pool.adb.ok) {
                    const why = `adb 不可用：${pool.adb.summary}`;
                    this.errors.push(pool.adb.problem);
                    this.step("select", "failed", why);
                    return why;
                }
            }
            const named = phone === "none" ? null : findDevice(await syncRegistry(), phone);
            if (named?.label !== original) {
                const why = `恢复的会话原来绑定的是 ${original}，和这次启动的 --phone 不一致，没有绑定任何手机`;
                this.step("select", "failed", why);
                return why;
            }
        }
        const why = await this.select(original, false, "恢复会话，取回原手机");
        this.step("select", why ? "failed" : "ok", why ?? undefined);
        return why;
    }
    /** 按工作区的手机策略选：指定了手机就用那台，否则在手机池里找一台。 */
    selectByPolicy() {
        return this.select(this.launch.device, this.launch.capture, "按工作区的手机策略");
    }
    /** 选一台手机并加锁。成功返回 null，失败返回原因。name 为 null 时在整个手机池里找。 */
    async select(name, requireCapture, reason) {
        const pool = await syncRegistry();
        if (!pool.adb.ok) {
            return `没有可用的手机：${pool.adb.summary}。${pool.adb.hint ?? "先处理宿主机上的 adb。"}`;
        }
        const tryOne = (device) => {
            const why = unavailable(pool, device);
            if (why)
                return why;
            if (requireCapture && device.capture !== true)
                return "设备注册表里没有登记抓包能力，而工作区要求能抓包";
            if (!acquire(device.serial, this.launch.instanceDir))
                return "正被别的会话占用";
            return null;
        };
        if (name) {
            const device = findDevice(pool, name);
            if (!device)
                return "点名的手机不在设备注册表里";
            const why = tryOne(device);
            if (why)
                return `${device.label} ${why}`;
            this.attach(device, reason);
            return null;
        }
        const reasons = [];
        for (const device of pool.devices) {
            const why = tryOne(device);
            if (!why) {
                this.attach(device, reason);
                return null;
            }
            reasons.push(`${device.label} ${why}`);
        }
        return reasons.length ? `没有可用的手机（${reasons.join("；")}）` : "设备注册表里没有手机，也没有手机连着";
    }
    attach(device, reason) {
        this.phone = new Phone(device.serial);
        this.label = device.label;
        this.observation = null;
        this.lastRaster = null;
        this.lastExpectation = null;
        this.record.phone = device.label;
        this.record.bindings.push({ time: new Date().toISOString(), event: "bind", phone: device.label, reason });
        this.save();
    }
    /** 输入法自愈：切到 ADB Keyboard，原来的输入法记进 device-state 等着还原。返回问题；没问题返回 null。 */
    async imeStep() {
        const phone = this.requirePhone();
        if (!(await phone.installedImes()).includes(ADB_KEYBOARD)) {
            return "这台手机没有安装 ADB Keyboard（com.android.adbkeyboard），type 动作只能输入 ASCII 字符";
        }
        const current = await phone.currentIme();
        if (current !== ADB_KEYBOARD) {
            const file = homePaths.deviceState(phone.serial);
            writeJsonAtomic(file, { ...readJsonIfExists(file), ime_to_restore: current });
            await phone.setIme(ADB_KEYBOARD);
        }
        return null;
    }
    async homeStep() {
        const phone = this.requirePhone();
        if (!(await phone.screenState()).awake)
            await phone.wake();
        await phone.key("Home");
        await sleep(settings.settleMs);
    }
    /**
     * extension 在每次 agent 运行开始前来问：手机准备得怎么样、要不要首帧（§7.4）。
     * 要不要首帧由这里判断：已绑定手机，且这个进程还没交付过首帧、刚重新绑定，或者正从 handoff 恢复。
     */
    initialObservation(fresh = false) {
        return this.enqueue(async () => {
            let frame = null;
            if (this.phone && (this.pendingFrame || fresh)) {
                try {
                    frame = await this.prepareInitialObservation(this.pendingFrame ?? "refresh", fresh);
                    this.pendingFrame = null;
                }
                catch (error) {
                    this.problems.push(`首帧：${message(error)}`);
                }
            }
            if (this.record.needs_operator) {
                this.record.needs_operator = false;
                this.save();
                appendLine(this.file("handoffs.jsonl"), { event: "resumed" });
            }
            const problems = this.problems;
            this.problems = [];
            const errors = this.errors;
            this.errors = [];
            return { phone: this.label, unbound_reason: this.phone ? null : this.unboundReason, problems, errors, frame };
        });
    }
    /** 新实例、恢复、handoff 之后共用的首帧入口：旧 observation 作废，按和 gui_observe 相同的流程产生一张新的。 */
    async prepareInitialObservation(reason, fresh) {
        const current = this.observation;
        const observation = !fresh && current?.valid && Date.now() - current.takenAt < 5000 ? current : await this.observe();
        return { text: json({ ...observation.meta, initial_observation: reason }), image: observation.image };
    }
    // ---------------------------------------------------------------- 观察与动作
    async observe() {
        const phone = this.requirePhone();
        this.invalidate();
        let state = await phone.screenState();
        const woke = !state.awake;
        if (woke) {
            await phone.wake();
            state = await phone.screenState();
        }
        const png = await phone.screencap();
        const full = decodePng(png);
        const id = `obs-${++this.counter}`;
        writeFileEnsured(this.file("screenshots", `${id}.png`), png);
        // screen_change 只是给模型的辅助指标，用内部缩略图比较；模型看到的截图由 extension 缩放。
        const thumbDivisor = Math.max(1, Math.ceil(Math.max(full.width, full.height) / 512));
        const thumb = downscale(full, thumbDivisor);
        const change = this.lastRaster ? changeRatio(this.lastRaster, thumb) : null;
        this.lastRaster = thumb;
        this.observation = {
            id,
            valid: true,
            takenAt: Date.now(),
            width: full.width,
            height: full.height,
            meta: {
                observation_id: id,
                time: new Date().toISOString(),
                width: full.width,
                height: full.height,
                device_width: full.width,
                device_height: full.height,
                coordinate_space: "device_px",
                activity: state.activity,
                task_depth: state.taskDepth,
                screen_change: change,
                ...(woke ? { woke_screen: true } : {}),
            },
            image: png.toString("base64"),
        };
        // 抓包断开后在等目标 app 重新运行：每看一次屏幕就排一次重接，排在这次操作后面，不让它等
        if (this.capture.waiting)
            void this.enqueue(() => this.capture.reattach(phone)).catch(() => undefined);
        return this.observation;
    }
    guiObserve() {
        return this.enqueue(async () => {
            const observation = await this.observe();
            return { text: json({ ...observation.meta, previous_expectation: this.lastExpectation }), image: observation.image };
        });
    }
    guiAction(input) {
        return this.enqueue(async () => {
            const phone = this.requirePhone();
            const current = this.observation;
            if (!current?.valid || current.id !== input.observation_id) {
                return {
                    isError: true,
                    text: json({
                        execution_status: "rejected",
                        reason: "stale_observation",
                        message: `observation ${input.observation_id} 已经过期，没有执行任何动作。先调用 mcp__phone__gui_observe 取当前屏幕，再基于新的 observation 决定动作。`,
                    }),
                };
            }
            const execute = this.plan(phone, current, input);
            const echo = this.echo(input);
            current.valid = false;
            this.lastExpectation = input.expectation;
            const receipt = {
                execution_status: "adb_completed",
                observation_status: "captured",
                effect_status: "unverified",
                action: echo,
                previous_observation_id: current.id,
            };
            try {
                await execute();
            }
            catch (error) {
                receipt.execution_status = error instanceof ProcessTimeout ? "unknown" : "adb_failed";
                receipt.observation_status = "not_captured";
                receipt.error = message(error);
                receipt.message = "动作没有确认执行，当前没有有效的 observation。不要直接重复这个动作，先调用 mcp__phone__gui_observe 看屏幕现在的样子。";
                this.logAction(input, receipt);
                return { isError: true, text: json(receipt) };
            }
            await sleep(settings.settleMs);
            let observation;
            try {
                observation = await this.observe();
            }
            catch (error) {
                receipt.observation_status = "failed";
                receipt.error = message(error);
                receipt.message = "动作已经发给手机，但动作后的截图失败。需要屏幕时调用 mcp__phone__gui_observe。";
                this.logAction(input, receipt);
                return { isError: true, text: json(receipt) };
            }
            const { observation_id, time, ...rest } = observation.meta;
            Object.assign(receipt, { observation_id, previous_expectation: input.expectation, ...rest, time });
            this.logAction(input, receipt);
            return { text: json(receipt), image: observation.image };
        });
    }
    echo(input) {
        const { observation_id: _id, expectation: _expectation, action, ...params } = input;
        return { type: action, ...params };
    }
    logAction(input, receipt) {
        // pi extension 会用模型视图层写包含原始点/换算点的完整记录；这里只在独立使用时写设备层记录。
        if (this.launch.modelView)
            return;
        appendLine(this.file("actions.jsonl"), { expectation: input.expectation, ...receipt });
    }
    /** 校验动作的参数并换算坐标，返回执行它的函数。参数不对时抛 ToolError，这时还没有动过手机。 */
    plan(phone, observation, input) {
        const point = (name) => {
            const value = input[name];
            const valid = Array.isArray(value) &&
                value.length === 2 &&
                value.every((n) => typeof n === "number" && Number.isInteger(n)) &&
                value.every((n, index) => n >= 0 && n < (index === 0 ? observation.width : observation.height));
            if (!valid) {
                throw new ToolError(`动作 ${input.action} 的参数 ${name} 不对：收到的是 ${JSON.stringify(value)}。设备尺寸 ${observation.width}×${observation.height}，坐标需为 [x, y]，两个数都是设备像素整数，0 ≤ x < ${observation.width}、0 ≤ y < ${observation.height}，[0,0] 左上。没有执行任何动作，observation 仍然有效。`);
            }
            // 设备层只接受设备像素；模型坐标空间 → 设备像素的换算由 extension 做。
            return [value[0], value[1]];
        };
        const need = (name, value) => {
            if (value === undefined)
                throw new ToolError(`动作 ${input.action} 需要参数 ${name}。没有执行任何动作，observation 仍然有效。`);
            return value;
        };
        switch (input.action) {
            case "click": {
                const [x, y] = point("coordinate");
                return () => phone.tap(x, y);
            }
            case "long_press": {
                const [x, y] = point("coordinate");
                return () => phone.longPress(x, y, input.duration_ms ?? 800);
            }
            case "double_tap": {
                const [x, y] = point("coordinate");
                return () => phone.doubleTap(x, y);
            }
            case "swipe": {
                const [x1, y1] = point("start");
                const [x2, y2] = point("end");
                return () => phone.swipe(x1, y1, x2, y2, input.duration_ms ?? 300);
            }
            case "type": {
                const text = need("text", input.text);
                return () => phone.typeText(text);
            }
            case "key": {
                const key = need("key", input.key);
                if (!(key in KEYS))
                    throw new ToolError(`key 只能是 ${Object.keys(KEYS).join(" / ")}。没有执行任何动作，observation 仍然有效。`);
                return () => phone.key(key);
            }
            case "open": {
                const app = need("app", input.app);
                return () => phone.open(this.packageOf(app));
            }
            case "wait": {
                const seconds = input.seconds ?? 2;
                return () => sleep(seconds * 1000);
            }
            default:
                throw new ToolError(`没有 ${String(input.action)} 这个动作，可用的动作：${ACTIONS.join(" / ")}。没有执行任何动作，observation 仍然有效。`);
        }
    }
    /** app 别名 → 包名：工作区 apps/<别名>/capture.json 里的 package；没有这个文件就把它当包名。 */
    packageOf(app) {
        return readAppConfig(this.launch.workspace, app)?.package ?? app;
    }
    guiTree() {
        return this.enqueue(async () => {
            const phone = this.requirePhone();
            const observation = this.observation;
            if (!observation)
                throw new ToolError("绑定之后还没有观察过屏幕，先调用 mcp__phone__gui_observe。");
            const state = await phone.screenState();
            const xml = await phone.dumpUi();
            const header = `observation ${observation.id}（设备 ${observation.width}×${observation.height}），activity ${state.activity}，bounds 是 [左,上][右,下]，坐标空间 device_px，坐标是设备像素整数`;
            const tree = compressUiTree(xml, header);
            writeFileEnsured(this.file("ui", `${observation.id}.xml`), tree.text);
            return {
                text: json({
                    path: this.rel("ui", `${observation.id}.xml`),
                    summary: `界面层级 ${tree.nodes} 个节点，activity ${state.activity}。用 read 读这个文件。`,
                }),
            };
        });
    }
    adbShell(command, timeoutSeconds) {
        return this.enqueue(async () => {
            const phone = this.requirePhone();
            this.invalidate();
            const result = await phone.adb(["shell", command], timeoutSeconds * 1000);
            const out = phone.redact(`${result.stdout.toString("utf8")}${result.stderr}`).trimEnd();
            appendLine(this.file("actions.jsonl"), { action: { type: "adb_shell", command }, exit_code: result.code });
            return {
                isError: result.code !== 0,
                text: `${out}\n[退出码 ${result.code}；当前 observation 已失效，需要屏幕时调用 mcp__phone__gui_observe]`,
            };
        });
    }
    // ---------------------------------------------------------------- 抓包
    captureStart(app) {
        return this.enqueue(async () => {
            await this.capture.start(this.requirePhone(), { app, open: false });
            return { isError: this.capture.state !== "已接好", text: json(this.capture.status()) };
        });
    }
    captureStop() {
        return this.enqueue(async () => {
            await this.capture.stop("调用了 mcp__phone__capture_stop");
            return { text: json(this.capture.status()) };
        });
    }
    captureStatus() {
        return { text: json(this.capture.status()) };
    }
    captureList(filter, offset, limit) {
        return { text: json(this.capture.list(filter, offset, limit)) };
    }
    captureGet(seq) {
        return { text: json(this.capture.get(seq)) };
    }
    // ---------------------------------------------------------------- 记录与交接
    recordAppend(type, record) {
        const templateFile = this.file("records.template.json");
        if (!fs.existsSync(templateFile)) {
            throw new ToolError("这个会话没有记录模板（实例目录里没有 records.template.json），不能提交记录。");
        }
        const template = readJson(templateFile);
        if (!(type in template)) {
            throw new ToolError(`记录模板里没有 "${type}" 这种记录，可用的 type：${Object.keys(template).join("、")}。没有写入。`);
        }
        const problems = validateShape(template[type], record, type);
        if (problems.length) {
            throw new ToolError(`记录的结构和模板不一致，没有写入：\n${problems.join("\n")}\n改正后重新提交；看不到的内容填 null，key 不能增减。`);
        }
        const id = appendLine(this.file("records.jsonl"), { type, record });
        return { text: json({ status: "appended", id, type }) };
    }
    handoff(reason, requiredOperation) {
        this.invalidate();
        this.pendingFrame = "handoff";
        this.record.needs_operator = true;
        this.save();
        appendLine(this.file("handoffs.jsonl"), {
            event: "requested",
            session_id: this.launch.sessionId,
            session_file: this.launch.sessionFile,
            phone: this.label,
            reason,
            required_operation: requiredOperation,
        });
        return {
            text: json({
                status: "needs-operator",
                message: "已记录人工接管请求。当前 observation 已失效，这一轮不要再操作手机；说明需要人做什么，然后结束这一轮。操作员处理完回复之后，会收到当时屏幕的新首帧。",
            }),
        };
    }
    // ---------------------------------------------------------------- 手机管理
    async deviceList() {
        const pool = await syncRegistry();
        const flag = (value) => (value === true ? "是" : value === false ? "否" : "未知");
        return {
            text: json({
                registry_file: homePaths.registry.replaceAll("\\", "/"),
                // adb 用不了时照样把注册表里的手机列出来，把原因放在最上面，别让整个工具报错
                adb: pool.adb.ok ? { ok: true, path: pool.adb.path } : { ok: false, path: pool.adb.path, problem: pool.adb.problem },
                note: "registry_file 里有 serial 和手机号，不要读它的内容。root、抓包能力在手机上探查后按 task-development 这个 skill 的 capture.md 登记；SIM 卡和手机号由人自己填进这个文件。",
                devices: pool.devices.map((device) => ({
                    label: device.label,
                    status: unavailable(pool, device) ?? "在线，已授权",
                    root: flag(device.root),
                    capture: flag(device.capture),
                    sim_registered: Boolean(device.sim?.number),
                    bound: device.label === this.label ? "本会话" : holderOf(device.serial) ? "别的会话" : "空闲",
                })),
            }),
        };
    }
    deviceBind(name) {
        return this.enqueue(async () => {
            if (this.phone)
                throw new ToolError(`已经绑定着 ${this.label}。要换手机，先调用 mcp__phone__device_unbind。`);
            const why = name ? await this.select(name, false, "mcp__phone__device_bind 点名") : await this.selectByPolicy();
            if (why) {
                this.unboundReason = why;
                throw new ToolError(`没有绑定：${why}`);
            }
            this.pendingFrame = "rebind";
            const ime = await this.imeStep().catch(message);
            return {
                text: json({
                    bound: this.label,
                    ime: ime ?? "ADB Keyboard 已启用",
                    message: "已绑定并加锁，手机留在当前页面。之前的 observation 全部作废，调用 mcp__phone__gui_observe 取当前屏幕。",
                }),
            };
        });
    }
    deviceUnbind() {
        return this.enqueue(async () => {
            const phone = this.requirePhone();
            const label = this.label;
            await this.capture.stop("手机已解绑");
            release(phone.serial);
            this.invalidate();
            this.phone = null;
            this.label = null;
            this.pendingFrame = null;
            this.unboundReason = "已经用 mcp__phone__device_unbind 解绑";
            this.record.phone = null;
            this.record.bindings.push({ time: new Date().toISOString(), event: "unbind", phone: label, reason: "mcp__phone__device_unbind" });
            this.save();
            return { text: json({ unbound: label, message: "已解绑并解锁，别的会话现在可以绑定这台手机。" }) };
        });
    }
    deviceCurrent() {
        const state = this.phone ? readJsonIfExists(homePaths.deviceState(this.phone.serial)) : undefined;
        return {
            text: json({
                phone: this.label,
                ...(this.phone ? {} : { unbound_reason: this.unboundReason }),
                instance_dir: this.rel(),
                task: this.record.task,
                app: this.launch.app,
                observation: this.observation?.valid ? this.observation.id : null,
                capture: this.capture.state,
                ...(state?.ime_to_restore ? { ime_to_restore: state.ime_to_restore } : {}),
                needs_operator: this.record.needs_operator,
            }),
        };
    }
    /** 给 extension 的状态栏用。unbound_summary 是一行版，状态栏放不下整段修复说明。 */
    status() {
        const unbound = this.phone ? null : this.unboundReason;
        return {
            phone: this.label,
            unbound_reason: unbound,
            unbound_summary: unbound === null ? null : unbound.split(/\r?\n/)[0].trim(),
            task: this.record.task,
        };
    }
    /** 退出前唯一必须做的事：释放设备锁。 */
    shutdown() {
        this.capture.shutdown();
        if (this.phone)
            release(this.phone.serial);
        this.record.ended_at = new Date().toISOString();
        this.save();
    }
}
