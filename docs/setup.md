# 宿主机和手机的准备

从一台什么都没有的机器，到能在工作区里启动 `pi` 操作手机，要做的事按顺序是：

```text
0. 装 Node、adb、pi（Windows 另需 Git Bash）    Windows 可用 scripts\bootstrap.ps1
1. 装 pi-phone                                  pi install npm:pi-phone
2. 在 pi 里配置一个能看图、能调工具的模型          pi 自己的机制
3. 准备手机                                      人做，见下面的清单
4. 在工作区目录里跑 doctor，逐层检查               node <package 目录>/scripts/doctor.mjs
5. 开发任务，或运行已有的任务                      见 README 和 task-development 这个 skill
```

第 3 步没有任何程序能替人做，只能照清单做完之后用 doctor 核对。

## 依赖分层

| 层 | 要什么 | 没有时 |
|---|---|---|
| 必需 | Node 22.19 或更高、pi | 启动不了 |
| | pi 里配置好一个支持图片输入和原生 tool call 的模型 | 模型看不了截图、调不了工具 |
| | adb（Android platform-tools）和一台已授权 USB 调试的手机 | 会话以"未绑定手机"的状态开始，手机工具都报未绑定 |
| | 目标 app 已安装；需要登录态的任务已提前登录（人做一次） | 任务跑到登录页时请求人工接管 |
| 可选 | ADB Keyboard（`com.android.adbkeyboard`） | `type` 动作只能输入 ASCII 字符，打不了中文 |
| | 抓包：已 root 的手机、手机上的 frida server、宿主机上同版本的 `frida` 模块、工作区里和 app 版本匹配的 hook | 没有抓包数据，只能靠屏幕提取 |
| | 下游程序和它要用的远程存储 | 数据留在本机实例目录的数据流文件里（见 [data.md](data.md)） |

`frida` 不是 pi-phone 的依赖，安装 package 时不会装它。要抓包的宿主机自己另外装，见下面"抓包环境"。

## 0. 装基础工具

