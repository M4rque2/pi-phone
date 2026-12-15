# 坐标单位改造开发计划

2026-12-14 · 给实现 agent 读的执行文档。结论依据见 [coordinate-scaling-research.md](coordinate-scaling-research.md)、实测明细见 [coordinate-probe-results.md](coordinate-probe-results.md)。测量脚本 `probe/coord-probe.mjs` 是本地内部工具，不进仓库（`.gitignore` 忽略 `/probe/`）。

两阶段推进。**阶段 1 不动任何模型的默认单位**，只补齐“模型不必猜分辨率”和“明确要求 0..1000”。阶段 2 引入按模型划分的像素／千分两种坐标空间：MCP 只做设备层（设备像素），pi extension 做模型视图层。

---

## 0. 改之前先核对的现状

这五条是动手前必须确认的事实，任何一条变了都要重新评估计划。

1. **缩放是在 `src/session.ts` 里定的。** `observe()` 首次取图时计算并缓存 `d = ceil(max(W,H) / 2000)`，重置后重算。[src/png.ts](../src/png.ts) 对 `d×d` 块求平均，宽高向下取整，非整除时丢掉右侧和底部不足一块的余量。结果是 1080×1920 直传、1080×2400 变 540×1200、1440×3200 变 720×1600。长边从 2000 跳到 2001 会触发分辨率突降，这是独立问题，本计划不处理。
2. **尺寸信息已经在 observation 里了。** 首帧、主动观察、成功动作后的新图都通过 observation 元数据提供 S 的宽高，`src/mcp.ts` 把文本与 PNG 一起返回。阶段 1 不需要新接口，只要把已有的字段用起来。
3. **Pi 侧还有一次缩放，已经确认。** pi 在扩展的 `tool_result` 钩子之后，按当前模型的 `inputLimits.images.resize` 调用 `normalizeToolResultImages`，对超大图片再缩一次并追加尺寸提示。阶段 2 由 extension 按同一组模型限制自己完成缩放，保证 pi 不会再动；同时在 `before_provider_request` 解码最终请求里的图片头，逐帧核对 frame 尺寸与实际发出的图片。
4. **四处代码都绑死了千分。** `extensions/phone.ts` 的指令、`src/mcp.ts` 的工具描述、`src/session.ts` 的校验与错误恢复、`src/tree.ts` 的 UI bounds。当前每轴按 `min(D-1, round(n/1000 × floor(D/d)) × d)` 计算；树按设备宽高直接归一化，两路存在少量取整差。**只改其中一处会造成协议冲突**，这也是阶段 1 必须把提示、校验、树三处一起改的原因。
5. **历史笔记**：`D:\crawler-agent\research_notes` 下的 `coordinate_scaling_history_resolved_note.md` 解释旧默认值的来源，`vllm_gui_owl_coordinate_drift_unresolved.md` 记载 GUI-Owl 在不同图像预算下漂移（含 `[1042,668]` 越界样例，根因未证实），`vllm_qwen_guiowl_image_preprocessing_note.md` 建议 vLLM 用自身 processor。最后这条适用于已知推理栈，替代不了托管 API 的动作协议。

动手顺序上记住一句：**先核对最终图片尺寸，再比较单位，最后才调清晰度。** 不然分不清误点是来自坐标换算、看不清按钮，还是点到了相邻目标。

## 1. 不变量（两阶段都适用）

违反任何一条都算 bug，不是取舍。

1. **每个 observation 只对应一个坐标空间。** 单位是 observation 的属性，不是进程的全局属性。旧 observation 不得用新单位执行。
2. **单位不能编码在 MCP 工具 schema 里。** 工具描述在服务启动时固定，而单位需要按模型、甚至按帧变化。单位只能由 observation 载荷和系统提示携带。这一条决定了后面所有设计。
3. **越界、非整数一律拒绝，不吸附到屏幕边缘，不按数值大小临时换单位。** 报错要写明本帧有效范围。
4. **像素模式下不猜服务端缩放。** 只按本帧观测到的 `width`/`height` 换算，不使用任何“服务端可能缩到 1300²”之类的推断。
5. **坐标空间必须可回放。** `actions.jsonl` 要能还原当时用的是哪种单位。

