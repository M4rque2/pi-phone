import test from "node:test";
import assert from "node:assert/strict";
import {
  boundsToView,
  deviceBoundsToView,
  mapPointToDevice,
  parseSpaceOverrides,
  resolveSpace,
  validatePoint,
} from "../dist/coordinate.js";
import { DEFAULT_IMAGE_LIMITS, limitsForModel } from "../dist/view.js";

test("resolveSpace: 厂家表与平台前缀", () => {
  const cases = [
    ["claude-haiku-5-5", "image_px", "builtin"],
    ["oceanbase-claude-haiku-5-5", "image_px", "builtin"],
    ["azure-gpt-6-luna", "image_px", "builtin"],
    ["kivy-glm-5_4", "image_px", "builtin"],
    ["kivy-tencent-deepseek-v4_1-flash-1017", "image_px", "builtin"],
    ["kivy-qwen3_8-27b", "norm1000", "builtin"],
    ["kivy-qwen3_8-flash", "norm1000", "builtin"],
    ["kivy-qwen4-max", "norm1000", "builtin"],
    ["baidu-kimi-k3_1-pro", "norm1000", "builtin"],
    ["google-gemini-4-argon", "norm1000", "builtin"],
    ["kivy-gemma-4-31b-it", "norm1000", "builtin"],
  ];
  for (const [id, space, source] of cases) {
    const result = resolveSpace(id);
    assert.equal(result.space, space, id);
    if (source === "builtin") assert.equal(result.source, "builtin", id);
    assert.equal(result.calibrated, true, id);
  }
});

test("resolveSpace: Qwen2.5 与 Qwen3 的版本例外", () => {
  assert.equal(resolveSpace("kivy-qwen2_5-vl").space, "image_px");
  assert.equal(resolveSpace("qwen2.5-vl").space, "image_px");
  assert.equal(resolveSpace("qwen2-vl").space, "image_px");
  assert.equal(resolveSpace("qwen3-vl").space, "norm1000");
  assert.equal(resolveSpace("qwen-vl-max").space, "norm1000");
});

test("resolveSpace: 平台前缀含其他厂家名时取最靠右匹配", () => {
  assert.equal(resolveSpace("openai-qwen4-max").space, "norm1000");
  assert.equal(resolveSpace("google-gpt-6-luna").space, "image_px");
  assert.equal(resolveSpace("anthropic-deepseek-v4").space, "image_px");
  assert.equal(resolveSpace("kivy-google-qwen3_8-flash").space, "norm1000");
});

test("resolveSpace: 未识别模型兜底 norm1000 并标记未标定", () => {
  const result = resolveSpace("kivy-some-new-model");
  assert.equal(result.space, "norm1000");
  assert.equal(result.source, "fallback");
  assert.equal(result.calibrated, false);
  assert.equal(resolveSpace(undefined).space, "norm1000");
});

test("配置覆盖：精确 id > * > 内置表 > 兜底", () => {
  const overrides = { "kivy-qwen3_8-flash": "image_px", "*": "norm1000" };
  const exact = resolveSpace("kivy-qwen3_8-flash", overrides);
  assert.deepEqual([exact.space, exact.source], ["image_px", "config"]);

  const star = resolveSpace("azure-gpt-6-luna", overrides);
  assert.deepEqual([star.space, star.source], ["norm1000", "config"]);
});

test("配置覆盖：非法值直接报错", () => {
  assert.deepEqual(parseSpaceOverrides(undefined), {});
  assert.deepEqual(parseSpaceOverrides({ "m": "image_px" }), { "m": "image_px" });
  assert.throws(() => parseSpaceOverrides([]), /必须是一个对象/);
  assert.throws(() => parseSpaceOverrides({ m: "pixels" }), /image_px.*norm1000/);
  assert.throws(() => parseSpaceOverrides({ "": "image_px" }), /键不能是空字符串/);
});

