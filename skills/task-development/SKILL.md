---
name: task-development
description: 在 pi-phone 工作区里开发采集任务的做法：定手机和目标 app、写 task prompt（遍历路径、结束条件、限制）、接抓包并挑出要入库的 API、写屏幕提取的记录模板、另起一个 pi 进程试跑验证。初始化工作区（/phone-init）、新建或修改 tasks/<任务>/task.md、写 apps/<app>/hook.js 和 capture.json、调试抓包、试跑任务时使用。
---

# 开发采集任务

一个 pi-phone 工作区对应一个目标 app。开发的产出都是工作区里的文件，由你（开发会话里的 agent）和开发者一起写出来：

| 文件 | 内容 | 什么时候要 |
|---|---|---|
| `phone.workspace.json` | 目标 app、手机策略 | 总是 |
| `tasks/<任务>/task.md` | task prompt：要收集什么、遍历路径、结束条件、限制 | 总是 |
| `tasks/<任务>/assets/` | task prompt 里引用的参考图 | 可选 |
| `tasks/<任务>/records.template.json` | 屏幕提取要产出的记录 | 只在做屏幕提取时 |
| `apps/<app>/capture.json` | 目标 app 的包名、要入库的 API 清单 | 抓包，或想用别名打开 app 时 |
| `apps/<app>/hook.js` | 加载进目标 app 的 Frida 脚本 | 只在抓包时 |
| `apps/<app>/cleaning.md` | 探索出的清洗规则，交给下游 | 只在抓包时 |

开发分五个部分：**开头**（定基础选项）、**遍历**、**抓包**（可选）、**屏幕提取**（可选）、**验证**。抓包和屏幕提取互相独立，一个任务可以只有其中一个、两个都有，或者都没有。

几条贯穿始终的规矩：

- **手机的 adb serial 和手机号不经过你。** 手机只用 `mcp__phone__device_list` 里的名字（`phone-1` 这样的 label）称呼。不要用 `adb devices` 去查 serial，不要读设备注册表文件的内容，不要问开发者手机号。
- 每一步先把现状摆给开发者看，由他确认或修改；不要替他默默决定。
- 在真机上摸索时只看公开内容，不点赞、不关注、不评论、不发私信，不清 app 数据，除非开发者明确要求。
- 文档和提示词里一律写完整的工具名（`mcp__phone__gui_action`，不是 `gui_action`）。

## 一、开头：定基础选项

`/phone-init` 会把当前目录初始化成工作区并把这份清单交给你。已经初始化过的工作区也可以再走一遍，带着现有的值补上缺的。

1. **选手机。** `mcp__phone__device_list` 列出手机池，开发者选一台，`mcp__phone__device_bind({"phone": "<名字>"})` 绑定。绑定就是加锁，别的会话用不了它。
2. **账号状态。** 请开发者确认目标 app 已经登录。手机号、SIM 卡、账号信息由开发者自己填进设备注册表：你只把 `mcp__phone__device_list` 返回的 `registry_file` 路径告诉他。
3. **抓包状态。** 按 [capture.md](capture.md) 的"探查和安装""登记"两节查这台手机能不能抓包，把结果登记进设备注册表。不能抓或者不想抓时跳过，抓包是可选的。
4. **目标 app。** 用 `mcp__phone__adb_shell({"command": "pm list packages -3"})` 列出手机上装的第三方 app，开发者选一个。起一个简短的别名（小写字母和数字，例如 `forum`），写 `apps/<别名>/capture.json`：`{"package": "<包名>"}`，再把别名写进 `phone.workspace.json` 的 `app`。
5. **手机策略。** 写进 `phone.workspace.json`：
   - `capture`：`true` 表示这个工作区自动选手机时只选登记了能抓包的，并且任务启动时自动接抓包。
   - `device`：固定用某一台时写它的名字；任意一台都行就不写。
6. **任务的基本要素。** 逐项问开发者，见下面"二"和"四"。