---

## 阶段 1：明示分辨率 + 明确要求 0..1000

### 目标

不改默认行为（全模型仍用 0..1000，与 0.1.1 等价），只做两件事：

- 让模型在每次运行开始时就知道本帧截图的像素宽高，不必自己猜。
- 把“返回 0..1000 的动作坐标”从隐含约定变成明示要求。

### 为什么必须先做这一步

实测（[coordinate-probe-results.md](coordinate-probe-results.md) 第一、八节）：不提示单位时，同一张图在 1854×1446 下 9/15 按千分才对，在 927×723 下 7/15 按像素才对。模型自己猜是主要误差源。先补齐信息，再谈换单位，才能把两件事的收益分开归因。

### 任务

**P1-1 系统提示带本帧尺寸。** `extensions/phone.ts`

- `DISCIPLINE`（第 45 行起的常量）里第 48 行那句“坐标一律是 0..1000 的归一化坐标”改成函数生成的段落，带 `W×H`。
- 赋值点 `sections.phone_discipline = DISCIPLINE`（第 497 行）目前在 `/initial-observation` 调用（第 509 行）之前，此刻还没有帧。要把这一步移到拿到 `initial.frame`（第 517 行）之后，或在拿到后追加一段。pi 会 await 这个 handler 再拼系统提示，挪到 await 之后没问题。
- 赋值必须放在第 544 行 `if (!frame) return;` 之前，并注意第 506、510 行 `signal.aborted` 的提前返回；否则未绑定或控制程序无回应时这一段会整段丢失。
- `frame.text` 是 observation meta 的 JSON，含 `width`/`height`，不必另开接口。
- 拿不到帧时（未绑定设备）退回不带尺寸的原文案，不要输出 `undefined×undefined`。

**P1-2 observation 里回填坐标空间。** `src/session.ts:369-386`

- `meta` 增加 `coordinate_space: "norm1000"`。本阶段是常量，为阶段 2 留位。
- 保留现有 `width`/`height`（已是缩放后 PNG 的尺寸）。**不要**改字段名，会破坏轨迹回放。
- 可选：追加 `device_width`/`device_height`（`full.width`/`full.height`）便于排障。若加，同步 `docs/data.md`。

**P1-3 服务端说明改写。** `src/mcp.ts:30`

现在是“坐标一律是 0..1000 的归一化坐标，(0,0) 是屏幕左上角。”改成显式三件事：

- 0..1000 是按**当前 observation 的 `width`、`height`** 归一化的，横纵轴分别除以图宽、图高。
- `(0,0)` 左上，`(1000,1000)` 右下边界，`(500,500)` 中心。
- 本帧实际像素宽高见每次 observation 的 `width`/`height`。

**P1-4 参数校验：只收整数，文案带本帧尺寸。** `src/session.ts:467-470`

- 校验加上 `Number.isInteger`：坐标必须是 0..1000 的整数。不再兼容 0..1 小数坐标（早期模型的残留），`[0.5, 0.5]` 直接拒绝。
- 错误信息只报本帧尺寸和 0..1000 约束，**不要**出现“像素范围”之类的说法，免得模型以为可以传像素。例如：
`收到 [1200, 300]。本帧截图 540×1200（设备 1080×2400），坐标需为 0..1000 的整数，[0,0] 左上、[1000,1000] 右下。没有执行任何动作，observation 仍然有效。`
- 截图尺寸取 `observation.meta.width/height`，设备尺寸取 `observation.width/height`。

**P1-5 工具 schema 措辞。** `src/mcp.ts:52`

`point()` 的 `.describe()` 改成“`[x, y]`，0..1000，按当前 observation 的 width/height 归一化”。仍然静态，不带具体尺寸。