test("validatePoint: 整数、范围与空间边界", () => {
  const image = { width: 900, height: 2000 };
  assert.deepEqual(validatePoint([0, 0], "image_px", image), { ok: true, value: [0, 0] });
  assert.deepEqual(validatePoint([899, 1999], "image_px", image), { ok: true, value: [899, 1999] });
  assert.equal(validatePoint([900, 0], "image_px", image).ok, false);
  assert.equal(validatePoint([-1, 0], "image_px", image).ok, false);
  assert.equal(validatePoint([0.5, 0.5], "image_px", image).ok, false);
  assert.equal(validatePoint([500.5, 300], "image_px", image).ok, false);

  const norm = { width: 1080, height: 2400 };
  assert.deepEqual(validatePoint([0, 0], "norm1000", norm), { ok: true, value: [0, 0] });
  assert.deepEqual(validatePoint([1000, 1000], "norm1000", norm), { ok: true, value: [1000, 1000] });
  assert.equal(validatePoint([1001, 0], "norm1000", norm).ok, false);
  assert.equal(validatePoint([0.5, 0.5], "norm1000", norm).ok, false);
  assert.match(validatePoint([1001, 0], "norm1000", norm).reason, /1080×2400/);
  assert.doesNotMatch(validatePoint([1001, 0], "norm1000", norm).reason, /像素范围/);
});

test("mapPointToDevice: image_px 用像素中心，norm1000 直接到设备", () => {
  const device = { width: 1080, height: 2400 };
  assert.deepEqual(mapPointToDevice([0, 0], "image_px", device, { width: 900, height: 2000 }), [0, 0]);
  assert.deepEqual(mapPointToDevice([899, 1999], "image_px", device, { width: 900, height: 2000 }), [1079, 2399]);
  // floor((450 + 0.5) * 1080 / 900) = 540, floor((999 + 0.5) * 2400 / 2000) = 1199
  assert.deepEqual(mapPointToDevice([450, 999], "image_px", device, { width: 900, height: 2000 }), [540, 1199]);

  assert.deepEqual(mapPointToDevice([0, 0], "norm1000", device, { width: 900, height: 2000 }), [0, 0]);
  assert.deepEqual(mapPointToDevice([500, 500], "norm1000", device, { width: 900, height: 2000 }), [540, 1200]);
  assert.deepEqual(mapPointToDevice([1000, 1000], "norm1000", device, { width: 900, height: 2000 }), [1079, 2399]);
});

test("boundsToView: 动作映射的逆像", () => {
  const device = { width: 1080, height: 2400 };
  const frame = { width: 900, height: 2000 };
  assert.deepEqual(boundsToView(0, 1080, "image_px", 1080, 900), [0, 900]);
  assert.deepEqual(boundsToView(540, 600, "image_px", 1080, 900), [450, 500]);
  assert.deepEqual(boundsToView(100, 101, "image_px", 1080, 900), [83, 84]);

  assert.deepEqual(boundsToView(0, 1080, "norm1000", 1080, 900), [0, 1000]);
  assert.deepEqual(boundsToView(540, 600, "norm1000", 1080, 900), [500, 556]);

  // 任何落在返回区间内的像素映射回设备都应落在原区间内。
  for (const [l, r] of [[0, 1], [1, 2], [100, 101], [540, 600], [1079, 1080]]) {
    for (const space of ["image_px", "norm1000"]) {
      const [from, to] = boundsToView(l, r, space, device.width, frame.width);
      for (let x = from; x < to; x++) {
        const mapped = mapPointToDevice([x, 0], space, { width: device.width, height: 1 }, { width: frame.width, height: 1 })[0];
        assert.ok(mapped >= l && mapped < r, `${space} [${l},${r}) -> [${from},${to}) 含 ${x} -> ${mapped}`);
      }
    }
  }
});

test("deviceBoundsToView: 矩形四条边分别换算", () => {
  const device = { width: 1080, height: 2400 };
  const frame = { width: 900, height: 2000 };
  assert.deepEqual(deviceBoundsToView([540, 600, 600, 1200], "norm1000", device, frame), [500, 250, 556, 500]);
});

test("limitsForModel: 模型限制优先，缺失时用 pi 默认值", () => {
  assert.deepEqual(limitsForModel(undefined), DEFAULT_IMAGE_LIMITS);
  assert.deepEqual(limitsForModel({ inputLimits: { images: { resize: { maxWidth: 1568 } } } }), {
    maxWidth: 1568,
    maxHeight: 2000,
    maxBytes: 4_718_592,
    jpegQuality: 80,
  });
});
