# Changelog

## [Unreleased]

### Added

- **已采清单支持多字段组合**（`extensions/phone.ts`、`docs/design.md`）：`visited.field` 可以用逗号声明同一种记录类型的多个顶层字段，例如 `job.title, job.company, job.salary`；清单每项按声明顺序用 `|` 拼接。用于没有稳定 id 的页面按组合值去重，任一字段缺失的记录不进清单。

### Changed

- **pi 适配基线**：适配和安装基线从 pi 1.7.0 升到 1.10.0；最低支持 1.7.0，已验证 1.7.0、1.8.0、1.10.0。`package.json` 的 `peerDependencies` 仍为 `*`，开发依赖固定为 `1.10.0`；`scripts/bootstrap.ps1` 按 1.10.0 安装，`scripts/doctor.mjs` 把已验证版本报告为正常、其他版本提示安装基线。

## [0.2.0] - 2026-12-15

### Added

- **`/phone-init` 按工作区语言选择引导语言**（`extensions/phone.ts`）：根据工作区里已有的说明文字判断中文还是英文，空目录或判断不了时按系统语言选择；`PI_PHONE_LANG=zh|en` 可以显式覆盖。英文引导用英文向用户提问。
- **按模型家族划分坐标空间**（`src/coordinate.ts`、`extensions/phone.ts`）：Claude、GPT / o 系列、GLM、DeepSeek 用 `image_px`（当前截图的整数像素）；Qwen、Kimi、Gemini / Gemma 和未识别模型用 `norm1000`（0..1000）。Qwen2 / Qwen2.5 用 `image_px`，Qwen3 起用 `norm1000`。OpenAI 和 Anthropic 全系用像素，Kimi 和 Google 全系用千分；模型 id 按 token 匹配模型家族名，公司名或平台前缀不参与判定。
- **模型视图层**（`extensions/phone.ts`）：MCP 只做设备层（设备像素、原始分辨率截图）；extension 用 pi 的 `tool_call` / `tool_result` 钩子维护 `observation_id -> view`，按当前模型的 `inputLimits.images.resize` 缩放截图（缺失时用 pi 默认的 2000×2000、4.5 MiB base64、jpegQuality 80，只缩不放，frame 宽高以缩放器实际返回值为准），在动作到达 MCP 前换算并校验坐标，并改写 observation 元数据（`width/height` 为 frame、`device_width/device_height`、`coordinate_space`、`coordinate_space_source`、`model`）。未知 observation、非整数和越界坐标会被拦截，不会透传给 MCP。
- **模型切换与无首帧场景**：`model_select` 和模型/空间变化会清空视图缓存并强制重新截图（绕过现有 5 秒复用）；没有首帧时系统提示仍按当前模型的空间生成。
- **`gui_tree` 坐标空间**：MCP 输出设备像素 bounds，extension 在模型读取前换算成当前 observation 的空间；`image_px` 明确左闭右开、右下边缘可等于宽高但点击点必须小于宽高。
- **`actions.jsonl` 完整记录**（`docs/data.md`）：`gui_action` 行新增 `source`（动作依据的 observation、frame/设备尺寸、空间、模型）和 `mapped`（换算后的设备像素）；`action` 保留模型原始参数。pi 模式下这一行由 extension 写，独立使用 MCP 时仍写设备像素版本。
- **配置覆盖**：`phone.config.json` 支持 `coordinate_space`，键是模型 id（或 `*`），值 `image_px` / `norm1000`；优先级为精确匹配 > `*` > 内置模型家族表 > `norm1000`。非法值报错。
- **测试**：新增 `npm test`（`node:test`），覆盖模型家族匹配、Qwen 版本例外、配置覆盖、坐标校验、两条映射、`gui_tree` 反向 bounds 和模型限制缺省值。

### Changed

- **MCP 工具契约**：`mcp__phone__gui_action` 只接受设备像素；`gui_observe` / `gui_action` 返回原始分辨率 PNG 和设备尺寸；`gui_tree` 输出设备像素。工具描述和 server instructions 只说“坐标空间见当前 observation 的 `coordinate_space`”；instructions 并注明 `width`/`height` 是该 observation 附带截图的像素尺寸。不再写死 0..1000。
- **`norm1000` 落点**：直接映射到设备尺寸（`round(x / 1000 * D)`），不再经过截图缩放像素；与 0.1.2 的落点允许有 1 个设备像素级别的差异。
- **`screen_change`**：MCP 用内部缩略图计算，仍只是近似值；不再依赖给模型看的截图缩放。
- 模型的图片如果被宿主再次缩放，尺寸会与 observation 声明的 frame 不一致；extension 通过 `message_end` 和 `before_provider_request` 检查并阻止按错误尺寸的坐标空间继续动作。

