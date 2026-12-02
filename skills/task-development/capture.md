# 抓包：从探查到入库

抓包是可选的。它的做法是：手机上跑着 frida server，宿主机上的手机控制程序通过它把工作区的 `apps/<app>/hook.js` 加载进目标 app；hook 在 app 里拿到接口响应，发回宿主机，写进实例目录。

手机控制程序只负责检查、启动 frida server、加载 hook、把发回来的东西落盘。**往手机上装 frida server、写 hook、挑接口，都是开发时做的事**，就是这份文档讲的内容。

## 1. 五个条件

`mcp__phone__capture_start` 按顺序检查，停在第一个不满足的条件上并说明原因：

| # | 条件 | 不满足时怎么补 |
|---|---|---|
| 1 | 设备注册表里登记了这台手机能抓包（`capture: true`） | 见"3. 登记" |
| 2 | 手机上有 frida server（默认位置 `/data/local/tmp/frida-server`） | 见"2. 探查和安装" |
| 3 | 手机上的 frida server 和宿主机上的 `frida` 模块版本完全一致 | 换其中一边 |
| 4 | frida server 在运行；没在运行时程序用 `su` 启动它 | 手机要已 root，并且允许 shell 用 `su` |
| 5 | 有 `apps/<app>/hook.js`，目标 app 在运行，能接上并加载 hook | 见"4. 写 hook" |

另外还要有 `apps/<app>/capture.json`（至少写包名），以及宿主机上装了 `frida` 模块。

## 2. 探查和安装

在**自己绑定的那台手机**上探查，用 `mcp__phone__adb_shell`：

| 查什么 | 命令 | 结果怎么看 |
|---|---|---|
| 是否 root | `su -c id` | 输出里有 `uid=0` 就是已 root。第一次执行时手机上可能弹出授权提示，请开发者在手机上点允许 |
| CPU 架构 | `getprop ro.product.cpu.abi` | `arm64-v8a` → 要 `android-arm64` 的 frida server；`armeabi-v7a` → `android-arm`；`x86_64` → `android-x86_64` |
| 手机上有没有 frida server、什么版本 | `/data/local/tmp/frida-server --version` | 打出版本号；文件不存在时报 not found |
| frida server 是否在运行 | `pidof frida-server` | 有输出就是在运行；没在运行不要紧，`mcp__phone__capture_start` 会启动它 |

宿主机上的 `frida` 模块：用 `read` 读 `<pi-phone-home>/node_modules/frida/package.json` 里的 `version`。`<pi-phone-home>` 就是 `mcp__phone__device_list` 返回的 `registry_file` 所在的目录。文件不存在就是没装。

把探查结果摆给开发者：哪些有、哪些缺、两边版本各是多少。缺的由开发者决定现在补还是先不抓包。

**补宿主机的 `frida` 模块**（用 `bash`，版本和手机上的 frida server 一致）：

```bash
npm install --prefix "<pi-phone-home>" frida@<版本>
```

安装时要从 GitHub 下载预编译的二进制，网络到不了 GitHub 时会失败。这时可以从别的机器把装好的 `node_modules/frida`（连同同一层的依赖目录）复制到 `<pi-phone-home>/node_modules/` 下，或者在 `<pi-phone-home>/phone.config.json` 里写 `{"frida": "<已有的 frida 模块目录>"}`。

**补手机上的 frida server**：从 Frida 的发布页下载 `frida-server-<版本>-android-<架构>.xz`，解压出来的那个文件放到手机的 `/data/local/tmp/frida-server`，并加上可执行权限。把文件推到手机要用 `adb push`，多台手机连着时要带 serial，**这一步请开发者自己做**，你把要执行的命令给他：

```bash
adb -s <serial> push frida-server /data/local/tmp/frida-server
adb -s <serial> shell chmod 755 /data/local/tmp/frida-server
```

注意：

- 手机上的 frida server 是所有会话共用的。**不要杀掉正在运行的 frida server**，也不要在它运行时替换文件；要换版本时请开发者确认没有别的会话在用它，由他来处理。
- 已验证的组合是 frida 16.x。更高的大版本里 hook 脚本的写法可能不同（Java 相关的接口不一定还是内置的），换大版本前先确认。

## 3. 登记

确认已 root、frida server 装好之后，把结果登记进设备注册表。注册表里有 serial 和手机号，**不要用 `read` / `edit` 直接打开它**，用这个 skill 自带的脚本，它只按名字改标记：