**P1-6 界面层级 header 同步。** `src/session.ts:533` 的 `observation ... bounds 是 [左,上][右,下]，坐标 0..1000` 补上“本帧 W×H”。W×H 用截图尺寸 `observation.meta.width/height`；`compressUiTree` 的入参仍用设备尺寸 `observation.width/height`，不改。

**P1-7 文档。** `docs/data.md` 补 `coordinate_space`；`docs/design.md` 里描述坐标约定的段落同步。

### 旋转与尺寸变化的处理

设备旋转会改变 `full.width`/`full.height`，但 `divisor` 只在 `divisor === 0` 时计算一次（`src/session.ts:363`），且系统提示在每次运行开始时生成。因此：

- 系统提示里的尺寸是“本次运行开始时的帧尺寸”，**可能过期**。
- 每次 observation 的 `width`/`height` 才是权威值。
- 必须在这两处文案里写明“以每条 observation 的 width/height 为准”，避免模型把系统提示里的数字当常量。

### 验收

- `npm run typecheck` 与 `npm run smoke` 通过。
- 注意 `scripts/mcp-smoke.mjs` 只打印 instructions、不断言文案，smoke 通过不代表文案正确。下面几条要人工核对或真机验证。
- 真机跑一次：首帧与后续 `gui_observe` 的 meta 都带正确 `width`/`height` 和 `coordinate_space`。
- 故意传 `[1200, 300]`：报错含本帧尺寸，未执行任何动作，observation 仍有效。
- 故意传 `[0.5, 0.5]`、`[500.5, 300]`：因非整数被拒，未执行任何动作，observation 仍有效。
- 未绑定设备时启动一次：系统提示里仍有坐标纪律段落，且不含 `undefined`。
- 行为等价性：对同一任务，阶段 1 前后的落点差异只应来自提示文案，不应来自换算。

### 非目标

阶段 1 **不**引入像素模式，**不**改 `px()`（`src/session.ts:473`）的换算公式，**不**动 `gui_tree` 的归一化（`src/tree.ts:37-42`）。

阶段 1 也**不**为 `actions.jsonl` 单独记录“动作所依据那一帧”的空间与尺寸：回执合并的是动作后新帧的 meta，假定运行中分辨率不变，保持代码简单。运行中改分辨率导致的问题由模型自行处理。

已知风险留到阶段 2：千分模式下在提示里写出像素宽高，可能诱导部分模型（尤其小帧上的 DeepSeek）输出像素。

---

## 阶段 2：按模型划分坐标空间（模型视图层）

MCP 只做设备层：坐标一律是设备像素，返回原始分辨率截图，不认识模型、坐标空间和缩放。pi extension 做模型视图层：按模型选空间、按模型限制缩放截图、生成提示和 observation 元数据、把模型坐标换算成设备像素、转换界面层级、记录原始点和换算点。

这样 MCP 的工具描述只用“坐标空间见当前 observation 的 `coordinate_space`”这类中性说法，不需要把模型 id 传进 MCP；模型切换也只影响 extension。

### 2.1 分层与接口契约

**设备层（`src/session.ts`、`src/mcp.ts`、`src/tree.ts`）**

- `gui_action` 只接受设备像素，按设备宽高校验整数和范围（`0 ≤ x < deviceWidth`、`0 ≤ y < deviceHeight`）。
- `gui_observe` / `gui_action` 返回原始分辨率的 PNG，以及 `observation_id`、`device_width` / `device_height`、`activity`、`task_depth`、`screen_change`。缩放由 extension 做，MCP 不再缩放给模型看的图，也不缓存缩放系数（删除 `Session.divisor`）。
- MCP 自己的 observation 元数据写 `coordinate_space: "device_px"`；这是 MCP 知道的唯一空间。
- `gui_tree` 输出设备像素 bounds，文件头写明 `device_px` 和边界含义。
- MCP 工具描述（`src/mcp.ts` 的 instructions、`point()`、`gui_tree` 的描述）不再出现 0..1000，也不写死任何模型单位，统一写“坐标空间见当前 observation 的 `coordinate_space`”。独立使用 MCP 时 observation 是 `device_px`；pi 里模型看到的是 extension 改写后的 observation。