`phone.workspace.json` 的全部内容就是这三项，都可以不写：

```json
{ "app": "forum", "capture": true, "device": "phone-1" }
```

## 二、遍历：写 task prompt

先自己在手机上把路走一遍（`mcp__phone__gui_action` 的 `open` 打开 app，一步步操作），弄清楚要去的页面怎么到、列表怎么翻、什么时候算翻完，再动笔。走的过程中遇到的坑（弹窗、需要等加载、某个入口有两种样子）就是 task prompt 该写的东西。

### task prompt 写什么

| 要素 | 说明 |
|---|---|
| 要收集什么 | 目标内容是什么、在 app 的哪里 |
| 遍历路径 | 可选。怎么走到目标页面、怎么翻。模型自己能走对的部分不用写 |
| 结束条件 | **必须有。** 程序不设任何步数或时间上限，什么时候结束完全由 agent 按这一条判断 |
| 限制 | 不许做的事，例如不点赞、不关注、不评论 |

- 结束条件可以分层写：整个任务何时结束（只要今天的内容、最多多少篇、滑到底），单个页面何时离开（评论翻到底、连续几次滑动没有新内容）。
- 结束前要在手机上做的收尾（回到桌面、还原输入法）也写在结束条件里：程序退出时不替 agent 做这些。
- **不要在 task prompt 里提抓包。** 抓包由程序在后台做，模型不需要知道有没有。
- 屏幕提取的字段不写在正文里，写在记录模板里（见"四"）；提交的格式说明程序会自动附在 task prompt 后面。
- 写给另一个模型看：它没有你这次摸索的记忆。写清楚目的和判断依据，少写"第 3 步点坐标 (500, 300)"这种换个屏幕就失效的指令。

### `task.md` 的格式

```markdown
---
tools: [read, mcp__phone__gui_observe, mcp__phone__gui_action, mcp__phone__handoff, mcp__phone__record_append]
visited:
  field: post.title
  days: 7
  max: 100
---
# 要收集什么
……本次的搜索条件：{{参数}}

# 遍历路径
……

# 结束条件
……结束前按 Home 回到桌面。

# 限制
……
```

- `tools`（可选）：无人值守运行时保留的工具，其余全部隐藏。写模型看到的完整名字：pi 内置工具是裸名（`read`、`bash`、`edit`、`write` 等），手机控制程序的工具带 `mcp__phone__` 前缀。不写 `tools` 时所有工具都在。只在 print / json / RPC 模式下生效；TUI 里工具总是全的。
  - 一般任务够用的一组：`mcp__phone__gui_observe`、`mcp__phone__gui_action`、`mcp__phone__handoff`；做屏幕提取加 `mcp__phone__record_append`、`mcp__phone__gui_tree`、`read`。
  - 不给 `bash`、`mcp__phone__adb_shell`、`mcp__phone__device_*`，除非任务确实需要。
- `visited`（可选）：已采清单，见"四"。
- `{{参数}}`：启动时的第一条输入整段替换到这里。一个任务只有这一个参数；需要几个值时，让第一条输入本身写清楚（例如"关键词：露营；最多 20 篇"）。
- 参考图：正文里用 `![说明](assets/xxx.png)` 引用，路径相对任务目录，只认本地的 PNG / JPEG，必须放在任务目录里面。引用到的图在运行开始时发给模型。

### 任务怎么被选中

- print / json / RPC 模式是"运行"：工作区里只有一个任务时自动用它；有多个时必须带 `--task tasks/<任务>/task.md`，否则这次运行没有 task prompt。
- TUI 是"开发"：不带 `--task` 就不装载任务。
- 运行开始时 `task.md`、记录模板和参考图会被复制进实例目录（`tasks/<任务>/runs/<时间>-<编号>/`）。所以改了 `task.md` 要重新启动一次运行才生效；带着旧会话继续的运行用的还是当时那一份。

