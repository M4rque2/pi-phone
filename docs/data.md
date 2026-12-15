# 实例目录和数据流文件

pi-phone 采到的数据只写本机硬盘。把数据送到远程（Kafka、数据库、对象存储）不是它的一部分，由你自己的下游程序承接。这份文档是下游程序可以依赖的约定：文件在哪、每行长什么样、怎么读。

## 一次运行 = 一个实例目录

每启动一次 pi 会话就是一个实例，产出都在它自己的目录里：

| 会话 | 实例目录 |
|---|---|
| 跑任务（print / json / RPC，或带 `--task` 的 TUI） | `<工作区>/tasks/<任务>/runs/<年月日-时分秒>-<6 位编号>/` |
| 开发会话（TUI，没有任务） | `<工作区>/dev/<年月日-时分秒>-<6 位编号>/` |

带着旧会话继续（`pi --session <会话文件>`）时沿用原来的实例目录，文件接着往后追加。

**怎么找到某次运行的实例目录：** 通过会话 id。`<工作区>/.pi-phone/sessions/<会话 id>.json` 在会话开始时、任何手机动作之前就写好了：

```json
{
  "version": 1,
  "session_id": "…",
  "session_file": "<会话文件的完整路径>",
  "session_dir": "…",
  "instance_dir": "tasks/feed/runs/20261201-112626-9a5d85",
  "task_file": "tasks/feed/task.md",
  "created_at": "…"
}
```

`instance_dir`、`task_file` 是相对工作区的路径。会话 id 的来源：RPC 模式用 `get_state`；json 模式输出的第一行是会话头，里面有 `id`。文件名和位置都是约定好的，不会出现在 pi 的标准输出里。

## 目录里有什么

```text
<实例目录>/
  capture.jsonl            # 抓包的数据流（入库方式）：清单内接口的原始响应
  capture-explore.jsonl    # 抓包的数据流（探索方式）：全部响应。只有开发会话有
  records.jsonl            # 屏幕提取的数据流：模型提交的记录
  media/<产物类型>/         # 随抓包取下的媒体文件
  instance.json            # 任务、手机、起止时间、手机准备各步的结果
  actions.jsonl            # 动作日志
  handoffs.jsonl           # 人工接管的请求和恢复
  capture-events.jsonl     # 抓包的事件：接上、断开、hook 报的问题
  screenshots/<observation_id>.png   # 每次观察的原始分辨率截图
  ui/<observation_id>.xml            # mcp__phone__gui_tree 写出的界面层级
  capture-detail/<序号>.json         # mcp__phone__capture_get 写出的单条详情
  task.md  records.template.json  assets/   # 启动时任务文件的快照
  first-input.json         # 这个会话的第一条输入（替换进 task prompt 的参数）
  control.json             # 手机控制程序运行期间才有，退出时删除
```

没有抓包的实例没有 `capture.jsonl`，不做屏幕提取的实例没有 `records.jsonl`。用启动器示例 `scripts/launch-rpc.mjs` 跑的实例另有 `events.jsonl`（pi 的事件流）和 `outcome.json`（这次运行的结果摘要）。

下游只需要读两个数据流文件和 `media/`；其余文件用于排查和事后分析。

## 读数据流文件的规则

`capture.jsonl` 和 `records.jsonl` 是追加写的文本文件：UTF-8，一行一个 JSON 对象，以 `\n` 结尾，写过的行不再改。

- **按字节位置续读。** 记住读到的位置，下次从那里接着读，不需要在数据里维护同步标记。
- **只处理以 `\n` 结尾的完整行。** 进程被强行结束时，文件末尾可能留下没写完的一行；读到没有换行符的末尾就停下，位置留在这一行的开头。这样的半行不是一条记录：带着同一个会话继续时，程序会先把它去掉再接着追加。
- **每行有一个 `id`**（UUID，实例内唯一）和 `time`（宿主机写入这一行的时间，ISO 8601，UTC）。重发时按 `id` 去重。
- 响应体里可能有 U+2028 / U+2029 这类字符，它们在 JSON 字符串里是合法的。分行时严格按 `\n` 切，不要用会把它们也当成换行的读行函数。
- 文件在本机硬盘上，不要放网络盘。
- 实例是否还在跑：看 `instance.json` 的 `ended_at`（进程正常退出时写上；为 `null` 表示还在跑，或者是被强行结束的）。

## `capture.jsonl`

一行是 app 的一个接口响应，或者一个随抓包取下的媒体文件。用 `kind` 区分。

**`kind: "response"`**

```json
{
  "id": "0b0f…", "time": "2026-12-01T05:14:04.512Z",
  "seq": 1, "kind": "response",
  "method": "POST", "status": 200, "size": 44,
  "host": "example.com", "path": "/api/v1/items",
  "app": "<app 别名>",
  "url": "https://example.com/api/v1/items?page=1&access_token=REDACTED",
  "request": {
    "headers": { "user-agent": "…", "content-type": "application/x-www-form-urlencoded" },
    "form": { "keyword": "…", "token": "REDACTED" }
  },
  "response": {
    "headers": { "content-type": "application/json" },
    "mime": "application/json",
    "size": 44,
    "body_state": "complete",
    "body": "{\"items\":[1,2]}"
  }
}
```