**模型视图层（`extensions/phone.ts` + 新增 `src/coordinate.ts`、`src/view.ts`）**

- `src/coordinate.ts` 不依赖 pi/adb，可单测，编译到 `dist/` 供 extension 导入：
  - `Space = "image_px" | "norm1000"`；
  - 模型家族表与 `resolveSpace(modelId, config)`；
  - 模型坐标→设备像素、设备区间→模型空间 bounds 的正反映射。
- 模型可见的每个 observation 对应一个视图：

```ts
interface ObservationView {
  id: string;
  model: string;        // 解析空间时使用的模型 id
  space: "image_px" | "norm1000";
  device: { width: number; height: number };  // 设备像素尺寸
  frame: { width: number; height: number };   // 模型实际看到的那张图
}
```

  模型看到的 `width` / `height` 是 `frame` 尺寸；`device` 写进 `device_width` / `device_height`。不要复用内部 `device` 字段的名字做 frame 尺寸。
- extension 维护 `observation_id -> ObservationView`。初始帧、`gui_observe`、`gui_action` 的新帧都要登记；模型切换或强制刷新时清掉旧视图。
- 用 pi 的 `tool_call` 钩子拦截 `mcp__phone__gui_action`：按 `observation_id` 取视图，用该视图的空间、frame 和设备尺寸校验并换算 `coordinate`、`start`、`end`，原地写回设备像素。查不到视图、非整数、越界时用 `block` 拦住，绝不把未换算的参数放行给 MCP。
- 用 `tool_result` 钩子拦截 `gui_observe` / `gui_action` 的结果：缩放图片、登记新视图，把文本元数据改写成模型视图（`width` / `height` 为 frame、`device_width` / `device_height`、`coordinate_space`、`model`），并把回执里的 `action` 坐标还原成模型原始值（或同时给 raw/mapped）。
- `before_agent_start` 从 `ctx.model` 解析空间、生成提示；`/initial-observation` 拿到的首帧走同一套视图处理。`model_select` 发现模型或空间变化时清视图缓存，并强制 `/initial-observation` 重新截图（绕过现有 5 秒复用），旧 observation 由服务端作废。
- 所有模型、空间、提示相关的逻辑都在 extension；MCP 不接收模型 id。

### 2.2 截图缩放、视图与映射

- 缩放上限直接取当前模型的 `ctx.model.inputLimits.images.resize`（`maxWidth`、`maxHeight`、`maxBytes`、`jpegQuality`）；没有这组字段时用 pi 的默认值：2000×2000、4,718,592 字节（4.5 MiB，base64 载荷字节数）、jpegQuality 80。没有额外的“长边 2000 / 面积 1–2 M”偏好，也不放大。
- 等比缩小到满足宽度、高度上限；`maxBytes` 仍然超出时由缩放器继续缩小或降质量，最终以实际返回的宽高作为 `frame.width` / `frame.height`。默认上限下 1080×2400 变 900×2000，1080×1920 保持 1080×1920。
- 用完整画面重采样，包含小数边缘，不再按整数 `d×d` 块平均后丢掉右侧和底部余量。每次 observation 按当前设备尺寸和当前模型限制重新计算 frame，不缓存。
- 用 pi 的 `resizeImage`（worker 线程，和 pi 自己的图片规范化使用同一套缩放器）或 extension 内等效的 worker 缩放；输出的图必须已经满足当前模型限制，否则 pi 会在 `tool_result` 之后按同一组限制再缩一次并追加尺寸提示，模型看到的尺寸就和 `frame` 不一致了。`before_provider_request` 要核对最终请求里这一帧的图片宽高等于记录的 frame；不等时记录明确错误，不能按 `image_px` 默默继续。
- 映射（`D` 为设备尺寸，`I` 为 frame 尺寸，`i` 为 frame 像素索引，`n` 为 norm1000 值）：