```bash
node <本 skill 目录>/scripts/set-device.mjs <手机名字> root=true capture=true
```

值可以是 `true`、`false`、`null`（未知）。之后 `mcp__phone__device_list` 里这台手机的"抓包"一栏就会变。手机号和 SIM 信息仍然由开发者自己填。

登记只是声明。能不能真的抓到，要到第 5 步接上之后才知道；接不上时把登记改回 `false`。

## 4. 写 hook

`apps/<app>/hook.js` 是一份 Frida 脚本，原样加载进目标 app 的主进程。它负责在 app 里找到"拿到接口响应"的那个位置，把响应用 `send()` 发回来。

[hook-okhttp.js](hook-okhttp.js) 是一份针对 OkHttp / Retrofit 的示例，大多数 Android app 可以从它开始：复制成 `apps/<app>/hook.js`，接上之后看抓不抓得到，再按这个 app 的情况改。

### hook 和宿主机之间的约定

hook 用 `send(消息)` 或 `send(消息, 字节)` 发消息，`消息.type` 决定它是什么：

| type | 字段 | 宿主机怎么处理 |
|---|---|---|
| `ready` | `detail`：任意，通常是 hook 上了哪些位置 | 记进 `capture-events.jsonl`（`hook_ready`）。hook 装好之后发一次 |
| `response` | 见下 | 一个接口响应，写进数据文件 |
| `media` | `url`、`kind`（产物类型，例如 `image`）、`mime`、可选的 `name`；字节放在 `send` 的第二个参数 | 字节存到实例目录的 `media/<kind>/`，数据文件里记一行 |
| `warning` | `message` | 记进 `capture-events.jsonl`（`hook_warning`），`mcp__phone__capture_status` 里能看到最近一条 |

`response` 的字段：

| 字段 | 说明 |
|---|---|
| `url` | 完整的 URL，必须有 |
| `method`、`status` | 请求方法、响应状态码 |
| `request_headers`、`response_headers` | 对象。全部照发即可，宿主机只留下 `content-type`、`content-length`、`content-encoding`、`accept`、`accept-language`、`user-agent`，其余的（Cookie、Authorization、签名头）不落盘 |
| `request_form` | 可选，表单请求的参数（对象） |
| `request_body` | 可选，请求体的文本 |
| `mime` | 响应的 Content-Type |
| `body` | 响应体的文本。也可以不放在这里，把字节放在 `send` 的第二个参数 |
| `body_state` | `complete`（完整）、`truncated`（太大截断了）、`metadata_only`（没取响应体）。不给时按有没有响应体推断 |
| `size` | 只在没有响应体时需要，响应体的字节数 |

宿主机还会把 URL 参数和表单里名字像凭据的值（token、session、sign 之类）换成 `REDACTED`。响应体原样保存，不做任何清洗。

其它要点：

- hook 里的 `console.log` 不会丢，记在 `capture-events.jsonl` 里（`hook_log`），调试时可以用。
- hook 抛出的未捕获异常记成 `hook_error`。
- 发了不认识的 `type` 记成 `bad_message`。

### 写 hook 的注意事项

- **不要改变 app 的行为。** 读响应体要用不消耗它的方式（OkHttp 的 `peekBody`），否则 app 自己就读不到了。
- **上报的代码要包在 try/catch 里**，出错时 `send({type: "warning", …})`，然后照常返回原来的结果。hook 里的异常抛进 app 会让 app 崩溃。
- 同一个响应可能经过几个被 hook 的位置，只上报一次（示例里用一个弱引用的表去重）。
- 二进制和流式的响应不要取响应体，只报元数据。
- 给响应体设一个上限，超了就截断并标 `truncated`。
- 不要在 hook 里做清洗、筛选或拼装：原样发回来，筛选由 `capture.json` 做，清洗由下游做。

## 5. 探索：找出携带目标数据的接口

在开发会话（TUI，没有装载任务）里抓包是"探索"方式：app 的**全部**响应都写进实例目录的 `capture-explore.jsonl`。

1. 用 `mcp__phone__gui_action` 的 `open` 打开目标 app。`mcp__phone__capture_start` 不会替你打开或重启 app。
2. `mcp__phone__capture_start`。返回的状态是"已接好"才算接上；不是的话原因写在返回里，对照"1. 五个条件"处理。
3. `mcp__phone__capture_status`：`hook.ready` 不为 0 说明 hook 装好了；`hook.warnings` / `hook.errors` 不为 0 时看 `last_problem`。
4. 在 app 里走一遍任务要走的路，每到一个页面看 `mcp__phone__capture_list` 新增了什么。`filter` 可以按主机或路径里的一段文字筛。
5. 对可疑的条目调用 `mcp__phone__capture_get({"seq": N})`，再用 `read` 读它返回的文件，看响应体里有没有屏幕上的内容。