| 字段 | 说明 |
|---|---|
| `seq` | 这个文件里从 1 开始的连续序号，就是 `mcp__phone__capture_list` 里的序号 |
| `size` | 响应体的字节数 |
| `host`、`path` | URL 的主机和路径（不含参数） |
| `app` | 工作区 `apps/` 下的别名 |
| `url` | 完整的 URL。名字像凭据的参数（token、session、sign 之类）的值换成了 `REDACTED` |
| `request.headers`、`response.headers` | 只留 `content-type`、`content-length`、`content-encoding`、`accept`、`accept-language`、`user-agent`，名字都是小写。Cookie、Authorization、各种签名头不落盘 |
| `request.form` | 表单请求才有。名字像凭据的值换成 `REDACTED` |
| `request.body` | hook 上报了请求体文本时才有，原样 |
| `response.body_state` | `complete` 完整；`truncated` 太大被 hook 截断了；`metadata_only` 没有取响应体（二进制、流式的响应） |
| `response.body` | **响应体的原文，是一个字符串，不解析、不拆分、不清洗**；`metadata_only` 时是 `null`。里面的业务数据原样保留，包括其中名字像凭据的字段 |

哪些接口会写进来，由工作区的 `apps/<app>/capture.json` 的 `apis` 清单决定；清单之外的响应不落盘。怎么从响应体里拆出帖子、作者、评论这些数据对象，是下游按 `apps/<app>/cleaning.md` 做的事。

**`kind: "media"`**

```json
{
  "id": "…", "time": "…", "seq": 3, "kind": "media",
  "method": "-", "status": 0, "size": 20480,
  "host": "img.example.com", "path": "/a/b/pic.webp",
  "app": "<app 别名>", "url": "https://img.example.com/a/b/pic.webp?sign=REDACTED",
  "mime": "image/webp", "media_kind": "image",
  "file": "tasks/feed/runs/…/media/image/9f64a747e1b97f131fabb6b447296c9b.webp",
  "sha256": "9f64a747…"
}
```

`file` 是相对工作区的路径；文件名是内容的 SHA-256 的前 32 位加原来的扩展名，内容相同的文件只存一份，但每次出现各记一行。字节是 app 自己下载到的那一份，可能是缩略图或转码后的尺寸。媒体行不受 `apis` 清单限制：hook 发了就存。

`capture-explore.jsonl` 的格式完全一样，只是不看清单、全部都写。它是开发时翻看流量用的，不是要入库的数据。

### 抓包的缺口

抓包中途断开时采集不会停，但断开期间的响应没有记录。`capture-events.jsonl` 里：

- `detached` 带 `gap_from` 时，表示从这个时间起数据缺失；到同一行的 `gap_to`，或者到下一个 `attached` 的 `time` 为止。后面一直没有 `attached`，就是到运行结束都没有接回来。
- `attached` 带 `auto_reattach: true` 的是程序自动重新接上的。
- `truncated` 表示继续运行时发现数据文件末尾有一行没写完，已经去掉。

需要知道某段时间的数据是否完整时看这个文件。

## `records.jsonl`

一行是模型用 `mcp__phone__record_append` 提交的一条记录：

```json
{ "id": "…", "time": "…", "type": "post", "record": { "title": "…", "author": "…", "tags": ["…"] } }
```

- `type` 是任务的 `records.template.json` 最外层的 key，`record` 的 key 和层次与模板里这个类型的完全一致。实例目录里的 `records.template.json` 是这次运行用的那一份。
- 程序只校验结构，不校验内容：任何位置都可能是 `null`（模型没看到），内容是模型从屏幕上读的，可能读错。
- 同一个对象模型可能提交不止一次（重跑、滑动时重复看到），按业务字段去重是下游的事。

## `instance.json`

```json
{
  "version": 1,
  "task": "feed",
  "session_id": "…",
  "session_file": "<会话文件的完整路径>",
  "started_at": "…",
  "ended_at": "…",
  "phone": "phone-3",
  "bindings": [{ "time": "…", "event": "bind", "phone": "phone-3", "reason": "按工作区的手机策略" }],
  "processes": [
    { "pid": 1234, "started_at": "…", "resumed": false,
      "steps": [
        { "step": "select", "status": "ok", "time": "…" },
        { "step": "ime", "status": "failed", "reason": "…", "time": "…" },
        { "step": "home", "status": "ok", "time": "…" },
        { "step": "capture", "status": "ok", "time": "…" },
        { "step": "first_frame", "status": "ok", "time": "…" }
      ] }
  ],
  "needs_operator": false
}
```