## 三、抓包（可选）

抓包 = 把 `apps/<app>/hook.js` 用 Frida 加载进目标 app，app 的接口响应原样写进实例目录。全过程见 [capture.md](capture.md)：

1. 探查手机能不能抓包，补齐缺的条件，登记进设备注册表。
2. 写 `apps/<app>/hook.js`（约定和示例都在 capture.md，示例脚本是 [hook-okhttp.js](hook-okhttp.js)）。
3. 在开发会话里用 `mcp__phone__capture_start` 接上，边操作 app 边用 `mcp__phone__capture_status` / `mcp__phone__capture_list` / `mcp__phone__capture_get` 看全量流量，找出携带目标数据的接口。
4. 把要入库的接口写进 `apps/<app>/capture.json` 的 `apis`。
5. 把响应的结构、怎么从里面取出目标数据写进 `apps/<app>/cleaning.md`，交给下游。
6. 定 `phone.workspace.json` 的 `capture` 要不要设成 `true`。

## 四、屏幕提取（可选）

屏幕提取 = 模型从屏幕上读出内容，用 `mcp__phone__record_append` 一条条提交，写进实例目录的 `records.jsonl`。抓包拿不到、或者没有抓包条件时才需要；它慢，而且读错的可能比抓包大。

### `records.template.json`

最外层的 key 是记录类型，下面是这种记录的结构；value 写"这个位置该填什么"的说明，会原样给模型看：

```json
{
  "post": {
    "title": "帖子标题，屏幕上的原文",
    "author": "作者昵称",
    "likes": "点赞数，照屏幕上的写法，例如 1.2万",
    "tags": ["正文里的话题标签，不带 #"]
  },
  "comment": {
    "post_title": "所属帖子的标题",
    "author": "评论者昵称",
    "text": "评论正文"
  }
}
```

- 程序只校验结构：key 必须和模板完全一致，不能增减；任何位置都可以填 `null`；模板是数组的位置必须给数组，数组里每一项按模板数组的第一项校验。内容对不对不校验。
- 只留真正需要的字段。每多一个字段，模型每条记录就多一处可能读错或要多走几步才能看到。
- 需要多步才能拿到的字段（例如点分享再取链接）在 task prompt 的遍历路径里写清楚怎么拿。
- 有了这个文件，运行时才有 `mcp__phone__record_append` 这个工具；`tools` 里也要列上它。
- 提交的通用规则在 `record-submission` 这个 skill 里，task prompt 不用重复。

### 已采清单（去重）

`task.md` 的 `visited` 打开后，每一轮模型都会看到"最近 N 天这个工作区已经提交过的某个字段的值"，task prompt 里写明"清单里出现过的跳过"即可。

- `field`：`<记录类型>.<字段>`，例如 `post.title`。只支持记录最外层的字段；多个字段用逗号分隔，例如 `job.title, job.company, job.salary`，且必须同属一种记录类型。
- 单个字段容易重名（同名岗位跨公司、同一公司多个同名岗位）时，用多个字段组合。清单每行是这些字段按声明顺序用 `|` 拼成的值；字段缺失的记录不会进清单。task prompt 里要按组合值写清怎么对照。
- `days`：只取最近多少天之内的，默认 7。
- `max`：最多多少项，超出时留最近的，默认 200。
- 清单来自这个工作区所有任务的 `runs/*/records.jsonl`。没有屏幕提取就没有这份清单。

## 五、验证

task prompt 写完、抓包接好之后，**另起一个 pi 进程**按无人值守的方式跑一遍。只在开发会话里自己走通不算数：开发会话里工具是全的、没有装载 task prompt，和真正运行时不一样。

要确认两件事：task prompt 是否让模型按预期走完并正确结束；数据（`capture.jsonl` / `records.jsonl`）是否抓到并存下了。

### 手机

开发会话自己绑着一台手机。先看 `mcp__phone__device_list`：