Windows 机器可以直接运行仓库里的可选脚本：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\bootstrap.ps1
```

脚本用 winget 装 Node、adb、Git for Windows，用 npm 装 pi；已经有的不动。Git for Windows 是 pi 在 Windows 上要的：它内置的 `bash` 工具用的是 Git Bash。脚本不装 pi-phone，不配置模型，不碰手机。新装的命令要在新开的终端窗口里才找得到。

不用脚本（或在 macOS / Linux 上）时，自己装好 Node ≥ 22.19、Android platform-tools（`adb`）和 `@earendil-works/pi-coding-agent` ≥ 1.7.0（已验证 1.7.0、1.8.0、1.10.0；当前安装基线是 1.10.0）即可。

## 1. 装 pi-phone

| 场景 | 命令 | 说明 |
|---|---|---|
| 使用者（推荐，npm） | `pi install npm:pi-phone` | 从 npm 安装，自带构建好的 `dist/`，装完就能用 |
| 使用者（GitHub） | `pi install git:github.com/M4rque2/pi-phone`（可加 `@v0.1.0` 等版本标签） | 发布标签里带着构建好的 `dist/`，装完就能用 |
| 开发者（本地仓库） | 在仓库目录里 `npm install`、`npm run build`，然后 `pi install <仓库目录>` | 本地路径不复制，改了代码重新 `npm run build` 即可 |
| 离线环境 | 从已联网的机器拷贝一份装好依赖、带 `dist/` 的目录过去，再 `pi install <目录>` | 不依赖外部网络 |

- 这样装的是用户级的 package，记在 `~/.pi/agent/settings.json` 里，之后在任何目录启动 `pi` 都会加载它。不在工作区里时它什么都不做。
- `pi list` 列出已装的 package 和各自的安装目录（无论通过 npm、git 还是本地路径安装）。下文的 `<package 目录>` 就是这里显示的目录。
- 更新：`pi update --extensions`（或 `pi update`）。卸载：`pi remove <安装时写的来源>`。
- pi 通过 git 安装时只执行 `npm install --omit=dev`，不会构建，更新时还会清掉安装目录里没有纳入版本管理的文件。所以不要在安装目录里手工构建或放自己的东西。

## 2. 模型

模型的 provider、凭据和默认模型完全由 pi 管理，pi-phone 不碰。要求只有两条：支持图片输入，支持原生 tool call。

- TUI 里用 `/model` 选；`pi --list-models` 能看到哪些模型可用、是否支持图片。
- print / json / RPC 启动时可以用 `--model <provider>/<模型>` 指定，不指定就用 pi 的默认模型。
- 带着旧会话继续（`--session`）时要显式带上和上一轮相同的 `--model`：pi 找不回原来的模型时会不声不响地换成别的。

## 3. 手机准备清单

每台手机做一次：

- [ ] 开发者选项里打开 USB 调试，连上宿主机，在手机上点"允许"（勾选"始终允许"）。
- [ ] 小米等机型还要打开"USB 调试（安全设置）"，否则模拟点击不起作用。
- [ ] 目标 app 已安装；如果任务需要登录态，请提前手工登录（多台手机并行使用时，建议每台手机固定各自账号，不在运行中切换）。
- [ ] 关掉锁屏（不设密码、PIN、图案）。手机锁上之后程序解不开，要人来解。
- [ ] 充电时保持亮屏，或者把自动熄屏时间调长。熄屏不影响使用，程序会在下一次操作前点亮屏幕。
- [ ] 关掉自动旋转；显示大小、字体大小定下来之后不要再改。
- [ ] 打开免打扰，减少通知和弹窗打断操作。
- [ ] 关掉目标 app 的自动更新（应用商店里关）。app 一升级，页面布局和抓包用的 hook 都可能失效。同一个工作区用到的几台手机，app 版本保持一致。
- [ ] 把目标 app 加进电池优化的白名单，避免在后台被系统杀掉。
- [ ] 时间自动同步，时区正确。记录里的时间戳以宿主机为准，但 app 里显示的"几分钟前"以手机为准。
- [ ] 要输入中文的话，装上 ADB Keyboard（`com.android.adbkeyboard`）。不用手工切换输入法：新会话绑定手机时程序会自己切过去，并把原来的输入法记在 `<pi-phone-home>/device-state/` 里。

手机号、SIM 卡、各 app 的账号这些信息由人自己填进设备注册表（见下面"pi-phone-home"），不经过模型。

## 4. doctor

在工作区目录里运行（还没有工作区时在任意目录运行也可以，工作区那一节会提示怎么初始化）：

```powershell
cd <工作区目录>
node <package 目录>\scripts\doctor.mjs
```

它只读不改：不改手机上的任何设置，不启动也不停止 frida server。输出分四节：宿主机、工作区、手机操作、抓包（可选）。每行开头的标记：

| 标记 | 含义 |
|---|---|
| `ok` | 正常 |
| `缺` | 必需的东西没有，这一层用不了。抓包一节里的"缺"不影响手机操作 |
| `注意` | 能跑，但建议处理 |
| `--` | 只是说明 |

宿主机、手机操作两节里有"缺"时退出码是 1，否则是 0。输出里手机只用名字（`phone-1` 这样的），不出现 serial。

## 抓包环境（可选）

抓包要这几样同时成立，`mcp__phone__capture_start` 按这个顺序检查，停在第一个不满足的条件上并说明原因：

1. 设备注册表里登记了这台手机能抓包（`capture: true`）。
2. 手机上有 frida server（默认位置 `/data/local/tmp/frida-server`）。
3. 它的版本和宿主机上的 `frida` 模块完全一致。
4. frida server 在运行；没在运行时程序用 `su` 启动它，所以手机要已 root，并且允许 shell 用 `su`。
5. 工作区里有 `apps/<app>/hook.js`，目标 app 在运行，能接上并加载 hook。

宿主机上的 `frida` 模块装在 `<pi-phone-home>` 里，版本和手机上的 frida server 一致：

```powershell
npm install --prefix "$HOME\.pi-phone" frida@<版本>
```

安装时要从 GitHub 下载预编译的二进制，到不了 GitHub 的机器可以从别的机器把装好的 `node_modules\frida`（连同同一层的依赖目录）复制过来，或者在 `phone.config.json` 里用 `frida` 指到已有的模块目录。

手机上的 frida server 从 Frida 的发布页下载 `frida-server-<版本>-android-<架构>.xz`，解压后推到手机上：

```powershell
adb -s <serial> push frida-server /data/local/tmp/frida-server
adb -s <serial> shell chmod 755 /data/local/tmp/frida-server
```

装好之后的探查、登记、写 hook、挑接口，在工作区的开发会话里由 agent 按 `task-development` 这个 skill 里的 [capture.md](../skills/task-development/capture.md) 带着做。已验证的组合是 frida 16.x。

## pi-phone-home

宿主机上所有工作区共用的目录，默认是 `~/.pi-phone`，可以用环境变量 `PI_PHONE_HOME` 换到别处。它独立于 `~/.pi`，第一次用到时自动创建。

```text
<pi-phone-home>/
  phone.config.json         # 可选，宿主机的配置，见下表
  devices.json                # 设备注册表
  device-locks/               # 设备锁：绑定手机时加，解绑或进程退出时放
  device-state/<serial>.json  # 每台手机的状态，例如等着还原的输入法
  node_modules/frida/         # 可选，抓包用的 frida 模块