- `phone` 是当前绑定的手机的名字，没绑定是 `null`。这里和别处一样只有名字，没有 serial。
- `processes` 每个手机控制程序进程一条（带着会话继续一次就多一条，`resumed` 为 `true`）。`steps` 是手机准备的各步：选手机、输入法、回桌面、抓包、首帧；`status` 是 `ok`、`failed`、`skipped`，`failed` 带原因。恢复的会话不做输入法和回桌面；没有任务或工作区没开抓包时没有抓包这一步。
- `needs_operator` 为 `true` 表示模型请求了人工接管，还没有人回复。请求的内容在 `handoffs.jsonl` 里最后一条 `event: "requested"`：`reason`、`required_operation`、`phone`、`session_file`。继续时在原工作区目录下运行 `pi --session "<session_file>" --model <模型> -p "<回复>"`。
- `session_file` 要留到这个实例不再需要继续为止。

## observation 元数据

每次观察的元数据出现在首帧消息、`mcp__phone__gui_observe` 的结果和 `mcp__phone__gui_action` 的回执里：

- `observation_id`、`time`、`activity`、`task_depth`、`screen_change`、`previous_expectation` 等字段沿用原义。
- `width` / `height` 是**模型实际看到的那张图**（frame）的像素尺寸；`device_width` / `device_height` 是设备像素尺寸。`width` / `height` 的名称不变，但阶段 2 起不再一定是设备尺寸。
- `coordinate_space` 是这张图对应视图的坐标空间：pi 模式下是 `image_px` 或 `norm1000`；独立使用 MCP 时是 `device_px`。`coordinate_space_source` 是空间解析来源（`builtin` / `config` / `fallback`），`model` 是解析时使用的模型 id。
- 坐标校验、`gui_tree` 的 bounds 和动作回执里的 `action` 坐标都按这个 view 计算；旧 observation 不能在新模型的空间下执行。

## `actions.jsonl`

一行是一次 `mcp__phone__gui_action`（或 `mcp__phone__adb_shell`）。pi 模式下 `gui_action` 行由 extension 在模型视图层写完整记录；独立使用 MCP 时由 MCP 写设备像素的版本。

```json
{ "id": "…", "time": "…", "expectation": "打开系统设置首页",
  "execution_status": "adb_completed", "observation_status": "captured", "effect_status": "unverified",
  "action": { "type": "click", "coordinate": [450, 1000] },
  "previous_observation_id": "obs-1", "observation_id": "obs-2",
  "previous_expectation": "打开系统设置首页",
  "width": 900, "height": 2000, "device_width": 1080, "device_height": 2400,
  "coordinate_space": "image_px", "coordinate_space_source": "builtin", "model": "…",
  "activity": "com.android.settings/.Settings", "task_depth": 1, "screen_change": 0.992,
  "source": {
    "observation_id": "obs-1", "width": 900, "height": 2000,
    "device_width": 1080, "device_height": 2400,
    "coordinate_space": "image_px", "model": "…"
  },
  "mapped": { "coordinate": [540, 1200] } }
```

- `execution_status`：`adb_completed` 命令执行了；`adb_failed` 失败；`unknown` 超时，不确定有没有执行。它不表示动作达到了目的，`effect_status` 永远是 `unverified`。
- `previous_observation_id` / `observation_id` 对应 `screenshots/` 里动作前后的两张截图。`screen_change` 是前后两张图的像素差异比例。
- `width` / `height` 是动作后那张截图在模型视图里的像素尺寸（`frame`），`device_width` / `device_height` 是设备像素尺寸；`coordinate_space` 是动作后视图的坐标空间（`image_px` 或 `norm1000`），`coordinate_space_source` 是解析来源（`builtin` / `config` / `fallback`），`model` 是解析空间时使用的模型 id。
- `action` 里保存模型发出的原始参数和原始坐标；`mapped` 是换算后的设备像素。`swipe` 的 `mapped` 用 `start` / `end` 两个键。原始坐标的空间由 `source.coordinate_space` 声明，动作依据的是 `source` 那一帧的尺寸。真正发给 MCP 的动作即使执行失败也会记录 `source` / `mapped`；被 extension 校验拦截、没有执行的请求不写动作行。
- 动作坐标必须是整数且在当前空间范围内；非整数、越界会被拒绝，不执行。`image_px` 是当前 frame 的像素，`norm1000` 是 0..1000 的归一化坐标。
- 阶段 1（0.1.2）的旧记录没有 `source`、`device_width` / `device_height` 和 `mapped`。读取旧记录时按其中的 `coordinate_space: "norm1000"` 解释 `action` 里的原始点；无法仅从记录还原当时的精确设备落点。
- 独立使用 MCP（没有 pi extension）时，observation 的 `coordinate_space` 是 `device_px`，`action` 和 `mapped` 的坐标都是设备像素，没有模型视图层字段。
- `mcp__phone__adb_shell` 的行只有 `action: {"type": "adb_shell", "command": "…"}` 和 `exit_code`。

## 清理

程序不自动清理，实例目录会一直增长（截图占空间最多）。需要清理时由外部程序做，可以参考的顺序：

1. 只动数据流文件已经被下游读完、并且已经结束的实例。
2. 先删 `screenshots/`：它只用于事后排查。
3. `capture.jsonl`、`records.jsonl`、`instance.json` 按自己的保留要求处理。
4. 任务开了已采清单（`task.md` 里的 `visited`）时，程序会读最近若干天的 `records.jsonl`；清理比这个范围更早的实例不影响去重。
