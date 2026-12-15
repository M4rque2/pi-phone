/**
 * 模型坐标空间与视图映射。这个模块不依赖 pi 或 adb，只做纯计算，供 extension 和单元测试使用。
 */
const FAMILY_RULES = [
    { vendor: "anthropic", space: "image_px", test: (token) => token.startsWith("claude") },
    { vendor: "openai", space: "image_px", test: (token) => token.startsWith("chatgpt") || token.startsWith("gpt") || /^o\d+$/.test(token) },
    { vendor: "zhipu", space: "image_px", test: (token) => token.startsWith("glm") },
    { vendor: "deepseek", space: "image_px", test: (token) => token.startsWith("deepseek") },
    { vendor: "qwen", space: "norm1000", test: (token) => token.startsWith("qwen") },
    { vendor: "kimi", space: "norm1000", test: (token) => token.startsWith("kimi") },
    { vendor: "google", space: "norm1000", test: (token) => token.startsWith("palm") || token.startsWith("gemini") || token.startsWith("gemma") },
];
/** 按分隔符切 token，取最靠右的模型家族名；公司名或平台前缀不参与判定。 */
function classifyModel(modelId) {
    const tokens = modelId.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    let hit = null;
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i];
        const rule = FAMILY_RULES.find((candidate) => candidate.test(token));
        if (rule)
            hit = { vendor: rule.vendor, space: rule.space, index: i, token };
    }
    if (!hit)
        return null;
    if (hit.vendor === "qwen") {
        // Qwen2 / Qwen2.5 是处理后图片像素，Qwen3 起是 0..999。
        let major = null;
        const inline = /^qwen(\d+)/.exec(hit.token);
        if (inline)
            major = Number(inline[1]);
        else if (hit.token === "qwen") {
            const next = tokens[hit.index + 1];
            if (next !== undefined && /^\d+$/.test(next))
                major = Number(next);
        }
        if (major !== null && major <= 2)
            return { vendor: hit.vendor, space: "image_px" };
    }
    return { vendor: hit.vendor, space: hit.space };
}
/** 校验并读取 phone.config.json 的 coordinate_space 覆盖表。非法值直接抛错。 */
export function parseSpaceOverrides(value) {
    if (value === undefined)
        return {};
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
        throw new Error("coordinate_space 必须是一个对象：键是模型 id（或 *），值是 image_px 或 norm1000");
    }
    const entries = [];
    for (const [key, entry] of Object.entries(value)) {
        if (!key)
            throw new Error("coordinate_space 的键不能是空字符串");
        if (entry !== "image_px" && entry !== "norm1000") {
            throw new Error(`coordinate_space["${key}"] 必须是 "image_px" 或 "norm1000"，收到 ${JSON.stringify(entry)}`);
        }
        entries.push([key, entry]);
    }
    return Object.fromEntries(entries);
}
/**
 * 解析模型坐标空间。优先级：模型 id 精确覆盖 > `*` 覆盖 > 内置模型家族表 > norm1000 兜底。
 */
export function resolveSpace(modelId, overrides = {}) {
    const id = modelId ?? "";
    if (id && Object.prototype.hasOwnProperty.call(overrides, id)) {
        return { space: overrides[id], source: "config", vendor: null, calibrated: true };
    }
    if (Object.prototype.hasOwnProperty.call(overrides, "*")) {
        return { space: overrides["*"], source: "config", vendor: null, calibrated: true };
    }
    const hit = id ? classifyModel(id) : null;
    if (hit)
        return { space: hit.space, source: "builtin", vendor: hit.vendor, calibrated: true };
    return { space: "norm1000", source: "fallback", vendor: null, calibrated: false };
}
/** 按当前空间校验一个模型坐标点。只检查整数和范围，不做单位猜测或吸附。 */
export function validatePoint(value, space, frame) {
    const received = JSON.stringify(value);
    if (!Array.isArray(value) || value.length !== 2 || value.some((n) => typeof n !== "number" || !Number.isInteger(n))) {
        return { ok: false, reason: `收到的是 ${received}。本帧截图 ${frame.width}×${frame.height}，坐标需为 [x, y]，两个数都是整数。` };
    }
    const x = value[0];
    const y = value[1];
    if (space === "image_px") {
        if (x < 0 || x >= frame.width || y < 0 || y >= frame.height) {
            return {
                ok: false,
                reason: `收到的是 ${received}。本帧截图 ${frame.width}×${frame.height}，坐标需为 [x, y]，两个数都是整数，0 ≤ x < ${frame.width}、0 ≤ y < ${frame.height}，[0,0] 左上。`,
            };
        }
    }
    else if (x < 0 || x > 1000 || y < 0 || y > 1000) {
        return {
            ok: false,
            reason: `收到的是 ${received}。本帧截图 ${frame.width}×${frame.height}，坐标需为 [x, y]，两个数都是 0..1000 的整数，[0,0] 左上、[1000,1000] 右下边界。`,
        };
    }
    return { ok: true, value: [x, y] };
}
function mapAxis(value, space, deviceSize, frameSize) {
    const mapped = space === "image_px"
        ? Math.floor(((value + 0.5) * deviceSize) / frameSize)
        : Math.round((value / 1000) * deviceSize);
    return Math.min(deviceSize - 1, Math.max(0, mapped));
}
/** 模型坐标 → 设备像素。输入应已通过 validatePoint。 */
export function mapPointToDevice(point, space, device, frame) {
    return [
        mapAxis(point[0], space, device.width, frame.width),
        mapAxis(point[1], space, device.height, frame.height),
    ];
}
/**
 * 把设备坐标轴上的区间 [l, r) 换算成模型空间的 bounds 区间。
 * 取动作像素映射的逆像：区间内的模型坐标映射到设备后都落在 [l, r)。
 */
export function boundsToView(l, r, space, deviceSize, frameSize) {
    let start = Math.min(l, r);
    let end = Math.max(l, r);
    start = Math.max(0, Math.min(deviceSize, start));
    end = Math.max(0, Math.min(deviceSize, end));
    if (space === "image_px") {
        const p = (i) => Math.floor(((i + 0.5) * deviceSize) / frameSize);
        const firstAtLeast = (target) => {
            let low = 0;
            let high = frameSize;
            while (low < high) {
                const mid = (low + high) >> 1;
                if (p(mid) >= target)
                    high = mid;
                else
                    low = mid + 1;
            }
            return low;
        };
        return [firstAtLeast(start), firstAtLeast(end)];
    }
    const p = (n) => Math.min(deviceSize - 1, Math.max(0, Math.round((n / 1000) * deviceSize)));
    const firstAtLeast = (target) => {
        if (p(1000) < target)
            return 1000;
        let low = 0;
        let high = 1000;
        while (low < high) {
            const mid = (low + high) >> 1;
            if (p(mid) >= target)
                high = mid;
            else
                low = mid + 1;
        }
        return low;
    };
    return [firstAtLeast(start), firstAtLeast(end)];
}
/** 把设备像素的矩形 bounds 换算成模型空间 bounds（四条边分别走 boundsToView）。 */
export function deviceBoundsToView(bounds, space, device, frame) {
    const [left, right] = boundsToView(bounds[0], bounds[2], space, device.width, frame.width);
    const [top, bottom] = boundsToView(bounds[1], bounds[3], space, device.height, frame.height);
    return [left, top, right, bottom];
}