找接口的办法：

- **用屏幕上的文字去搜。** 挑屏幕上一段有辨识度的文字（一个标题、一个昵称），用 `bash` 在数据文件里搜，看它出现在哪个接口的响应里：`grep -n "<文字>" <实例目录>/capture-explore.jsonl | cut -c1-300`。实例目录看 `mcp__phone__device_current`。
- `mcp__phone__capture_status` 的 `by_api` 按接口统计条数：翻页时条数跟着涨的、响应体大的，通常就是列表接口。
- 埋点、配置、广告一类的接口数量多但没用，路径里常有 `log`、`track`、`config`、`ad` 之类的字样。

**什么都没抓到，或者只有埋点时：**

- 页面可能是从缓存里出来的，没有发请求。下拉刷新，或者往下翻到新的一页。
- 接上之前 app 已经发完的请求抓不到。任务开始时首屏的数据可能就是这样错过的：在 task prompt 的遍历路径里让模型先刷新一次（不用解释为什么）。
- app 的业务接口可能没有走被 hook 的那个位置（示例里 Retrofit 的那一处就是为此加的）。看 `capture-events.jsonl` 里 `hook_ready` 的 `detail`，确认 hook 上了哪些位置；再在 hook 里用 `Java.enumerateLoadedClasses` 找这个 app 实际用的网络类，把上报接到那里。
- app 用的不是 OkHttp（自带的网络库、Cronet、native 层）时，示例不适用，要按它的实现另写。

改了 `hook.js` 或 `capture.json` 之后，先 `mcp__phone__capture_stop` 再 `mcp__phone__capture_start` 才生效：已经接着同一个 app 时 `mcp__phone__capture_start` 什么都不做。

调 hook 时 app 一接上就崩溃的话，先 `mcp__phone__capture_stop`，再重新打开 app：否则程序会在 app 重新运行起来之后自动把同一份 hook 再加载一次（见"9. 排查"里的"断开之后"）。

## 6. 入库：`capture.json` 的 `apis`

把要入库的接口写进 `apps/<app>/capture.json`：

```json
{
  "package": "com.example.app",
  "apis": ["/api/v1/feed", "/api/v*/note/detail*"]
}
```

- 每一项匹配的是 URL 的**路径**（不含主机，不含 `?` 后面的参数），整个路径要匹配上。
- `*` 匹配任意一段字符（包括 `/`）。版本号会变的接口用 `*` 代替版本号。
- 只列真正要的接口。清单外的响应在有任务的运行里不落盘，只计数（`mcp__phone__capture_status` 的 `not_listed`）。

有任务的运行（print / json / RPC，或带 `--task` 的 TUI）是"入库"方式：只有清单里的接口写进实例目录的 `capture.jsonl`。工作区的 `phone.workspace.json` 里 `capture` 为 `true` 时，任务启动时程序自动打开目标 app 并接上抓包，不需要模型做任何事，所以 **task prompt 里不提抓包**，`tools` 里也不用列抓包的工具。

`capture.jsonl` 里一行是一个响应：

```json
{"id": "…", "time": "…", "seq": 1, "kind": "response", "method": "GET", "status": 200, "size": 93984,
 "host": "…", "path": "/api/v1/feed", "app": "<别名>", "url": "…",
 "request": {"headers": {…}, "form": {…}},
 "response": {"headers": {…}, "mime": "application/json", "size": 93984, "body_state": "complete", "body": "…"}}
```

`response.body` 是响应体的原文（字符串）。下游按 `seq` 或 `id` 续读这个文件。

## 7. `cleaning.md`

采集程序只负责把响应原样存下来，不做清洗。探索时弄清楚的东西写进 `apps/<app>/cleaning.md`，交给下游程序的开发者：

- 每个入库的接口：它对应 app 里的哪个页面、什么操作会触发它、一次返回多少条、怎么翻页。
- 目标数据在响应体里的位置：到列表的路径、每一条里各个字段的路径和含义、单位和格式（时间戳是秒还是毫秒、数字是不是带"万"的字符串）。
- 一条数据的唯一标识是哪个字段，下游去重用。
- 混在里面要剔掉的东西（广告、推荐位、占位条目）怎么识别。
- 已知的坑：同一条数据会不会在几个接口里重复出现、字段什么时候为空。