```text
image_px: dx = clamp(floor((i + 0.5) * D / I), 0, D - 1)
norm1000: dx = clamp(round(n / 1000 * D), 0, D - 1)
```

  两轴各自计算。`image_px` 用像素中心；`norm1000` 直接映射到设备尺寸，不经过缩放后的像素，因此与截图缩放无关。`norm1000` 的落点相对 0.1.2 允许有 1 个设备像素级别的差异（已确认接受），在 CHANGELOG 和 `docs/data.md` 写明。
- 两条路径都不得重复乘缩放系数；不再有整数除数 `d` 参与坐标换算。将来若引入裁剪或填充，再在视图里加仿射变换，所有映射仍只从视图推导。

### 2.3 坐标空间解析与校验

**模型家族判定规则**（按分隔符切 token，匹配模型家族名；公司名或平台前缀不参与判定）：

| 模型家族 | 默认空间 |
|---|---|
| Claude、GPT / o 系列、GLM、DeepSeek | `image_px` |
| Qwen、Kimi、Gemini / Gemma / PaLM | `norm1000` |
| 未识别 | `norm1000`（兜底），并标注“未标定” |

解析细节：

- 按 `/`、`-`、`_`、`.`、空格等分隔符切 token，识别模型家族名后取**最靠右**的一个；模型名里的版本号如 `qwen3_8`、`v4_1` 仍能识别。
- 家族名要覆盖实际 id：Claude→Anthropic，GPT / chatgpt / o 系列→OpenAI，GLM→智谱，DeepSeek，Qwen，Kimi，Gemini / Gemma / PaLM→Google。
- **OpenAI 和 Anthropic 全系用 `image_px`，Kimi 和 Google 全系用 `norm1000`。**
- **Qwen 按版本拆。** Qwen2 和 Qwen2.5 是处理后图片像素（`image_px`），Qwen3 起才是 0..999（`norm1000`）。
- **DeepSeek 配 `image_px`。** 它在部分大帧上会自发输出千分，这是已知风险；本阶段不做帧级检测、告警或自动改判，由模型按提示遵守单位，误点/点击失效问题另开 plan。
- 已知不遵从像素提示的模型（Gemma 4 31B IT、Qwen3.8-Flash、Kimi K3.1 Pro、Gemini 4 Argon / Carbon）仍落在上面的家族 `norm1000` 分支，不另做逐轴混合检测。

校验在 extension 换算前做：

- 两种空间都要求整数，`[0.5, 0.5]` 这类 0–1 小数也被拒绝。
- `image_px` 要求 `0 ≤ x < frame.width`、`0 ≤ y < frame.height`；`norm1000` 要求 `0 ≤ x ≤ 1000`、`0 ≤ y ≤ 1000`。
- 错误文案带上本帧 frame 宽高（以及设备宽高）、当前空间的有效范围，并写明“没有执行任何动作，observation 仍然有效”。
- `swipe` 的 `start`、`end` 各自按同一空间校验和换算；长按、双击同理。
- **不实现**双轴混合检测和 DeepSeek 帧级疑似检测（已决定不做）；模型要自己解决单位遵守问题，框架不兜底。
- MCP 设备层仍对设备像素做整数和 `0 ≤ x < deviceWidth` 校验，作为换算错误的最后一道保护。

### 2.4 系统提示

- 系统提示按当前模型解析出的空间生成两套文案（草稿见研究文档 §12）：`image_px` 只写像素约束 `0 ≤ x < width`、`0 ≤ y < height`；`norm1000` 只写 0..1000；**不要让模型自己选或复述单位**。
- 有首帧时写明本次运行开始时的 frame 宽高，并注明以每条 observation 的 `width` / `height` 为准；没有首帧（未绑定、首帧失败）时仍按模型空间生成提示，只是不带尺寸，不能退回错误的旧单位。
- 千分文案里是否写像素宽高：阶段 1 已上线“千分提示 + 写明像素宽高”，但 `coord-probe` 的 `n1000` 条件没有写尺寸，这个组合还没测过。阶段 2 开工后先用 probe 测“千分提示 + 像素宽高”和像素提示，若命中率下降，`norm1000` 文案改为不写像素尺寸或紧跟“不要输出像素值”。
- 模型切换后，下一次运行的系统提示换成新空间；旧 observation 留在历史里作证据，不能再执行。空间解析在每次运行开始时做，配置改动下一轮生效。

