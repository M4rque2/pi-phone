# Changelog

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