## 8. 定工作区的抓包策略

确认抓包可靠之后，把 `phone.workspace.json` 的 `capture` 设成 `true`。它有两个作用：自动选手机时只选登记了能抓包的；任务启动时自动接抓包。

抓包接不上时任务不会中止：这次运行没有抓包数据，原因记在 `instance.json` 那一步的 `reason` 里。所以验证时一定要看 `capture.jsonl` 有没有东西。唯一的例外是其它条件都满足、只是目标 app 当时没在运行（带着旧会话继续的运行不会替你打开 app）：程序等它运行起来再自动接上。

## 9. 排查

`mcp__phone__capture_status` 的 `state`：

| 状态 | 含义 |
|---|---|
| 未启动 | 还没调用过 `mcp__phone__capture_start` |
| 已接好 | hook 已加载，正在抓 |
| 不可用 | 条件 1–3 不满足，或宿主机没有 `frida` 模块。这台手机或这台宿主机现在抓不了 |
| 失败 | 条件 4–5 不满足：frida server 起不来、app 没在运行、接不上、hook 加载出错；或者不知道要抓哪个 app、没有 `apps/<app>/capture.json` |
| 已断开 | 接上之后断了，原因在 `reason` 里。意外断开的会自动重新接，见下面"断开之后" |

### 断开之后

抓包接上之后意外断开（app 退出、重启、frida server 没了）时：

- 手机照常可以操作，任务不会因此停下。从断开到重新接上之间 app 发的请求没有记录，这一段记为缺口：`mcp__phone__capture_status` 的 `gaps` 里有起止时间和原因。
- **程序会自动重新接。** 每次看过屏幕（`mcp__phone__gui_observe`、每个动作之后的截图）之后，程序看一眼目标 app 的主进程在不在，在就重新加载 hook 接上；不在就等下一次。它不打开 app、不动屏幕，也不让手机操作等它。等待期间 `mcp__phone__capture_status` 里有 `auto_reattach` 一项。
- 所以无人值守的运行里，app 中途崩溃后只要模型把它重新打开，抓包就会接回来，task prompt 里仍然不用提抓包。
- 这几种情况不再自动重接，要处理之后再调用 `mcp__phone__capture_start`：
  - 连续 2 次接上不到 15 秒就断开。多半是 hook 让 app 崩溃，或者 app 检测到了注入，重接只会再崩一次。
  - 重接时发现条件 1–3 不满足了，或者 app 在运行却连续 3 次接不上。
  - 调用了 `mcp__phone__capture_stop`，或者解绑了手机。
- 自动重接用的是磁盘上当时的 `hook.js` 和 `capture.json`。

断开的原因：

| 原因 | 通常是什么情况 |
|---|---|
| 目标 app 的进程结束了 | app 被划掉、崩溃或被系统回收。刚接上几秒就结束，多半是 hook 让 app 崩了，或者 app 检测到了注入：先把 hook 减到只剩 `send({type: "ready"})` 看还崩不崩，再一处处加回去 |
| 目标进程被替换 | app 重启了，原来的进程没了 |
| 和 frida server 的连接断了 | frida server 被杀或崩溃 |
| 手机断开了 | USB 断开 |

实例目录里和抓包有关的文件：

| 文件 | 内容 |
|---|---|
| `capture-explore.jsonl` / `capture.jsonl` | 探索 / 入库的数据 |
| `capture-events.jsonl` | 事件：`attached`（自动重接的带 `auto_reattach: true`）、`detached`（带 `gap_from` 时表示从这时起数据缺失，到 `gap_to` 或下一个 `attached` 为止）、`reattach_failed`、`hook_ready`、`hook_log`、`hook_warning`、`hook_error`、`bad_message`、`truncated`（上一个进程被强行结束时数据文件末尾留下了没写完的一行，已去掉） |
| `capture-detail/<序号>.json` | `mcp__phone__capture_get` 写出来的详情 |
| `media/<产物类型>/` | hook 发回来的媒体文件 |

**app 升级之后 hook 可能失效**：类名、方法名会变，原来抓得到的接口突然没了，或者 app 一接上就退出。排查时先对比 app 的版本（`mcp__phone__adb_shell`：`dumpsys package <包名> | grep -m1 versionName`）。同一份 hook 在不同版本的同一个 app 上表现可以完全不同，手机池里各台手机的 app 版本要保持一致，并关掉自动更新。