```

多个系统用户要操作同一批手机时，必须显式配置同一个 `PI_PHONE_HOME`，否则各用各的设备锁，互相看不见对方的占用。

### `phone.config.json`

都可以不写：

| 键 | 默认值 | 含义 |
|---|---|---|
| `adb` | `adb` | adb 的路径；不在 PATH 里时写完整路径 |
| `settle_ms` | `1000` | 动作执行完到截图之间等多久（毫秒） |
| `adb_timeout_ms` | `30000` | 一条 adb 命令最多等多久（毫秒） |
| `frida` | `<pi-phone-home>/node_modules/frida` | 宿主机上 `frida` 模块的目录 |
| `frida_server` | `/data/local/tmp/frida-server` | 手机上 frida server 的位置 |
| `capture_unload_ms` | `5000` | 停止抓包时，卸载 hook 和断开连接各自最多等多久（毫秒）；到时直接断开，这一段记为缺口 |
| `coordinate_space` | 空 | 按模型 id 覆盖坐标空间：`{"<模型 id>": "image_px" \| "norm1000"}`，`"*"` 是未精确匹配模型的兜底；优先级为精确匹配 > `*` > 内置模型家族表 > `norm1000`。非法值会报错，不会静默回退 |

`coordinate_space` 只影响 pi extension 的模型视图层；MCP 直接使用时坐标始终是设备像素（observation 的 `coordinate_space` 为 `device_px`）。

### 设备注册表 `devices.json`

```json
{
  "devices": [
    { "serial": "…", "label": "phone-1", "root": true, "capture": true,
      "sim": { "number": "…", "carrier": "…" }, "accounts": { "<app 别名>": "…" } }
  ]
}
```

- 不需要手工创建。程序每次列手机时，把连着但还没登记的手机补成一条记录：只有 `serial` 和自动起的名字（`phone-1`、`phone-2`……），其余留空。
- `label` 是这台手机在所有地方的名字：`--phone`、工作区配置里的 `device`、工具结果、实例目录里的记录用的都是它。可以改成好认的名字，但改了之后，原来绑定这台手机的旧会话就认不出它了，所以要改趁早改。
- `root`、`capture` 由开发会话里的 agent 在手机上探查之后登记（用 skill 里的脚本，只按名字改这两个标记），也可以由人直接改。自动选手机时"能不能抓包"只看这里的登记，不现场探测。
- `sim`、`accounts` 由人填，只是给人看的记录，程序不读内容，只在列手机时显示"是否登记了 SIM"。
- 这个文件里有 serial 和手机号，不进版本管理，也不给模型看：模型看到的手机只有名字。
