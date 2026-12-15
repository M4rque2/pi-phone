# pi-phone

[English](README.md) | [中文](README.zh-CN.md)

面向 [pi](https://pi.dev)（`@earendil-works/pi-coding-agent`）的 Android 手机控制包（Phone-use for pi）：通过 ADB 与截图驱动真实的 Android 手机，支持单机或多机并行（每台手机独立会话与互斥锁），并按需提供屏幕结构化提取和可选 Frida 抓包。

模型看截图、发动作（`click`、`long_press`、`double_tap`、`swipe`、`type`、`key`、`open`、`wait`，以及界面层级查看与 `adb_shell`），在真实设备上完成交互式或无人值守任务。需要落盘数据时，屏幕结构化提取（按 JSON 模板校验提交）和可选的 Frida 抓包会把数据追加写入本机实例目录的 JSONL 文件。

它不是 pi 的 fork，也没有自己的启动程序：装上之后，**在工作区目录里启动 `pi` 就自带手机工具**，在别处启动的仍然是普通的 pi。

## 组成

| 部分 | 位置 | 做什么 |
|---|---|---|
| extension | `extensions/phone.ts` | 判断当前目录是不是工作区；注册手机控制程序；把 task prompt、操作纪律和手机首帧交给模型；按任务隐藏工具；裁剪上下文里的旧截图 |
| 手机控制程序 | `src/` → `dist/mcp.js` | 一个 stdio MCP server（名字固定为 `phone`）：截图、动作、界面层级、记录提交、人工接管、手机的绑定和加锁、可选抓包。可以独立于 pi 给别的 MCP host 用 |
| skills | `skills/` | `task-development`：在工作区里开发任务的完整流程（含可选抓包）；`record-submission`：屏幕提取时提交结构化记录的规则 |
| 脚本 | `scripts/` | `bootstrap.ps1` 装 Windows 基础工具；`doctor.mjs` 逐层检查环境；`launch-rpc.mjs` 用 RPC 模式跑一次任务的启动器示例；`mcp-smoke.mjs` 不经过 pi 直接调手机控制程序 |

package 里只有通用的手机控制引擎，不带任何具体 app 的适配。某个 app 的任务、记录模板、可选 hook、接口清单、清洗规则都在各自的工作区里。

## 安装

前提：Node ≥ 22.19、`pi`（`@earendil-works/pi-coding-agent`）≥ 1.7.0（已验证 1.7.0、1.8.0、1.10.0；当前安装基线是 1.10.0）、`adb`（Android platform-tools）、一台已授权 USB 调试的 Android 手机，并在 pi 里配置好支持图片输入和原生 tool call 的模型（见[模型能力兼容性](#模型能力兼容性)）。完整的宿主机准备、手机准备清单和可选抓包环境见 [docs/setup.md](docs/setup.md)。

```bash
# 推荐：从 npm 安装
pi install npm:pi-phone

# 或者从 GitHub 安装（可指定版本标签，如 @v0.1.0）
pi install git:github.com/M4rque2/pi-phone

# 或者从本地仓库安装（开发者）
npm install
npm run build
pi install .
```

全新的 Windows 机器可以使用仓库自带的可选脚本一键补齐 Node、`adb`、Git for Windows 和 `pi`（已有的工具不会改动）：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\bootstrap.ps1
```

装好之后，在工作区目录里检查环境（用 `pi list` 查看 `<package 目录>`）：

```bash
node <package 目录>/scripts/doctor.mjs
```

## 模型能力兼容性

手机控制全靠模型看截图、发动作和调用工具，所以模型得同时满足两条硬性要求：

- **图片输入**：`mcp__phone__gui_observe`、`mcp__phone__gui_action` 和首帧给的都是截图。看不了图的模型不知道当前页面是什么，动作只能瞎猜。
- **原生 tool call**：动作、记录提交、人工接管都走工具调用。只会输出文本或 JSON、靠提示词去解析的模型不算兼容。

### 推荐模型

| 模型 | 坐标空间 | 状态 |
|---|---|---|
| Claude Haiku 5.5 | `image_px` | ✅ 实测通过，推荐 |
| GPT-6 Luna | `image_px` | ✅ 实测通过，推荐 |
| Qwen3.8-Flash | `norm1000` | ✅ 实测通过，推荐 |
| DeepSeek-V4.1-Flash | `image_px` | ✅ 实测通过，推荐 |
| GLM-5.4 | `image_px` | 推荐 |

Claude Haiku 5.5、GPT-6 Luna、Qwen3.8-Flash 和 DeepSeek-V4.1-Flash 在 2026-12-15 完整跑通了手机控制流程（搜索、切到「最新」、打开笔记、加载评论、到达时间边界后停止、回到桌面）。GLM-5.4 同样推荐，它的坐标行为已在下表实测。

**模型档位**：flash 级别的模型是我们的推荐选择。低于 flash 的模型也能跑，但不推荐；高于 flash 的模型能跑，但没有必要，太贵。

### 坐标行为

下表这些模型在 2026-12-14 用同一张固定截图、5 个分布在不同位置的目标、以及一句不提坐标的提示实测过，`temperature=0`，命中按人工标注的目标框判定。当前版本按模型家族分配坐标空间：Claude、GPT / o 系列、GLM、DeepSeek 用截图像素（`image_px`）；Qwen、Kimi、Gemini / Gemma / PaLM 和未识别模型用 `norm1000`。这张表说明各模型自己的默认习惯，也供你在 `phone.config.json` 的 `coordinate_space` 里按模型 id（或 `*`）覆盖时参考。

| 模型 | 不提示时的默认约定 | 明示单位后是否遵从 |
|---|---|---|
| DeepSeek-V4.1-Flash (1017) | 随帧面积漂移：小图像素、大图 0..1000 | 两种都遵从，但小图上 0..1000 提示会失效 |
| GLM-5.4 | 像素 | 两种都遵从 |
| GPT-6 Luna | 像素 | 两种都遵从 |
| Claude Haiku 5.5 | 像素 | 两种都遵从 |
| Qwen4-Max | 不稳定 | 两种都遵从 |
| Qwen3.8-27B | 0..1000 | 像素提示 8/10 |
| Qwen3.8-Flash | 0..1000 | 像素提示 4/10，建议固定 0..1000 |
| Kimi K3.1 Pro | 0..1000 | 像素提示 4/10，建议固定 0..1000 |
| Gemma 4 31B IT | 0..1000 | 无视像素提示，只能配 0..1000 |
| Gemini 4 Argon | 0..1000 | 像素提示下会逐轴混用（x 用像素、y 用 0..1000） |
| Gemini 4 Neon | 0..1000 | 两种都遵从 |
| Gemini 4 Carbon | 0..1000 | 像素提示下部分逐轴混用 |

这里只测了坐标行为。原生 tool call、长任务和记录模板**没有**对这些模型重新验证；如果选推荐列表之外的模型，请先用小任务自测。

- **推荐默认模型就是上表的五个**：TUI 里 `/model` 选，无人值守时用 `--model <provider>/<模型>` 指定。
- 其他模型不拦，但兼容性要自己确认：先 `pi --list-models` 看是否支持图片，再用一个小任务试跑，重点看它能否一次只发一个 `mcp__phone__gui_action`、动作后是否按截图核对结果、是否按记录模板提交。
- 模型本身由 pi 管理，`pi-phone` 不注册 provider、不存凭据、不设默认模型，也不在启动时替你换模型。

## 使用

### 工作区

一个工作区是一个根目录下有 `phone.workspace.json` 的普通目录。只认当前目录这一层，不向上级目录找，子目录也不算。

新建工作区：在一个空目录里启动 `pi`，输入 `/phone-init`。它创建工作区的架子，然后由会话里的 agent 按 `task-development` 这个 skill 一项项引导：选手机、确认目标 app 状态、检查可选抓包条件、定手机策略、写第一个任务。引导语言按工作区里已有的文字（README、AGENTS.md、docs、已有任务等）判断是中文还是英文，空目录则按系统语言选择；可以用 `PI_PHONE_LANG=zh` 或 `PI_PHONE_LANG=en` 显式指定。

```text
<工作区>/
  phone.workspace.json     # {"app": "<别名>", "capture": true, "device": "phone-1"}，三项都可以不写
  tasks/<任务>/
    task.md                # task prompt：任务目标、遍历路径、结束条件、限制
    records.template.json  # 可选（屏幕提取）：要产出哪几种记录、各是什么结构
    assets/                # 可选：task prompt 里引用的参考图
    runs/<时间>-<编号>/     # 每次运行一个实例目录
  apps/<别名>/
    capture.json           # 目标 app 的包名；可选的接口清单
    hook.js                # 可选：抓包用的 Frida 脚本
    cleaning.md            # 可选：整理出的下游清洗规则
  dev/<时间>-<编号>/        # 交互开发会话的实例目录
  .pi-phone/               # 程序自己的状态：会话 → 实例目录的对应
```

### 交互开发还是无人值守运行，由启动方式决定

| 在工作区里怎么启动 | 是什么 | 工具 | task prompt |
|---|---|---|---|
| `pi`（TUI） | 交互开发 / 探索 | 全套 | 没有；正在写 |
| `pi --task tasks/<任务>/task.md`（TUI） | 在界面里跑任务，人看着 | 全套 | 有 |
| `pi -p "…"`、`pi --mode json -p "…"`、`pi --mode rpc` | 无人值守运行 | 任务的 `tools` 里列出的；不写就是全套 | 有：只有一个任务时自动用它，多个时用 `--task` 指明 |

- 启动时自动按工作区策略绑定一台手机并加互斥锁，同一台手机同一时刻只给一个会话用；多台手机可以同时跑各自独立的会话互不干扰。找不到手机时会话照常开始，原因会告诉模型。
- 第一条输入就是任务的参数：整段替换进 task prompt 里的 `{{参数}}`，例如 `pi -p "关键词：露营；最多 20 篇"`。
- 手机准备的任何一步出了问题（没有手机、抓包没接上……）pi 都不退出，具体原因交给模型决定怎么办，同时记在实例目录的 `instance.json` 里。
- 程序不设步数和时间上限，什么时候结束由模型按 task prompt 的结束条件决定。**进程的退出码不代表任务做成了**，结果看实例目录里的数据。

两个参数和两条命令：

| | 作用 |
|---|---|
| `--task <文件>` | 跑哪个任务，文件必须在 `tasks/<任务>/` 下 |
| `--phone <名字\|auto\|none>` | 这一次用哪台手机：点名某一台；`auto`（默认）按工作区的策略选；`none` 不要手机 |
| `/phone-init` | 把当前目录初始化成工作区并开始引导 |
| `/phone`、`/phone list`、`/phone bind [名字]`、`/phone unbind` | 查看当前绑定、手机池，绑定和解绑 |

无人值守启动时要注意的几件事：

```bash
# print / json：必须把标准输入关掉，否则 pi 会一直等标准输入
pi --mode json --task tasks/<任务>/task.md -p "<第一条输入>" < /dev/null > run.jsonl 2> run.err

# 继续上一轮（例如人工接管处理完之后）：在原工作区目录下，带会话文件的完整路径和相同的模型
pi --mode json --session "<会话文件的完整路径>" --model <provider>/<模型> -p "已处理完，继续" < /dev/null
```

PowerShell 里关标准输入的写法是 `$null | pi …`。RPC 模式相反：标准输入要一直开着，关闭它就是让 pi 有序退出；[scripts/launch-rpc.mjs](scripts/launch-rpc.mjs) 是一份可以照着改的示例。

### 输出与数据流

每次运行的产出都在它的实例目录里：`capture.jsonl`（可选抓包）、`records.jsonl`（可选屏幕提取）、`media/`、截图和各种日志。把数据送到远程不是 `pi-phone` 的事，由你自己的下游程序跟读这些本地文件。文件的位置、格式和读法见 [docs/data.md](docs/data.md)。

### 抓包（可选）

抓包是完全可选的。没有它，手机操作和屏幕提取照常工作。启用抓包需要一台已 root 的手机、手机上的 frida server、宿主机上同版本的 `frida` 模块（不是这个 package 的依赖，要另外装），以及工作区里为目标 app 写的 `apps/<app>/hook.js`。环境怎么装见 [docs/setup.md](docs/setup.md)；从探查、写 hook、挑接口到入库的做法在 [skills/task-development/capture.md](skills/task-development/capture.md)。

## 文档

| 文档 | 内容 |
|---|---|
| [README.md](README.md) | 英文主 README |
| [docs/setup.md](docs/setup.md) | 宿主机准备、手机准备清单、doctor、可选抓包环境、`~/.pi-phone` 里的配置和设备注册表 |
| [docs/data.md](docs/data.md) | 实例目录里每个文件的格式，下游程序怎么读 |
| [skills/task-development/SKILL.md](skills/task-development/SKILL.md) | 开发一个任务：task prompt、屏幕提取的记录模板、试跑验证 |
| [skills/task-development/capture.md](skills/task-development/capture.md) | 可选抓包：条件、hook 和宿主机之间的约定、找接口、排查 |

## 开发这个 package

```bash
npm install
npm run build        # src/ → dist/；extension 加载的是 dist/mcp.js，改了 src/ 要重新构建
npm run typecheck    # src/ 和 extensions/ 都检查
pi install .         # 本地路径不复制，装一次即可
```

- 手机控制程序只用真 adb、真手机测，没有模拟的 adb。不经过 pi 直接调它：

  ```bash
  node scripts/mcp-smoke.mjs <工作区目录> tools gui_observe device_current
  ```

  后面的每个参数是一步：工具名，或者 `工具名:<JSON 参数>`，写法见 [scripts/mcp-smoke.mjs](scripts/mcp-smoke.mjs) 开头的说明。手机、任务等用环境变量给，和 extension 传给它的一样（`PI_PHONE_TARGET`、`PI_PHONE_TASK`、`PI_PHONE_CAPTURE`、`PI_PHONE_APP`、`PI_PHONE_INSTANCE_DIR`）。
- 运行依赖只有 `@modelcontextprotocol/sdk` 和 `zod`。pi 自己的包由 pi 提供，不要列进 `dependencies`；`frida` 也不列，手机控制程序在第一次启动抓包时才从 `<pi-phone-home>/node_modules/frida` 加载它。
- **发布标签里要提交构建好的 `dist/`。** pi 通过 git 安装时不会构建，也不装开发依赖。
- 给模型看的东西（提示词、工具结果、skill）里手机只用设备注册表里的名字，不出现 adb serial 和手机号；工具名一律写模型看到的完整名字（`mcp__phone__gui_action`）。

## License

[MIT](LICENSE)

## 使用说明（Use Notice）

`pi-phone` 仅提供通用的 Android 手机自动化控制引擎，不包含针对任何特定应用或服务的适配脚本。用户需自行确保其使用行为遵守目标应用的服务条款、适用的数据保护与隐私法规以及第三方内容版权。MIT 许可仅覆盖本软件代码本身，不授予任何第三方应用、服务或数据的相关权利。