### 2.5 `gui_tree`

- MCP 输出设备像素 bounds，extension 在 `gui_tree` 的结果返回前按当前 observation 视图改写成模型空间，模型读到的文件里 `bounds` 与动作坐标同空间。MCP 的 `gui_tree` 工具描述和文件头不再出现 0..1000（standalone 下写 `device_px`）。
- 正反映射共用 `src/coordinate.ts` 的同一套定义。bounds 取动作像素映射的逆像：`image_px` 中 frame 像素 `i` 对应设备点 `p(i) = floor((i + 0.5) * D / I)`，设备区间 `[l, r)` 的 bounds 是满足 `l ≤ p(i) < r` 的帧像素区间；`norm1000` 对 `p(n) = clamp(round(n / 1000 * D), 0, D - 1)` 同样取逆像。量化后不含可点击像素的节点可能是空区间，要写进测试。
- 文件头写明 observation id、frame 宽高、空间和边界语义：`image_px` 左闭右开，右/下边缘可以等于 frame 宽高，但点击点必须 `< width` / `< height`；`norm1000` 是 0..1000 的边界。
- 滑动两端、长按、双击、错误提示文案和历史动作记录都用同一套映射，只改点击会让树和动作互相矛盾。

### 2.6 记录与回放

- 模型可见的 observation meta 增加 `model`、`device_width` / `device_height`、`coordinate_space`、`coordinate_space_source`（`builtin` / `config` / `fallback`）；现有 `width` / `height` 保持为模型看到的 frame 尺寸，字段名不改。
- pi 模式下 `actions.jsonl` 的 `gui_action` 行由 extension 写完整记录（MCP 在 extension 模式下不再重复写这一行；独立使用 MCP 时仍写 `device_px` 行）。保留现有回执字段，新增：

```json
{
  "source": {
    "observation_id": "obs-1",
    "width": 900, "height": 2000,
    "device_width": 1080, "device_height": 2400,
    "coordinate_space": "image_px",
    "model": "…"
  },
  "mapped": {
    "coordinate": [450, 1000],
    "start": [/* 仅 swipe */],
    "end": [/* 仅 swipe */]
  }
}
```

  `action` 里保留模型原始坐标（click 的 `coordinate`、swipe 的 `start` / `end`），`mapped` 是设备像素。真正发给 MCP 的动作即使执行失败也要记录 `source` / `mapped`；被 extension 校验拦截、没有执行的请求不写动作行（保持现有行为）。
- 轨迹回放按记录里的 `source.coordinate_space` / `source.model` 解释 `action` 原始点，不按当前配置。阶段 1 的旧记录没有 `source`、设备尺寸和 `mapped`，只能按其中的 `coordinate_space: "norm1000"` 解释原始点，无法仅从记录还原精确设备落点（已知限制，不回头补字段）。
- 同步 `docs/data.md` 的 observation / actions 格式和 `docs/design.md` 的坐标说明。

### 2.7 配置

- 内置模型家族表放 `src/coordinate.ts`。`phone.config.json` 新增可选的顶层对象 `coordinate_space`，按模型覆盖：

```json
{ "coordinate_space": { "qwen3_8-flash": "norm1000", "*": "norm1000" } }
```

  键按 `ctx.model.id` 精确匹配，`*` 作为未精确匹配模型的兜底；优先级：精确覆盖 > `*` 覆盖 > 内置模型家族表 > `norm1000` 兜底。非法值直接报错，不静默回退。
- 只在 extension 读取和解析，MCP 不知道配置。解析结果、模型 id 和来源写进每条 observation meta 和 actions 记录，便于排障。

### 2.8 测试、文档与验收