### Notes

- 独立使用 MCP（没有 pi extension）时，observation 的 `coordinate_space` 是 `device_px`，调用方需要自己按设备像素传坐标。
- 阶段 1 的旧 `actions.jsonl` 记录仍按 `coordinate_space: "norm1000"` 解释 `action` 中的原始点；它们没有 `source`、`device_width` / `device_height` 和 `mapped`，无法仅从记录还原精确设备落点。
- 模型家族表默认值已生效。如果某个模型还没有完成配对实验，可以在 `phone.config.json` 里用 `{"coordinate_space": {"<模型 id>": "norm1000"}}` 或 `{"*": "norm1000"}` 暂时保持旧空间。

## [0.1.2] - 2026-12-14

坐标单位的第一阶段改动。所有模型仍然收 0..1000 的动作坐标，换算式没动，旧会话与轨迹照常读。唯一不兼容处：坐标必须是整数，不再接受 0..1 的小数坐标。

### Added

- **每次运行开始时告知模型本帧截图的分辨率**（`extensions/phone.ts`）：系统提示里现在写明当前截图的像素宽高，以及“0..1000 按本帧宽高等比归一化、`(0,0)` 左上、`(1000,1000)` 右下边界、`(500,500)` 中心”。目的是消掉模型自己猜尺寸这一步——实测这是当前主要误差来源。
- **`coordinate_space` 字段**（`src/session.ts`, `docs/data.md`）：每条 observation 的元数据新增坐标空间标记，本版恒为 `norm1000`，供后续版本扩展。

### Changed

- **坐标要求从隐含约定改为明示**（`src/mcp.ts`, `extensions/phone.ts`）：服务端说明与工具参数描述不再只说“0..1000 的归一化坐标”，而是说明它相对**当前 observation 的 `width`/`height`** 归一化。设备旋转时每次 observation 的宽高才是权威值，系统提示里的数字可能过期。
- **坐标必须是 0..1000 的整数**（`src/session.ts`）：非整数（包括早期模型输出的 0..1 小数坐标）直接拒绝，不执行任何动作，observation 仍然有效。
- **参数校验的报错更具体**（`src/session.ts`）：报错写明收到的值、本帧截图尺寸和对应设备尺寸，以及“0..1000 的整数”约束，不提像素范围以免误导模型传像素。
- **界面层级 header 带本帧截图尺寸**（`src/session.ts`）。

### Why

改之前用固定截图、5 个目标、封闭提示做了一轮实测（明细见 `docs/coordinate-probe-results.md`，结论汇总见 `docs/coordinate-scaling-research.md`；测量脚本是内部工具，未随仓库发布）：

- 同一张图，1854×1446 时按千分解释才对（9/15），缩到 927×723 后按像素解释才对（7/15）。**模型不自报单位时会漂移**，而且在一个尺寸档里还会对同一帧的不同目标混用两种约定。
- 显式提示单位后，多数模型完全遵从（像素提示 12/15、千分提示 13/15），重复间方差同时下降一个量级，代价只有 51 个 prompt token。

先把“尺寸可见 + 单位明说”做掉，再谈换单位，才能分清收益来自哪一步。

### Tested models

以下模型在 2026-12-14 用同一张截图、同一批目标实测过坐标行为（`temperature=0`，每格 5 目标 × 2 次，命中判定为返回值落在目标框内）：

