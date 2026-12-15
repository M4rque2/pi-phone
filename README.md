# pi-phone

[English](README.md) | [中文](README.zh-CN.md)

Phone-use for [pi](https://pi.dev) (`@earendil-works/pi-coding-agent`). Control real Android phones over ADB using screenshots, across one or many devices, with optional structured extraction and Frida traffic capture.

The model observes the phone screen through screenshots and acts over ADB (`click`, `long_press`, `double_tap`, `swipe`, `type`, `key`, `open`, `wait`, plus UI hierarchy inspection and `adb_shell`). It works on a single phone or across multiple phones in parallel — each session binds and exclusively locks one device. When a workflow needs persisted outputs, screen extraction (structured records validated against a schema) and optional Frida traffic capture write append-only JSONL streams to local disk.

`pi-phone` is a standard pi package, not a fork and not a separate launcher: once installed, **starting `pi` inside a workspace directory automatically equips it with phone tools**; starting `pi` anywhere else behaves like plain `pi`.

## Components

| Component | Location | Responsibility |
|---|---|---|
| Extension | `extensions/phone.ts` | Detects whether `cwd` is a workspace; registers the `phone` MCP server; injects task prompts, operating discipline, and the initial screenshot; scopes tools per task; prunes old screenshots from context |
| Phone MCP server | `src/` → `dist/mcp.js` | A stdio MCP server (fixed name `phone`): screenshots, input actions, UI hierarchy, record submission, human handoff, device binding/locking, and optional traffic capture. Can also be used standalone by any MCP host |
| Skills | `skills/` | `task-development`: end-to-end guide for authoring tasks in a workspace (including optional capture); `record-submission`: rules for submitting structured screen-extracted records |
| Scripts | `scripts/` | `bootstrap.ps1` (Windows host prerequisites); `doctor.mjs` (layered environment check); `launch-rpc.mjs` (example RPC runner); `mcp-smoke.mjs` (direct MCP smoke test without pi) |

This package contains only the generic phone-use engine and ships no adapters for any specific app. Task prompts, record schemas, optional hooks, API allowlists, and downstream cleaning rules live in each user's workspace.

## Installation

Prerequisites: Node ≥ 22.19, `pi` (`@earendil-works/pi-coding-agent`) ≥ 1.7.0 (verified with 1.7.0, 1.8.0 and 1.10.0; the install baseline is 1.10.0), `adb` (Android platform-tools), an Android phone with USB debugging authorized, and a model configured in `pi` that supports image input and native tool calling (see [Model Compatibility](#model-compatibility)). For detailed host setup, the device preparation checklist, and optional Frida setup, see [docs/setup.md](docs/setup.md).

```bash
# Recommended: install from npm
pi install npm:pi-phone

# Or install from GitHub (optionally pin a tag, e.g. @v0.1.0)
pi install git:github.com/M4rque2/pi-phone

# Or install from a local checkout (for development)
npm install
npm run build
pi install .
```

On a fresh Windows host, an optional helper script in the repo installs Node, `adb`, Git for Windows, and `pi` (skipping anything already installed):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\bootstrap.ps1
```

After installation, run the read-only environment check inside your workspace directory (run `pi list` to see `<package-dir>`):

```bash
node <package-dir>/scripts/doctor.mjs
```

## Model Compatibility

Phone-use runs on screenshot observation, action execution, and tool calls, so the model must satisfy two hard requirements:

- **Image input**: `mcp__phone__gui_observe`, `mcp__phone__gui_action`, and the initial frame all deliver screenshots. A model without vision cannot inspect the current screen and can only guess.
- **Native tool calling**: Actions, record submission, and human handoffs are all tool calls. Models that only emit plain text or prompt-parsed JSON are not compatible.

### Recommended models

| Model | Coordinate space | Status |
|---|---|---|
| Claude Haiku 5.5 | `image_px` | ✅ Verified, recommended |
| GPT-6 Luna | `image_px` | ✅ Verified, recommended |
| Qwen3.8-Flash | `norm1000` | ✅ Verified, recommended |
| DeepSeek-V4.1-Flash | `image_px` | ✅ Verified, recommended |
| GLM-5.4 | `image_px` | Recommended |

Claude Haiku 5.5, GPT-6 Luna, Qwen3.8-Flash and DeepSeek-V4.1-Flash completed a full phone-use loop end to end on 2026-12-15 (search, "Latest" sorting, opening notes, loading comments, stopping at the time boundary, and returning to the home screen). GLM-5.4 is recommended as well; its coordinate behaviour is verified in the table below.

**Model tier:** flash-tier models are what we recommend for phone-use. Models below that tier can still run the task, but are not recommended; models above flash-tier work but are unnecessary for this workload — they cost too much.

### Coordinate behaviour

Every model below was exercised on 2026-12-14 with one fixed screenshot, five targets distributed across the screen, and a prompt that did not mention coordinates. Each cell is what happened at `temperature=0`, hits counted against hand-labelled target boxes. This release assigns the coordinate space by model family: Claude, GPT / o-series, GLM and DeepSeek use screenshot pixels (`image_px`); Qwen, Kimi, Gemini / Gemma / PaLM and unrecognised models use `norm1000`. The table tells you which convention each model prefers on its own — useful when choosing a model or overriding the assignment in `phone.config.json` (`coordinate_space`, per model id or `*`).

| Model | Coordinate convention when not told | Follows an explicit unit? |
|---|---|---|
| DeepSeek-V4.1-Flash (1017) | Drifts with frame size: pixels on small frames, 0..1000 on large ones | Both, but the 0..1000 hint goes inert on small frames |
| GLM-5.4 | Pixels | Both, reliably |
| GPT-6 Luna | Pixels | Both, reliably |
| Claude Haiku 5.5 | Pixels | Both, reliably |
| Qwen4-Max | Unstable | Both, reliably |
| Qwen3.8-27B | 0..1000 | Pixels 8/10 |
| Qwen3.8-Flash | 0..1000 | Pixels 4/10 — pin to 0..1000 |
| Kimi K3.1 Pro | 0..1000 | Pixels 4/10 — pin to 0..1000 |
| Gemma 4 31B IT | 0..1000 | Ignores the pixel hint entirely — 0..1000 only |
| Gemini 4 Argon | 0..1000 | Mixes axes under a pixel hint (x in pixels, y in 0..1000) |
| Gemini 4 Neon | 0..1000 | Both, reliably |
| Gemini 4 Carbon | 0..1000 | Partly mixes axes under a pixel hint |

Only coordinate behaviour was measured here. Native tool calling, long runs and record templates were **not** re-verified for these models — if you pick a model outside the recommended list above, self-test it on a small task first.

- **Recommended defaults: the five models in the table above.** Select one via `/model` in TUI, or pass `--model <provider>/<model>` in unattended runs.
- Other models are not blocked, but you should verify compatibility yourself: check image support via `pi --list-models`, then run a small test task and check whether the model emits one `mcp__phone__gui_action` at a time, verifies outcomes against the returned screenshot, and adheres to the record schema.
- Models are managed entirely by `pi`. `pi-phone` does not register providers, store credentials, set a default model, or switch your model on startup.

## Usage

### Workspace

A workspace is an ordinary directory with a `phone.workspace.json` file at its root. Detection checks only the current working directory — it does not walk up parent directories, and subdirectories do not count.

To initialize a new workspace, start `pi` in an empty directory and run `/phone-init`. It scaffolds the workspace layout and starts a guided onboarding flow using the `task-development` skill: selecting a phone, confirming app state, checking optional capture prerequisites, configuring device policy, and authoring your first task. The onboarding guide is written in the language of the workspace (detected from existing prose files such as README, AGENTS.md, docs and task prompts), falling back to your system locale; set `PI_PHONE_LANG=zh` or `PI_PHONE_LANG=en` to override.

```text
<workspace>/
  phone.workspace.json     # {"app": "<alias>", "capture": true, "device": "phone-1"} — all fields optional
  tasks/<task>/
    task.md                # Task prompt: objective, navigation notes, stop conditions, constraints
    records.template.json  # Optional (screen extraction): record types and exact JSON schemas
    assets/                # Optional reference images referenced by task.md
    runs/<time>-<id>/      # Instance directory created for each run
  apps/<alias>/
    capture.json           # Target app package name and optional API allowlist
    hook.js                # Optional Frida script for traffic capture
    cleaning.md            # Optional downstream parsing/cleaning notes
  dev/<time>-<id>/         # Instance directory for interactive development sessions
  .pi-phone/               # Internal state: session → instance directory mappings
```

### Interactive vs. Unattended Modes

| How you launch `pi` in a workspace | Mode | Tools | Task prompt |
|---|---|---|---|
| `pi` (TUI) | Interactive / development | Full set | None (authoring & exploration) |
| `pi --task tasks/<task>/task.md` (TUI) | Supervised task run | Full set | Loaded |
| `pi -p "…"` / `pi --mode json -p "…"` / `pi --mode rpc` | Unattended run | Restricted to `tools` in `task.md` frontmatter (full set if omitted) | Auto-loaded if only one task exists; otherwise specify with `--task` |

- On startup, a phone is bound and locked automatically according to the workspace policy — one device is held exclusively by at most one session at a time, allowing multiple phones to run independent sessions in parallel. If no device is available, the session still starts and informs the model why.
- The first user prompt is passed as the task parameter, substituting `{{参数}}` in `task.md` (for example `pi -p "keyword: camping; max 20 items"`).
- Failures during device preparation (no device available, capture attach failure, etc.) do not abort `pi`; the exact reason is reported to the model and recorded in `instance.json`.
- `pi-phone` imposes no built-in step or time limit; when to stop is governed by the stop conditions in `task.md`. **The process exit code does not indicate whether the task succeeded** — inspect the instance directory outputs.

CLI flags and slash commands:

| Flag / Command | Purpose |
|---|---|
| `--task <file>` | Task file to run; must reside under `tasks/<task>/` |
| `--phone <name\|auto\|none>` | Device override for this run: a specific label/serial, `auto` (default, follows workspace policy), or `none` |
| `/phone-init` | Initialize the current directory as a workspace and start guided setup |
| `/phone`, `/phone list`, `/phone bind [name]`, `/phone unbind` | Inspect current binding, list registered devices, bind, or unbind |

Practical notes for unattended runs:

```bash
# print / json mode: close stdin, otherwise pi will block waiting for stdin
pi --mode json --task tasks/<task>/task.md -p "<first-input>" < /dev/null > run.jsonl 2> run.err

# Resume a session (e.g. after completing a human handoff): run in the same workspace
# with the full session file path and the same --model
pi --mode json --session "<full-session-file-path>" --model <provider>/<model> -p "Done, continue" < /dev/null
```

In PowerShell, close stdin with `$null | pi …`. RPC mode is the opposite: keep stdin open while running, and close stdin to ask `pi` to exit cleanly. See [scripts/launch-rpc.mjs](scripts/launch-rpc.mjs) for a working template.

### Outputs

Every session writes its outputs into its own instance directory: `capture.jsonl` (optional traffic capture), `records.jsonl` (optional screen extraction), `media/`, screenshots, UI trees, and execution logs. Shipping data to external storage is intentionally out of scope — downstream consumers tail these local JSONL streams. File locations, schemas, and reading rules are documented in [docs/data.md](docs/data.md).

### Traffic Capture (Optional)

Traffic capture is optional; visual phone control and screen extraction work without it. Capture requires a rooted Android device, a matching `frida-server` binary on the device, the same version of the `frida` Node module installed separately on the host (it is not a dependency of `pi-phone`), and a workspace-local `apps/<app>/hook.js`. See [docs/setup.md](docs/setup.md) for host/device setup and [skills/task-development/capture.md](skills/task-development/capture.md) for probing, writing hooks, and selecting endpoints.

## Documentation

| Document | Contents |
|---|---|
| [README.zh-CN.md](README.zh-CN.md) | Chinese version of this README |
| [docs/setup.md](docs/setup.md) | Host setup, phone preparation checklist, `doctor.mjs`, optional Frida environment, `~/.pi-phone` config & device registry (zh-CN) |
| [docs/data.md](docs/data.md) | Instance directory layout, JSONL stream formats, and downstream reading rules (zh-CN) |
| [skills/task-development/SKILL.md](skills/task-development/SKILL.md) | Authoring tasks: task prompts, record templates, and validation runs (zh-CN) |
| [skills/task-development/capture.md](skills/task-development/capture.md) | Optional traffic capture: prerequisites, hook protocol, endpoint discovery, troubleshooting (zh-CN) |

## Development

```bash
npm install
npm run build        # src/ -> dist/; the extension loads dist/mcp.js, so rebuild after editing src/
npm run typecheck    # Type-checks both src/ and extensions/
pi install .         # Local path install does not copy files; run once
```

- The MCP server is tested directly against real `adb` and real Android devices (no mock adb). Invoke it directly without `pi`:

  ```bash
  node scripts/mcp-smoke.mjs <workspace-dir> tools gui_observe device_current
  ```

  Each trailing argument is a step: a tool name or `tool:<JSON args>` (see the header comment in [scripts/mcp-smoke.mjs](scripts/mcp-smoke.mjs)). Device target, task, and capture options are passed through the same environment variables the extension uses (`PI_PHONE_TARGET`, `PI_PHONE_TASK`, `PI_PHONE_CAPTURE`, `PI_PHONE_APP`, `PI_PHONE_INSTANCE_DIR`).
- Runtime dependencies are strictly `@modelcontextprotocol/sdk` and `zod`. `pi` provides its own packages (do not add them to `dependencies`); `frida` is also omitted and loaded dynamically from `<pi-phone-home>/node_modules/frida` only when capture is started.
- **Release tags commit prebuilt `dist/`.** `pi install git:...` runs `npm install --omit=dev` without building or installing devDependencies.
- Everything shown to the model (prompts, tool responses, skills) identifies phones exclusively by their registry label — never by ADB serial or phone number — and always uses full MCP tool names (`mcp__phone__gui_action`).

## License

[MIT](LICENSE)

## Use Notice

`pi-phone` provides a general-purpose Android phone automation engine and does not include adapters, scripts, or integrations for any specific application or service. Users are solely responsible for ensuring that their use complies with the target apps' terms of service, applicable data protection and privacy laws, and third-party content copyrights. The MIT License applies strictly to the `pi-phone` software code itself.
