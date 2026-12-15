# Changelog

## [Unreleased]

### Added

- **`/phone-init` 按工作区语言选择引导语言**（`extensions/phone.ts`）：根据工作区里已有的说明文字判断中文还是英文，空目录或判断不了时按系统语言选择；`PI_PHONE_LANG=zh|en` 可以显式覆盖。英文引导用英文向用户提问。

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