| 模型 | 不提示时的默认约定 | 明示后是否遵从 |
|---|---|---|
| DeepSeek-V4.1-Flash (1017) | 随帧面积变化（小图像素、大图千分） | 两种都遵从；小图上千分提示会失效 |
| GLM-5.4 | 像素 | 两种都遵从 |
| GPT-6 Luna | 像素 | 两种都遵从 |
| Claude Haiku 5.5 | 像素 | 两种都遵从 |
| Qwen4-Max | 不稳定 | 两种都遵从 |
| Qwen3.8-27B | 千分 | 像素提示 8/10 |
| Qwen3.8-Flash | 千分 | 像素提示 4/10，建议固定千分 |
| Kimi K3.1 Pro | 千分 | 像素提示 4/10，建议固定千分 |
| Gemma 4 31B IT | 千分 | 无视像素提示，只能配千分 |
| Gemini 4 Argon | 千分 | 像素提示下会逐轴混用（x 像素、y 千分） |
| Gemini 4 Neon | 千分 | 两种都遵从 |
| Gemini 4 Carbon | 千分 | 像素提示下部分逐轴混用 |

本轮只验证了**坐标约定与落点**，没有验证原生 tool call、长任务稳定性和记录模板，那几项仍需用户自行试跑。

### Coming next

第二阶段会让不同模型用不同坐标空间：Anthropic／OpenAI／智谱／DeepSeek 用截图像素，Qwen／Kimi／Google 用 0..1000，未识别模型兜底千分。届时 `coordinate_space` 会真正取值 `image_px`，并在 `actions.jsonl` 里记录原始点、换算点和空间，保证旧轨迹仍能按当时的空间回放。DeepSeek 会额外带一个帧级告警：它在 2 M px 以上的大帧上会自发输出 0..1000，届时命中告警但不会自动改判。计划见 `docs/coordinate-units-plan.md`。

## [0.1.1] - 2026-12-08

### Fixed

- **Extension (`extensions/phone.ts`)**: abort background phone-status polling and control-channel `fetch` requests on `session_shutdown` (and on turn cancellation in `before_agent_start`), awaiting background teardown before `ctx` becomes stale. Fixes unhandled `This extension ctx is stale after session replacement or reload` crashes when sessions exit or reload before phone preparation finishes (such as `pi --print`, `/quit`, `/reload`, `/new`, `/fork`, and `/resume`).

## [0.1.0] - 2026-12-02

First release.

### Added

- **Extension** (`extensions/phone.ts`): detects a pi-phone workspace in the current directory, registers the built-in `phone` MCP server for the session, puts the task prompt and the operating discipline into the system prompt, and delivers a fresh phone screenshot as part of each run. Older screenshots are pruned from context on a sliding window so long runs stay within budget.
- **Phone MCP server** (`src/` → `dist/mcp.js`): a stdio server that also works standalone under any MCP host.
  - Observation and input: `gui_observe`, `gui_action` (`click`, `long_press`, `double_tap`, `swipe`, `type`, `key`, `open`, `wait`), `gui_tree`, `adb_shell`.
  - Structured extraction: `record_append` checks each record against the task's template and appends it to `records.jsonl`.
  - Human handoff: `handoff`.
  - Device pool: `device_list`, `device_bind`, `device_unbind`, `device_current`, with an exclusive lock per device so several phones can run in parallel.
  - Optional traffic capture: `capture_start`, `capture_stop`, `capture_status`, `capture_list`, `capture_get`.
- **Skills**: `task-development` (authoring tasks end to end, including the optional capture workflow) and `record-submission` (rules for submitting screen-extracted records).
- **Scripts**: `bootstrap.ps1` (Windows host prerequisites), `doctor.mjs` (read-only layered environment check), `launch-rpc.mjs` (RPC runner template), `mcp-smoke.mjs` (direct MCP smoke test without pi), and a helper that records a device's root and capture flags in the registry.
- **Commands and flags**: `/phone-init` scaffolds a workspace and starts guided onboarding; `/phone`, `/phone list`, `/phone bind [name]`, `/phone unbind` manage the device pool; `--task` and `--phone` choose the task and device for one run.
- **Docs**: `README.md`, `README.zh-CN.md`, `docs/setup.md`, `docs/data.md`.

### Notes

- Runtime dependencies are only `@modelcontextprotocol/sdk` and `zod`. `@earendil-works/pi-coding-agent` is a peer dependency supplied by pi.
- `frida` is not a dependency. It is loaded from `<pi-phone-home>/node_modules/frida` only when capture starts, so installing `pi-phone` never pulls a native binary.
- Requires Node.js >= 22.19.0.
- The package ships the generic phone-use engine only. Task prompts, record templates, hooks, and API allowlists live in each user's workspace.