- 增加 `node:test`（或等价）和 `npm test`。`scripts/mcp-smoke.mjs` 只打印不断言，且现在按设备像素调用，不能代替单元测试。
- 单元测试覆盖：
  - 模型家族 token 匹配：OpenAI/Anthropic 全系像素、Kimi/Google 全系千分、Qwen2.5 的版本例外、公司名本身不判定、未识别兜底；
  - 配置覆盖优先级与非法值；
  - 缩放：模型限制缺失时走默认值、只缩小不放大、frame 取实际返回尺寸、`maxBytes` 导致进一步缩小后的 frame 仍正确；
  - 两条映射的边界值（`image_px` 的 `0` / `I-1`，`norm1000` 的 `0` / `1000`）、非整数拒绝、swipe 两端；
  - `gui_tree` 正反映射一致（含边界的空区间）；
  - actions 记录结构与阶段 1 旧记录的按 `norm1000` 解释。
- 文档：`docs/data.md`、`docs/design.md`、`README.md` / `README.zh-CN.md`、`docs/setup.md` 的配置表、`CHANGELOG.md`；MCP 独立使用契约改为 `device_px`，说明阶段 2 的落点差异。
- 真机验收：
  - 首帧与后续 `gui_observe` 的 meta 都带正确的 frame `width` / `height`、`device_width` / `device_height`、`coordinate_space`、`model`；
  - 缩放符合当前模型限制：默认上限下 1080×2400 的 frame 为 900×2000，1080×1920 保持原尺寸；最终 provider 请求里的图片尺寸与 frame 一致；
  - 像素模式下点击、长按、双击、滑动落点正确；`norm1000` 与 0.1.2 的落点差在 1 个设备像素级别；
  - 故意传 `[1200, 300]`（或对应空间越界值）、`[0.5, 0.5]`、`[500.5, 300]`：被拒绝，未执行动作，observation 仍有效，错误文案带当前空间的有效范围；
  - 未绑定设备时启动：系统提示仍按模型空间生成，且不含 `undefined`；
  - 模型切换：强制新的 observation，旧 observation 不可执行，提示和校验都换到新空间；
  - `gui_tree` 的 bounds 与动作坐标一致（含边界和缩放）；
  - `actions.jsonl` 的 click、swipe、失败动作都记录 `source` / `mapped` / `model`；阶段 1 旧记录仍按 `norm1000` 解释。
- 12 个已测模型各自配到正确空间后，用 `probe/coord-probe.mjs` 同样的问题集复测一次，**提示模式下命中率不低于实测值**；其中“千分提示 + 写明像素宽高”的组合要先补测。

### 2.9 真正启用默认值前的判据

`coord-probe` 只能回答“模型倾向用哪种单位”。要证明换单位确实更好，还需要一次配对实验：

- 取至少 100 个有人工标注点击框的真实任务目标，覆盖评论、点赞、分享、底栏、返回、小字和相邻按钮。固定模型快照、模板、图片字节、历史和图像解码设置，每个目标独立请求，只记录拟执行点。
- 主指标是**首个动作映射到设备后是否落入正确的点击框**。无效、越界、拒答都计失败；另单列误中邻近控件率、P95 中心偏差、重试次数、延迟和图片 token。
- 按截图分组做配对 bootstrap，只有像素方案首击命中率提升的 95% 区间下界大于零、且相邻误点率没有上升，才为对应模型切换配置；差异不明就扩样或保留旧默认。
- 本阶段先完成上述能力和配置覆盖；2.3 的模型家族表是目标默认值，是否随版本自动启用 `image_px` 以本节结果为准，未通过时用 `coordinate_space` 覆盖验证。
- 上线前用少量无副作用的真机任务确认回执、滑动和 `gui_tree` 一致。模型别名更新、网关变更或图像预算改变后重测。

---

## 交付顺序

1. 阶段 1 全部任务 + 验收 → 合入，版本 bump 到 0.1.2。
2. 阶段 2 按 2.1 → 2.2/2.3 → 2.4/2.5 → 2.6/2.7 → 2.8 的顺序，每步可独立合并；默认值的启用按 2.9。
3. 每次模型别名更新、网关变更或图像预算调整后重跑 `coord-probe`，把结果写回模型家族表。