- 有别的空闲手机，而且工作区没有用 `device` 指定手机：直接启动，试跑进程会自己选到另一台。
- 没有别的空闲手机，或者工作区指定的就是你绑着的这台：先 `mcp__phone__device_unbind`，再启动试跑；试跑结束后 `mcp__phone__device_bind` 绑回来。

### 启动

用 `bash` 在工作区目录下启动：

```bash
mkdir -p .pi-phone/trials
pi --mode json --task tasks/<任务>/task.md -p "<第一条输入>" < /dev/null > .pi-phone/trials/<名字>.jsonl 2> .pi-phone/trials/<名字>.err
```

- **必须带模式参数**（`--mode json` 或 `-p`）。输入输出不是终端又没带模式参数时，pi 会不声不响地按 print 模式跑。
- **必须把标准输入关掉**（`< /dev/null`）。这两种模式会先把标准输入读到结束才开始干活，开着就一直等。
- 在工作区目录下启动，不要 `cd` 到别处。
- 要指定模型时加 `--model <provider>/<模型>`；不加就用 pi 的默认模型。
- `--phone <名字>` 可以点名用哪台手机，`--phone none` 不绑手机。
- pi 的 `bash` 工具默认没有超时，试跑多久它就等多久。任务长的时候给 `bash` 一个够用的 `timeout`（单位是秒）。
- 没有 task prompt 里的 `{{参数}}` 时，第一条输入写"开始"之类的一句话即可。

### 看结果

**不要看退出码**：pi 正常退出只说明进程没崩，不说明任务做成了。

1. 输出文件的第一行是会话头，里面有会话 `id`。实例目录记在 `.pi-phone/sessions/<id>.json` 的 `instance_dir` 里。
2. 过程摘要：`node <本 skill 目录>/scripts/json-summary.mjs .pi-phone/trials/<名字>.jsonl`，按顺序列出每条消息的角色、文字开头和工具调用，能看出模型每一步做了什么、最后说了什么。
3. 实例目录里：

   | 文件 | 看什么 |
   |---|---|
   | `instance.json` | `processes[].steps`：选手机、输入法、回桌面、抓包、首帧各一步，哪一步 `failed` 及原因；`needs_operator` 是否为真 |
   | `actions.jsonl` | 一行一个动作，`expectation` 连起来就是模型走的路；动作数是否合理，有没有原地打转 |
   | `records.jsonl` | 条数；抽几条对照 `screenshots/` 里的截图看内容对不对、有没有编造、有没有重复 |
   | `capture.jsonl` | 条数；各接口是否都有；`response.body_state` 是否是 `complete` |
   | `capture-events.jsonl` | 有没有 `detached`（中途断开，到下一个 `attached` 之前的数据缺失；后面没有 `attached` 就是一直没接回来）、`hook_error`、`hook_warning` |
   | `handoffs.jsonl` | 模型有没有请求人工接管，原因是什么 |
   | `.pi-phone/trials/<名字>.err` | extension 在启动时报的问题 |

4. 对照 task prompt：结束条件是否按写的触发；收尾有没有做；限制有没有被违反。

发现问题就改 `task.md`（或 hook、`capture.json`）再跑一遍。模型没按 task prompt 走时，先想这句话换一个没有上下文的人读会不会误解，再改写法；不要靠加粗、加"务必"来压。

试跑中模型调用了 `mcp__phone__handoff`（例如遇到登录页）时，请开发者在手机上处理，然后带着原会话继续：会话文件的完整路径在 `instance.json` 的 `session_file` 里。

```bash
pi --mode json --session "<会话文件的完整路径>" -p "已处理完，继续" < /dev/null > .pi-phone/trials/<名字>-2.jsonl 2> .pi-phone/trials/<名字>-2.err
```

继续时用的是同一个实例目录和同一台手机；要带上和上一轮相同的 `--model`（上一轮指定过的话）。
