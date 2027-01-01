# 变更记录 · dsh-sixlayer-memory（六层记忆底座）

## 2.21.4 — 2027-01-01

主题：**月度维护：适配宿主 0.4.x 的 `assistant/message` 新载荷（正文在 `data.message.content`）**。

### 修复

- `lib/memory/lifecycle.js`：`turn/end` 解析助手回复时优先读 `ev.data.message.content`（0.4.0-rc.2 的 `assistant/message` 载荷是 `{turn, step, message, stream, usage}`），读不到再回退旧的 `ev.data.content`；
  修复 0.4.0-rc.2 下 `onReply` 永远拿不到回复文本、语音对话不念回答的问题
- `tools/p25.mjs`：补 2 项断言（28 → 30）——新载荷 `data.message.content` 能读到回复、旧载荷 `data.content` 仍兼容

### 回归

- preflight 10/10（G6/G8/G10 为等价复现：38 个工具 / 库 v9 ≤ 代码 v9 / 客户端 id 正确且 apply✓）
- 46 个套件全绿（`node tools/verify-all.mjs` → VERIFY OK — 46 个套件全过）

---

## 2.21.3 — 2026-12-29

主题：**放宽 `engines.dsh` 上限，支持当前宿主 0.4.0-rc.1**。

### 阻塞项（第五轮复审）

- `package.json` 的 `engines.dsh` 从 `>=0.2.0-rc.1 <0.4.0-0` 改为 `>=0.2.0-rc.1 <0.5.0-0`
  - 当前 npm `@deepseek-ai/dsh` 的 `latest` 已是 **0.4.0-rc.1**，旧区间用 `includePrerelease` 判定为 false，宿主会以为不兼容拒绝安装

### 顺手改的文档与小问题

- README / DETAIL 补充：默认数据目录 `~/.dsh/memory-core-data`（自定义 `DSH_HOME` 时仍在默认位置，除非 `dataDir`/`DSH_MEMORY_DATA_DIR`）；`asr` 模式没配 `asr.apiKey` 时复用宿主 `DEEPSEEK_API_KEY`
- `tools/p1.mjs` 的"真实库迁移"用例不再写死作者本机路径：改读 `DSH_MEMORY_LEGACY_DB` 或 `$DSH_HOME/memory-core-data/db/memory.db`（不存在就跳过）
- CHANGELOG 2.21.2 里 p43 新增断言数更正为 10 项（46 → 56）

### 回归

- 全量 46 个套件全绿（正常 + 隔离 DSH_HOME）

---

## 2.21.2 — 2026-12-20

主题：**第四轮复审的 1 个阻塞项 + 几条建议**。

### 阻塞项

- **卸载入口漏过 `isSafeSpec`**（`lib/parts/installer.js`）：`uninstallPart` 只做了 trim 与自身/内置前缀判断，
  `name='pkg&calc'` 会原样传给 `cmd.exe /c … remove pkg&calc`（`&` 被当命令分隔符）。
  - 新增 `isSafeNpmName()`：整串锚定 npm 包名（`pkg` / `@scope/pkg`，不接受版本号、URL、空白与 shell 元字符）
  - `uninstallPart` 在动 profile 之前先过 `isSafeNpmName(target)`
  - `installPart` 里由 `npmName@latest` 拼出的 `effective` 再补一次 `isSafeSpec` 兜底
  - p43 增加 10 项（46 → 56）：合法/非法包名、卸载拒绝 `pkg&calc` / `pkg;calc`、被拒时不改 bundles

### 非阻塞（一起修了）

- `tools/p38.mjs` 导入改为 `./keys.mjs`（之前写死 `../../dsh-memory-core/tools/keys.mjs`，npm 包里跑会 ERR_MODULE_NOT_FOUND）
- `tools/p31.mjs` / `tools/p32.mjs`：PowerShell 合成的真机测试只在 win32 跑，非 Windows 跳过；p32 的"本地保底"测试改用 `node -e` 不依赖 powershell
- `locale/zh.json` / `locale/en.json` / 市场文案：把默认开启的 edge-tts 与"可选通道"措辞分开，补「可在面板关闭」「5 分钟窗口」；
  文档补一句：本地流式识别需另装 `sherpa-onnx-node` 运行时（`mem_setup` 只下模型），语音朗读依赖 `dsh-pet` 的 `@andresaya/edge-tts`

### 回归

- 全量 46 个套件全绿（正常 + 隔离 DSH_HOME）；`p43` 现 56 项

---

## 2.21.1 — 2026-12-19

主题：**第二轮复审的 3 个阻塞项 + 2 条建议**。

### 阻塞项

1. **零件安装器规格校验可绕过（Windows 命令注入面）**：`isSafeSpec` 的 `github:` / `https?://` 分支没有结尾锚点，
   `https://example.com/x&calc` 能通过并送进 `cmd.exe /c`。改为整串锚定白名单：
   - `github:<owner>/<repo>`：两段各自字符集受限
   - `http(s)://`：`new URL()` 解析，拒绝账号密码/非法主机名
   - npm 包名（可带 `@scope/` 与 `@version`）：`^(@scope/)?name(@version)?$`
   - 统一拒绝空白、控制字符与 shell 元字符（`& | ^ % < > " ' \` $ ( ) ! ; * \ ~`）以及 `..`
2. **OneBot QQ 桥默认开启**：`lib/memory/qq.js` 的 `this.config.enabled !== false` 配合默认 `wsUrl=ws://127.0.0.1:3001`，
   空配置一启动就持续重连本机 3001。改为 `=== true`（与 `lib/index.js` 的说明一致）。
3. **联网/写盘披露仍不完整**：`community.json` 中英文描述、`locale/zh.json`、`locale/en.json`、README、DETAIL
   补上：内置零件安装器（访问 GitHub/npm 并调用 `dsh plugin add/remove` 改写 profile）、
   **默认开启的 edge-tts 在线语音回复**、双向的 QQ 机器人桥；README/DETAIL 的通道表加了「默认」列，
   删掉「默认零外部依赖，数据不出本机」的说法。

### 非阻塞建议（也修了）

- `ulid()` 80bit 随机溢出顺延到下一毫秒时，编码用 `lastTime` 而不是原来的 `time`
- `setup.js` 的 `sha256Of` 改为 1MB 流式读取，不再把 ~239MB 模型一次读进内存

### 回归

- 新增 `p43`（46 项）：规格白名单 22 个合法/非法样例、QQ 桥空配置不启用（含 `'yes'` 与空 wsUrl）、
  ulid 同毫秒 3000 个唯一且递增、SHA 校验通过跳过下载、locale 与市场文案披露检查
- 全量 **46 个套件全绿**

---

## 2.21.0 — 2026-12-16

主题：**按市场 PR #290 复审意见修完阻塞项**。

### 1. ULID 主键碰撞（`lib/memory/util.js`）

旧 `ulid()` 把 10 字节随机编码成 20 字符再 `slice(0,26)`，正好切掉单调计数器尾部，
且用 `=== 31` 判进位对 0..255 的字节是错的 → 同毫秒连续写入必撞 `UNIQUE constraint failed: records.record_id`。
重写为标准的 48bit 时间（10 字符）+ 80bit 随机（16 字符），同毫秒对整个 80 位随机数做 BigInt +1。
顺带修了 Windows 跨进程写审计的两个竞争：`lock()` 把 `EPERM/EBUSY/EACCES/ENOENT` 也当"被占用"重试；
`writeJson()` 的 rename 遇 `EPERM/EBUSY` 退避重试。

### 2. 清理硬编码本机路径

- `notify.js`：删掉 `CONFIG_PATH = 'D:/001/...'`；配置路径/outbox 目录改为跟着 `dataDir` 走
  （`notifyConfigPath(dataDir)` / `outboxDir(dataDir)`）；`sendReport(msg, { dataDir })` 不再有默认盘符，
  没有 `dataDir`/`outboxDir` 时拒绝落盘（不会在当前工作目录造出 `D:/...`）
- `parts/installer.js`：`dsh` CLI 动态解析（`DSH_CLI` → 安装目录推断 → `%APPDATA%/npm/dsh.cmd` → PATH）
- `service-plugin.js` / `probe-plugin.js`：默认 dataDir 改为 `DSH_MEMORY_DATA_DIR` / `$DSH_HOME/memory-core-data`
- `tools.js` 情绪报告落盘：用 `store.dataDir`，不再回落作者盘符
- `tools/validate-tools.mjs`：去掉对 `D:/001/.../vendor/.../json-schema.js` 的导入，改用自带的 JSON-schema 校验
- 其余开发脚本默认路径改为环境变量 / tmpdir

### 3. 安全边界收口

- **回落路由围栏（`lib/memory/rpc-guard.js`）**：`webServer.register('/memory-core')` 现在要求
  回环 `remoteAddress`、回环 `Host`（防 DNS rebinding）、`Sec-Fetch-Site` 只允许 same-origin/same-site/none、
  `Origin` 同源、`content-type` 必须 JSON（缺省放行本机脚本）；请求体上限 1 MB
- **本地识别去 shell**：`transcribeLocal` 不再 `{ shell: true }` 拼 `"${file}"`，改为 `splitCommand()` 拆 argv 直接 spawn；
  输出按 UTF-8 严格解码、失败退回 GBK（不依赖 `chcp`）
- **QQ fail-closed**：`allowedOpenids` 为空时拒绝所有消息（原来空 = 放行所有人），并记一次告警
- **模型下载校验**：`downloadModel` 每个文件校验**字节数 + SHA-256**（并修正了流式模型之前记错的字节数）；
  校验失败会删掉坏文件

### 4. 商店文案如实披露

README / DETAIL / 市场条目写明会联网的通道（云端 ASR、hf-mirror 下载、零件安装、SMTP/飞书、QQ、edge-tts）
以及 Windows 独占的语音/截图/补装依赖。

### 5. 隔离环境测试

新增/修改：`p3`（outbox 写临时 dataDir，报告文件改为可选校验）、`p8`（没有真实旧库时开新库）、
`p14`（QQ 白名单显式配置）、`p32`/`p35`/`p38`/`p41`（机器相关条件缺失时跳过而不判红）、`p29`（子进程 stderr 进断言输出）。
隔离 `$DSH_HOME` 下 `verify-all.mjs` 全绿。

新增 `p42`（32 项）：回环判断、围栏各分支、请求体上限、argv 拆分、QQ fail-closed、下载哈希校验。

---

## 2.20.1 — 2026-12-13

### 文档

- **README 顶部加醒目提示**：市场里的版本可能滞后（索引靠人工合并 PR），
  要装最新版请直接用 `dsh plugin add dsh-sixlayer-memory`（走 npm，永远最新）
- 新增 `docs/推广发布包.md`：B站 / 小红书 / 抖音三套现成文案
  （标题备选、封面字、简介、时间轴、分镜脚本、置顶评论、发布节奏）

> 为什么写：PR #290 从 12-03 挂到现在还没合并，而同类 bump PR 47 小时就合了。
> 与其等，不如让看 README 的人绕开市场直接装。

---

## 2.20.0 — 2026-12-13

主题：**为 DSH 0.3 做好准备，让不兼容看得见。**

### 背景

```
@deepseek-ai/dsh  dist-tags
  next   = 0.3.0-rc.1     ← 已有 RC
  latest = 0.2.2-rc.5     ← 本机在跑这个
```

而我们的 `engines.dsh` 是 `>=0.2.0-rc.1 <0.3.0-0`——**0.3 一发布就会被挡住装不上**。

### 做了什么

1. **engines 放开到 `<0.4.0-0`**：版本号是死门槛，不该替用户决定能不能装。
2. **宿主能力自检（`lib/memory/compat.js`）**：把"插件依赖的宿主形状"逐个探一遍——
   `ctx.effect` / `ctx.provide` / `ctx.on` / `webServer.register` / `connection.call` /
   `commands.register` / `petApi7340` / 消息构造器。
   - 启动时写一条 diag：`compat: 宿主能力齐全（8 项）` 或 `compat: 缺：webServer`
   - 核心项缺失 → `ok=false`；可选服务（connection/commands/pet/llm）缺失只记不判死
   - `mem_setup` 的体检把宿主项一起列出来（面板"环境体检"也能看到）
   - `ctx.get` 抛异常也不会把插件带崩
3. **兼容性依据**：看 0.3.0-rc.1 的文档，`agent.followup(content)`、`session/event`、
   `ctx.get/provide`、`webserver` 层都还在；所以先放开 + 探针，等真跑在 0.3 上再按 diag 修。

### 回归

- 新增 `p41`（14 项）：完整 ctx、缺核心项点名、可选项不判死、`ctx.get` 抛异常不崩、
  engines 放开、体检合体
- 全量 **44 个套件全绿**

---

## 2.19.0 — 2026-12-06

主题：**给语音立一把尺子**，顺手把面板补完整。

### 新增：ASR 评测（`tools/asr-eval.mjs` + `tests/asr-set.json`）

方案里写的"第 0 步：先立一把尺子"，现在有了：

```
node tools/asr-eval.mjs
```

- 20 句固定句子（含「后室」热词场景、英文混排「SQLite」、日常指令）
- 每句测两个引擎，算**字错率（CER）**
- 没给录音的句子用系统 TTS 合成——干净音，数字偏乐观，但能稳定反映**引擎之间的相对差距**
- 想测真实水平：把录音路径填进 `wav` 字段，脚本优先用真人音频

**首测结果（合成音，20 句）**

| 引擎 | 平均 CER |
|---|---|
| 流式 zipformer-14M | **6.1%** |
| SenseVoice 终稿 | **2.3%** |

终稿比流式准约 2.6 倍——双通道那 200ms 延迟花得值。典型差距：

```
s17 这段话帮我翻译成英文
  流式：只有段话帮我翻译成英文   CER 20.0%
  终稿：这段话帮我翻译成英文。   CER  0.0%

s20 记住我只用 SQLite 不用别的数据库
  流式：记住我只用不用别的数据库            CER 33.3%
  终稿：记住，我只用SQ light，不用别的数据库。  CER 22.2%
```

### 面板补完

- **回答朗读开关**：面板一键开/关，落 `meta/tts.json`（重启后仍生效）
- **上次识别**：面板直接显示「上次：xxx（投递方式）」
- 五颗按钮：开始看屏 / 停止看屏 / 停止朗读 / 朗读开关 / 环境体检

### 一致性修复

- **两条识别路径共用同一套热词纠错**：之前只有本地流式路径纠错，云端 `asr` 路径漏了
- `docs/DETAIL.zh.md` 补上 `mem_setup`

### 回归

- 新增 `p40`（14 项）：CER 算法（一致/标点/单字/全错/插入/删除/空值/值域）+ 句子集完整性
- 全量 **43 个套件全绿**

---

## 2.18.0 — 2026-12-06

主题：**面板里能看见语音、能动手**。

### 新增：语音面板

记忆面板加了「语音」页签，不用再靠对话问状态：

- **状态一屏看完**：版本、热键（跟我说 / 跟桌宠说）、正在念与否、终稿模型是否就绪、热词数、
  看屏是否开着（攒了几帧、覆盖多少秒）
- **按钮**：开始看屏 / 停止看屏 / 停止朗读 / 环境体检
- **体检结果**：逐项 ✓/✗，缺什么直接给修法（跟 `mem_setup` 同一份数据）
- **热词词典**：输入框加词、点标签删词，和 `mem_terms` 共用 `meta/terms.json`

### 新增宿主端点

`voice/status`、`voice/watch`、`voice/stop-speech`、`terms/list`、`terms/add`、`terms/remove`、`setup/check`

### 回归

- 新增 `p39`（18 项）：**面板与宿主端点契约**（面板调用的每个端点宿主都必须实现，
  这次 32 个全对上，缺一个就报出名字）、语音面板关键端点、词表增删与纠错、体检数据结构
- 全量 **42 个套件全绿**

---

## 2.17.0 — 2026-12-06

主题：**密钥防护 + 装完就能用**。

### 密钥防护（`tools/keys.mjs`）

三条规则，写死在工具里：

1. **只有它读密钥文件**：其他脚本一律 `readKeys()`，不再各自读文件
2. **永不打印**：`describe()` 只报"有没有、多长、后两位"，值不出现
3. **输出兜底打码**：`redact()` 把已知 token 换成 `***`，还能认出"长得像 token"的未知串；
   `installRedaction()` 直接把 `console.error` 包一层打码

`push-via-api.mjs` 已改用它：没有 `GITHUB_TOKEN` 环境变量时自动从密钥文件取，**实测可用**。

### 装完就能用（`mem_setup`，第 38 个工具）

之前新机器装完插件语音是用不了的（模型不随包发布），得手工找模型。

- `mem_setup({ action: 'check' })`：逐项检查 ffmpeg / sherpa 运行时 / 流式模型 / 终稿模型
- `mem_setup({ action: 'install', what: 'all' })`：缺什么装什么
  - 断点续传（`curl -C -`）+ **大小校验**（对不上就重下）
  - 流式 53MB / SenseVoice 228MB
- `mem_voice` 状态里也能看到终稿模型是否就绪

### 回归

- 新增 `p38`（18 项）：体检逐项、模型清单、目标目录、续传跳过、密钥识别、`describe` 不含令牌、打码
- `verify-all` 对依赖网络/大模型加载的套件（p32/p37/p35）**失败后重跑一次**再定性，避免网络抖动被当成回归
- 全量 **41 个套件全绿**

---

## 2.16.0 — 2026-12-06

主题：**双通道识别**——边说边出字用小的，松手后用大的重解一遍。

### 新增

- **终稿识别（SenseVoice 整段重解）**：`lib/memory/final-asr.js`
  - 录音时同一路音频**同时**吐给 stdout（流式解码）和 wav 文件（`ffmpeg` 双输出，实测可行）
  - 松手后先用流式结果，再用 SenseVoice 把整段 wav 重解一遍，**用终稿替换流式结果**
  - 模型：`sensevoice`（zh/en/ja/ko/**yue**，int8 228MB），装在 `~/.dsh/memory-core/models/`
  - 首次解码 1.5s（含加载），之后 3.8 秒音频约 **200ms**
  - 没装模型 / 模型被截断（<200MB）时自动跳过，退回纯流式结果，不影响使用
- **粤语**：SenseVoice 原生支持，模型里自带；语言自动识别（`language: 'auto'`）
- 配置 `asr.final: 'stream'` 可关掉终稿；`mem_voice` 状态里会显示终稿是否可用

### 实测对比（同一句 3.79 秒音频）

| 引擎 | 结果 | 耗时 |
|---|---|---|
| 流式 zipformer-14M | 帮我看一下**后世**第三关怎么走 | ~100ms（增量） |
| SenseVoice 终稿 | 帮我看一下**后市**第三关怎么走 | 200ms |
| **加热词词典后** | 帮我看一下**后室**第三关怎么走 | — |

两个引擎都错在不同的同音字上，**真正修好它的是热词层**；终稿的价值在于
「更长句子的整体准确率」和「粤语」。

### 回归

- 新增 `p37`（9 项）：无模型时优雅降级、截断模型识别、真实解码、耗时上限
- 全量 **40 个套件全绿**

---

## 2.15.0 — 2026-12-06

主题：**上架素材补齐**——详情页之前只有一行图，等于没写。

### 文档

- **`docs/DETAIL.zh.md` 重写**：市场详情页（定位 / 解决什么 / 三个核心能力 / 快速开始 / 配置 /
  安全与隐私 / 兼容性 / FAQ）。之前这个文件只有一行预览图
- **`docs/DETAIL.md` 重写**：英文版，同结构
- **README 加"按住说话"章节**：两个热键、字幕条、开口打断、热词纠错、持续看屏、引擎切换
- 版本号与套件数对齐（39）

### 为什么现在补

市场详情页是这个插件的门面。功能做到 37 个工具、语音/看屏/桌宠全通，
但详情页还停留在"只有一张图"，等于把货藏在仓库里。

---

## 2.14.0 — 2026-12-06

主题：**开口就打断 + 热词纠错**（两条都做了）。

### 新增

- **开口即打断（barge-in）**：按下热键开始录音时，正在念的回答立刻闭嘴。
  参考 `dsh-talk` 的 `talk/interrupt` + `interruptEnabled`（"开始说话即停止播放"），
  我们不需要那套 Remote 端点，一个播放进程表 + `stopSpeech()` 就够。
  - `tts.js` 新增 `stopSpeech()` / `isSpeaking()`；ffplay 与 SoundPlayer 两条播放路径都登记
  - 实测：播放中 `isSpeaking=true` → 打断 1 路 → 立刻 false
- **热词纠错（`lib/memory/terms.js`）**：个人词典 + 等长窗口替换，
  `后世第三关 → 后室第三关`、`后世 → 后室`（同音），而 `后面 → 后室`、`市场 → 后室` **不会误改**：
  - 两个字长度的术语只认同音替换（内置同音字组：室/世/市/式…、后/候、关/观/官…）
  - 三到五个字容 1 个字差异，更长的容 2 个
  - 识别完自动纠错，`diag.log` 里留 `terms: 后世第三关→后室第三关`
- **`mem_terms` 工具**（第 37 个）：`list` / `add` / `remove`，词表存 `memory-data/meta/terms.json`

### 回归

- 新增 `p36`（18 项）：长词优先、同音替换、**不许误伤**（后面/市场/天气/英文）、空输入、
  词表增删去重、自定义词参与纠错
- 全量 **39 个套件全绿**，工具 37 个

---

## 2.13.0 — 2026-12-06

主题：**它一直在看屏幕**，不是"你截图给它看"。

### 新增

- **持续观看（`lib/memory/watch.js`）**：`ScreenWatcher` 每 2 秒截一帧（只落盘、**不调模型**，代价接近 0），
  滚动保留最近 15 张（约 30 秒）。提问时自动挑**最近 2 帧**一起发出去——
  模型看到的是"刚才这段画面"，能判断你在往哪走，而不是一张孤立快照。
  - 配置 `screen.intervalMs`（默认 2000）、`screen.keep`（默认 15）、`screen.frames`（提问时带几帧，默认 2）
- **`mem_screen` 工具**（第 36 个）：`on` / `off` / `status`
  ```
  mem_screen({ action: 'on' })   → 开始持续观看
  ```
- 没开持续观看时行为不变：仍按提问那一刻拍一张
- 桌宠对话（`Alt+C`）用最近一帧作附件

### 回归

- 新增 `p35`（17 项）：启停、滚动上限、时间跨度、`recent(n)` 正序与存在性、`recent(999)` 夹紧、
  停止后清空目录但保留统计、可重复启停
- 全量 **38 个套件全绿**，工具 36 个

---

## 2.12.2 — 2026-12-06

诊断增强：**`mem_voice` 现在会报出插件版本**，避免"改了但没重启"这类来回。

```
版本：2.12.2 · 录音：空闲 · 设备：（自动）
识别：https://api.deepseek.com（云端） / 本地保底未配
上次：「能看到我屏幕上面什么东西吗」（stream / pet）
桌宠回复：看不到啦，本鱼哪来的透视眼。
```

另外确认了一件事：**桌宠侧本身支持读图**（手工带 `attachment` 调它的接口，它准确说出了屏幕内容），
所以"看不到屏幕"只剩插件没重启、旧代码没带附件这一种可能。

---

## 2.12.1 — 2026-12-06

修「`Alt+V` 说完，字只是出现在输入框，没有发出去」。

### 根因

`02:45` 的日志：

```
stream: 切换失败 factory is not defined
```

重构 `deliverVoiceText` 时把 `factory` 改名成了 `dshFactory` + `buildUserMessage`，
但**条件判断里还留着 `&& factory`** → 抛 `ReferenceError` → 整条投递失败 → 回退到"粘到输入框"。
`toggleVoice`（DeepSeek 整段识别那条）也有同样的 null factory 问题。

### 修复

- 去掉残留的 `factory` 引用
- 两处投递都改用**兜底构造器**（`fallbackUserMessageWithContent`）：解析不到 dsh-llm 时也能投递

### 回归

- 全量 37 个套件全绿

---

## 2.12.0 — 2026-12-06

主题：**两个键都能看图**。

### 新增

- **桌宠也能看屏幕**：`dsh-pet` 的 chat 接口本来就支持 `attachment: { mediaType, data }`，
  现在 `Alt+C` 说完也会带一张当前屏幕截图，它能回「哇，是我自己在写代码呀！」
  - 截图失败只是不带图，消息照发
- `sendPetChat` 增加 `attachment` 参数；`screen.js` 增加 `toAttachment()`（pet 要的形状）

### 两个键现在的分工

| 键 | 谁回答 | 带截图 |
|---|---|---|
| `Alt+V` | 我（agent） | ✅ 直接看图 + 我能调工具、查记忆 |
| `Alt+C` | 桌宠（它的语气/表情） | ✅ 也能看图，但没有工具和跨会话记忆 |

### 回归

- 真机验证：带附件调用桌宠接口 → 它准确描述了屏幕内容
- 全量 37 个套件全绿

---

## 2.11.2 — 2026-12-06

修「按住说了话，松开没反应」。

### 根因

PTT 的"松开"事件被**重入保护**吞掉了：

```
按下 → 开始录音（要 200ms 左右，期间 busy=true）
松开 → 这时 busy 还是 true → 直接 return，停止请求被丢弃
     → 录音一直开着，直到下一次按下/松开
```

日志里能看到连续的 `stream: ffmpeg 退出 code=0` 但没有对应的识别结果，就是这个现象。

### 修复

- 把 `if (busy) return` 换成**串行队列**（`streamChain`）：`down` 跑完立刻跑 `up`，不再丢事件
- `toggleStreamNow` 的异常改成 `catch`（原来用 `finally` 复位 busy，队列化后不需要）

### 回归

- 全量 37 个套件全绿

---

## 2.11.1 — 2026-12-06

为"看屏幕"做的一次可见性改造：**失败时能拿到截图路径**。

- `mem_voice` 的 status 现在会打出上一次的**截图路径**和**桌宠回复**：
  ```
  上次：「这里该选左边还是右边」（stream / agent+shot）
  截图：D:\...\voice\shot-1796483.jpg
  ```
  这样一来，即使模型侧没收到图片，也能拿着路径直接看那一帧。
- 顺手修正 status 的返回结构（之前少了一个 return，状态工具会拿到 undefined）

---

## 2.11.0 — 2026-12-06

主题：**按住说话，松开就发**（不用按两下、不用等反馈）。

### 为什么之前"要长按两秒"

1. 旧逻辑是 **双击切换**：按一下开始、再按一下结束——用户按住不放时，Windows 连发按键被当成"结束"
2. 结束还有 **800ms 最短录音** 门槛，短了会被忽略，于是"松开没反应，只能再按一次"
3. 启动要等：首次按键要现加载识别模型（0.3–1s）+ 列麦克风设备（~1s）

### 新增

- **PTT（push-to-talk）模式，默认开启**：`hotkey-helper.ps1 -Mode ptt` 用
  `GetAsyncKeyState` 轮询（25ms），按下发 `DOWN`、松开发 `UP`
  - 按住 `Alt+V`/`Alt+C` 说话，**松手立刻识别并发送**
  - PTT 下跳过 800ms 最短录音门槛（`force`），短句也能发
- **反馈提前**：先响提示音 + 弹透明字幕条，再去开麦克风；字幕条标题改成「正在听…说完松开」
- **模型预热**：插件启动 3 秒后把识别器加载好，第一次按键不用等冷启动
- 双击模式仍保留：`config.hotkey.mode = 'toggle'`

### 回归

- `p31` 扩到 28 项：PTT 按下/松开两事件、顺序正确
- 全量 37 个套件全绿

---

## 2.10.1 — 2026-12-06

修「按 Alt+C 说完，桌宠没反应」。

### 根因

日志里写得很清楚：

```
pet-hotkey: 已注册 Alt+C（跟桌宠说话）
stream: ffmpeg 退出 code=0            ← 录音和识别都正常
pet: 发送失败 不知道 DSH 的地址       ← 卡在这
```

`DSH_WEB_URL` 只注入到了**终端会话**，宿主插件进程里没有，于是拼不出 `http://127.0.0.1:<port>`。

### 修复

- **自动发现 DSH 地址**（`discoverPetBaseUrl`）：
  1. 有 `DSH_WEB_URL` 就用它
  2. 否则查**本进程**在 127.0.0.1 上监听的端口（`netstat -ano -p tcp`），
     逐个探 `/dsh-pet-7340/state`，谁回 200 就是它
  3. 结果缓存，换端口时 `resetPetBaseUrl()` 清缓存
- 实测：pid 26476 监听 `3052, 9230` → 自动选中 `127.0.0.1:3052`，桌宠接口可用

### 回归

- `p33` 扩到 26 项：端口查询不抛错、环境变量优先且归一、找不到时返回空串
- 全量 37 个套件全绿

---

## 2.10.0 — 2026-12-06

主题：**按一个键直接跟桌宠说话**（不用点开它的聊天框）。

### 怎么找到路的

翻 dsh-pet 源码翻到了它的 HTTP 路由：

```
POST /dsh-pet-7340/chat?pet=<id>&surface=any   { text }
→ { ok, text, image? }
```

实测可用（`{"ok":true,"text":"嘿嘿，躺着摸鱼就是心情好～","image":"吃饱饱摸肚子"}`）。
另外它还注册了 `/chat` 斜杠命令，但那要经过聊天框，不适合热键。

### 新增

- **第二个全局热键 `Alt+C`**：按一下开始录音（同一套流式识别 + 透明字幕条），
  再按一下结束 → 文字**直接发给桌宠**，它当场回话（走它自己的音色和表情）
  - 配置 `pet.hotkeyKey`（默认 `Alt+C`）、`pet.hotkey`（false 可关）
  - 两个热键互不干扰：`Alt+V` 跟我说，`Alt+C` 跟桌宠说
- `sendPetChat()`：地址取 `DSH_WEB_URL`，超时 120s，失败只记 diag 不打断
- 语音开始的来源会被记住（`streamTarget`），结束时按来源决定发给谁

### 回归

- 真机验证：`sendPetChat` 拿到桌宠回复「你好你好～测试通过，本鱼在线。」
- 全量 37 个套件全绿

---

## 2.9.0 — 2026-12-06

主题：**桌宠也会记事**——聊到"以后……/记住……"这类约定，会进记忆库等你审。

### 新增

- **`createCapture`**：注册给 dsh-pet 的 `capture` 回调，它每轮对话后会把 `{ userText, replyText, ts }` 交过来。
  - **复用主链路的 `extractCandidates` 判据**，不另发明一套标准（否则两边松紧不一致）
  - 通道固定 `tool` → 过闸门公理 → **pending 待审**，绝不直接进 active
  - 只收"像长期约定"的句子（"记住：……我不超过十二点"），闲聊（"你太可爱了"）一条不写
  - 配置 `pet.capture`（默认开）；`enabled:false` 时完全静默
- lifecycle 的 `turn/end` 解析新增 `assistant/message`（为 2.8.0 的"念回答"和这里的捕获共用）

### 回归

- `p33` 扩到 23 项：capture 进待审 / 闲聊不写 / 计数准确 / enabled=false 静默
- 全量 **37 个套件全绿**

---

## 2.8.0 — 2026-12-06

主题：**用嘴问，用耳朵听**——语音问完，回答由桌宠的声音念出来。

### 新增

- **回答转语音**（`lib/memory/tts.js`）：用 dsh-pet 装的那份 `@andresaya/edge-tts`（同一引擎、同一批音色），
  **不需要任何 API key**：
  - `speakable()` 把 Markdown 洗成能念的句子：丢标题行、代码块、表格分隔行、强调标记；
    链接只念文字；超长在句号处截断加省略号
  - 播放链路：mp3 → 有 `ffplay` 就直接播，没有就转 wav 用 `SoundPlayer`（`ffplay` 缺失也能出声）
- **只念"语音问出来的那一轮"**：`turn/end` 里取助手最后一条回复；只有最近 5 分钟内发生过语音投递才念，
  打字聊天不会突然出声。配置 `tts.enabled`、`tts.voice`、`tts.windowMs`
- lifecycle 新增 `onReply` 回调（顺带把 `assistant/message` 也解析了，不只看 `user/message`）

### 回归

- 新增 `p34`（11 项）：标题/代码块/表格/列表/链接/强调清洗、句号处截断、空输入
- 真机验证：edge-tts 合成 → mp3 → wav → SoundPlayer 播放成功
- 全量 **37 个套件全绿**

---

## 2.7.0 — 2026-12-06

主题：**桌宠接上记忆**——它终于记得你的事了。

### 背景：dsh-pet 留了一个正式接口

翻了 dsh-pet 的源码，它提供 `petApi7340` 服务：

```js
ctx.provide("petApi7340", {
  memory: { register, list },   // 对话记忆提供者
  speech: { register, list },   // 语音识别提供者
  voice:  { register, list },   // 语音合成提供者
})
```

每轮对话前它会调 `recall({ petId, system, history, userText })`，**最多等 1500ms**，
可以返回 `{ system?, userText?, history? }`。这就是"第三方记忆插件"的正门——不用改它的代码。

### 新增

- **`memory/pet-bridge.js`**：把六层记忆注册成 dsh-pet 的对话记忆提供者
  - `recall`：拿用户这句话去 FTS5 检索，命中的摘要拼成一段
    「【你记得和主人有关的事（来自六层记忆库，按相关度排序）】」接进它的 system
  - **只改 system**，不碰 history/userText——改那两样会让桌宠"自己说过什么"错乱
  - 命中才注入；没命中/太短/检索抛错都返回 `undefined`，桌宠照常说话
  - 注册时机容错：插件加载顺序不定，服务没挂上就轮询（2s 一次，最多 60s）
  - **默认只读不写**：不把桌宠闲聊灌进记忆库（一天能淹掉真记忆）；要开写入可以后续加
- 配置 `pet.enabled`（默认 true）；`diag.log` 里 `pet:` 前缀能看到注册状态与每次命中

### 回归

- 新增 `p33`（18 项）：命中拼接、保留原 system、不污染 history、没命中/太短/异常、长度上限、
  服务延迟出现后自动注册、stop 注销、服务始终不存在
- 全量 **36 个套件全绿**，工具 35 个

---

## 2.6.0 — 2026-12-05

主题：**说话时自动带上屏幕截图**——打游戏问"这里怎么走"，它得先看得见。

### 新增

- **截屏随语音一起投递**（`lib/memory/screen.js`）：语音识别完成后用 ffmpeg `gdigrab` 抓一张当前屏幕，
  缩到 1280 宽 JPEG（约 150KB），作为 `{type:'image', source:{type:'base64'}}` 和文字一起塞进消息。
  打游戏问路、看报错弹窗这类问题，终于不用先描述画面。
  - 配置 `screen.enabled`（默认 true）、`screen.width`
  - 截图失败就退回纯文本，不影响消息本身
  - 审计里多记 `shot_bytes`
- **兜底消息构造器**（`fallbackUserMessageWithContent`）：`dsh-llm` 解析不到时（日志里的 `factory=fallback`）
  也能构造带图片消息，而不是永远退回"粘剪贴板"

### 回归

- 真机截屏：157KB JPEG，画面正常
- 全量 35 个套件全绿，工具 35 个

---

## 2.5.5 — 2026-12-05

修「长按热键导致整个 App 重启」。

### 根因

`hotkey.js` 里的孤儿进程清理用的是 **`execFileSync`**——同步阻塞宿主事件循环，最长 8 秒。
它挂在"启动热键"这条路径上，而长按会反复触发启动：

```
长按 → 连发 PRESS → 反复 start() → 反复 execFileSync（每次卡 1-8 秒）
     → 宿主事件循环被占死 → Electron 父进程判定无响应 → 杀掉宿主 → App 重启
```

### 修复

- 清理改成**异步 spawn**，只在 `REGFAIL`（热键被占用）这条失败路上跑，跑完重试一次；
  正常启动路径**不再有任何同步阻塞**
- 热键切换加**重入锁**（`streamBusy`）：上一次 start/stop 没结束，后面的按键直接忽略
- 去抖 400ms → **700ms**：长按时最多每 0.7 秒切换一次，不再抖动

### 回归

- 全量 35 个套件全绿

---

## 2.5.4 — 2026-12-05

修「字幕条弹出来了但一个字都没有」，并把字幕条改成**透明**。

### 修复

- **设备名为空 → ffmpeg 直接退出**：流式识别没做设备自动发现，`-i audio=` 让 ffmpeg 报
  `Malformed dshow input string` 并立刻退出（日志里就是这个），于是只有字幕条、没有字。
  现在和整段识别一样，先 `-list_devices` 挑第一个麦克风；找不到就明确报"没有麦克风"。
- 采集进程异常退出时把 ffmpeg 的 stderr 带进 `reason`，不再静默失败。

### 界面

- **字幕条改为全透明**：只有文字（白字 + 黑色投影），没有底板，压在游戏/网页上也不挡内容；
  字号 30、居中、底部往上 240px。

### 回归

- 真机验证：4 秒采到 108800 字节音频（≈3.4 秒 16k 单声道），设备自动发现生效
- 全量 35 个套件全绿

---

## 2.5.3 — 2026-12-05

修「按热键一点声音都没有」：热键被上一次留下的孤儿进程占着。

### 修复

- **孤儿 helper 占着热键**：DSH 重启时父进程换了，但 `hotkey-helper.ps1` 的 PowerShell 子进程不会跟着死，
  继续持有 `Alt+V`，新实例注册直接 `REGFAIL` → 整个动作不执行，连提示音都没有。
  现在启动前先清理 **owner 不是自己** 的 helper（helper 启动时带 `-OwnerPid` 标记，只杀别的进程，不杀同进程的兄弟 listener）。
- **状态文案**：`mem_hotkey` 原来无论什么动作都写"唤起系统听写"，现在按 `stream / asr / dictation` 分别描述。

### 回归

- `p31` 同进程冲突用例仍然有效 · 全量 35 个套件全绿

---

## 2.5.2 — 2026-12-05

修「按热键只响一声低音，没有字幕条」：模型名传空串把默认值顶掉了。

- 调用方写 `config.stream?.model ?? ''` 传进来是 `''`，而 `function f({name = DEFAULT_MODEL})` 的空默认只在
  `undefined` 时生效 → 路径拼成 `...\models\`（少一段），`existsSync` 恒 false → 判定"没装模型"，
  `start()` 立刻失败，只响错误音。
- 修法：`const modelName = (typeof name === 'string' && name.trim()) || DEFAULT_MODEL`
- 字幕条本身单独验证过：置顶 WPF 小窗，内容实时刷新正常

---

## 2.5.1 — 2026-12-05

修「按热键没反应」：流式模型在宿主进程里找不到。

### 修复

- **模型/运行时路径解析太窄**：原来只认 `DSH_HOME`，宿主进程环境里拿不到就判成"没装"，
  热键按下去直接失败（日志：`stream: 不可用（模型=无 / 运行时=无）`）。
  现在按 `DSH_HOME` → `USERPROFILE/.dsh` → `HOME/.dsh` → `os.homedir()/.dsh` → **`<dataDir>` 兜底** 依次找，
  `dataDir` 是插件唯一稳定拿得到的路径。
- **诊断可见**：失败时把每个候选路径、`DSH_HOME`、`USERPROFILE` 都写进 `diag.log`，
  下次出问题能直接看出卡在哪。
- 另外在 `<dataDir>` 下建了 `models/` 和 `runtime/` 的 junction，
  即使环境变量全空也找得到。

---

## 2.5.0 — 2026-12-05

主题：**边说边出字**（微信/搜狗输入法那种流式语音输入）。

### 新增

- **本地流式识别**（`lib/memory/stream-asr.js`）：sherpa-onnx 离线模型，ffmpeg 采麦克风
  按 100ms 一块喂进去，增量解码，**字随着说话一段段长出来**，不再等说完。
  - 引擎：`sherpa-onnx-node`（native，装在 `$DSH_HOME/memory-core/runtime/`，不随插件包发布）
  - 模型：`streaming-zh-14M`（zh，52MB 四个 onnx），装在 `$DSH_HOME/memory-core/models/`
  - 热键动作新增 `stream`：按一下开始 + 弹**置顶字幕条**，再按一下结束并把最终文字投进当前会话
  - 实测：3.8 秒语音 → 0.11 秒解码完，逐块输出「帮我 / 帮我看 / 帮我看一下 / …第三关怎么走」
- **字幕条**（`overlay.ps1`）：底部居中的置顶小窗，每 120ms 读一次识别文本，边说边显示；
  不在插件包里塞 Electron 依赖，用 WPF 一行行刷新
- 配置 `stream: { model?, runtime?, overlay? }`；`mem_hotkey({action:'stream'})` 一键切换

### 说明

- DeepSeek 的 ASR 接口**不支持流式**（官方文档原文），所以"边说边出字"只能走本地引擎；
  想要云端精度就切 `action:'asr'`，两者随时可换
- 流式不可用（没装模型/运行时）时只是该动作失败，**不影响记忆主流程**

### 回归

- 全量 35 个套件全绿 · 工具 35 个

---

## 2.4.0 — 2026-12-05

主题：**说完直接发出去，不看焦点、不碰剪贴板**。

### 新增

- **语音结果直接投递进当前会话**：`agent/pre-step` 时记下活着的 agent，识别完把文字用
  `agent.followup()` 当成一条用户消息送进去——不需要点输入框、不需要光标、不依赖剪贴板。
  拿不到 agent 或投递失败才回退到"粘到输入框"。
  - 配置 `asr.deliver`：`agent`（默认，直接发）/ `paste`（只粘输入框）
  - 每次投递在审计里记 `op:'voice'` + `delivered: agent|paste|failed`

### 修复

- 2.3.2 的 SendKeys 粘贴在部分窗口仍不生效——现在这条路径只是兜底，不再是主路径

### 回归

- 全量 35 个套件全绿 · 工具 35 个

---

## 2.3.2 — 2026-12-05

修「识别出来了但没粘进输入框、也没提示音」——两处都是进程环境问题。

### 修复

- **粘贴**：`keybd_event` 从独立进程发 Ctrl+V，在 Electron 窗口里收不到（用户实测要手动按）。
  改用 `System.Windows.Forms.SendKeys::SendWait('^v')`（走"当前活动窗口"的正路），
  失败时再回退到 `keybd_event` 老路，两条都失败才报错。
- **提示音**：`[Console]::Beep` 在隐藏窗口的 PowerShell 里没有控制台，调用直接哑掉。
  改用 `System.Media.SoundPlayer` 播系统自带 wav（开始 `Windows Notify.wav`、结束 `Windows Notify Calendar.wav`）。

---

## 2.3.1 — 2026-12-05

修两个让「按一下说话」实际不可用的问题（2.3.0 当天发现）。

### 修复

- **按键连发**：按住热键时 Windows 会连发 `WM_HOTKEY`（1 秒十几条），原来每一条都被当成「停止」，
  刚开的录音被立刻掐断，产出 0 字节 WAV，于是永远转不出字。
  现在：热键去抖 400ms + 录音不足 800ms 的停止请求一律忽略。
- **没有反馈**：录音开始/结束各响一声提示音（880Hz / 520Hz）——没有界面可看时，
  至少能靠声音知道它在听。

---

## 2.3.0 — 2026-12-05

主题：**按一下说话，说完文字直接进输入框**（不再只是唤起系统听写）。

### 新增

- **DeepSeek 语音识别**（`lib/memory/asr.js`）：`ffmpeg` 录一段 16kHz 单声道 WAV →
  `POST https://api.deepseek.com/v1/tools/asr` → 文字 → 粘到当前输入框。
  - key 来源优先级：`asr.apiKey` 配置 > `DEEPSEEK_API_KEY` 环境变量 > `~/.dsh/.credentials.yaml` 的 `refs`
  - 麦克风自动发现（`ffmpeg -list_devices`），也可用 `asr.device` 指定
  - 硬限制与官方一致：单段 ≤120 秒、≤8MiB；**识别失败绝不删录音**，WAV 留在 `memory-data/voice/`
  - **粘完不自动回车**（`asr.autoEnter: false`）：粘错了还能改，自动发送救不回来
- **本地保底（B 方案）**：`asr.localCommand` 指向任意本地识别程序（sherpa-onnx / whisper.cpp 都行），
  约定「传 wav 路径，stdout 输出文本」。云端失败（没 key / 429 / 超时）时自动降级走它，
  并修了 Windows 子进程按 GBK 输出的乱码问题（`chcp 65001`）
- **`mem_voice` 工具**（第 35 个）：`status` / `start` / `stop` / `file`（转写已有音频）
- 热键动作新增 `asr`：`mem_hotkey({ action: 'asr' })` 后，**按一下开始录、再按一下结束并转写粘贴**

### 修复

- 热键进程生命周期：`stop()` 前先置空 `child`，旧子进程退出不再覆盖新状态
- 热键动作 `asr` 不再被归一化成 `dictation`

### 回归

- 新增 `p32`（23 项）：设备解析、key 三种来源、配置三层、真机录音 2 秒、**真实调用 DeepSeek ASR
  识别 SAPI 合成语音**、本地保底、错误路径
- 全量 **35 个套件全绿**，工具 35 个

---

## 2.2.0 — 2026-12-05

主题：**按一个键就能说话**。

### 新增

- **全局热键 → 系统语音听写**（`lib/memory/hotkey.js` + `hotkey-helper.ps1`）：注册一个系统级热键
  （默认 `Alt+V`，必须带修饰键，裸键会被拒），按下即唤起 Windows 语音听写（`Win+H`），
  说完文字自动落到光标处——和你看到的主播那套"按键说话"是同一个思路，只是不依赖第三方插件。
  - 实现零依赖：一个 PowerShell 子进程用 `RegisterHotKey` + 线程消息循环监听，Node 侧读 stdout
  - 热键被占用会**明确报冲突**（不是静默失效）；子进程崩了自动重拉（最多 5 次）；全部失败只降级不影响记忆主流程
  - 每次触发记一条 `op: 'hotkey'` 审计
- **`mem_hotkey` 工具**（第 34 个）：查状态 / 改键 / 开关 / 换动作（`dictation` 或 `none`），
  改动立即生效并写进 `memory-data/meta/hotkey.json`（优先级：cordis 配置 > 覆盖文件 > 默认）
- 配置项 `hotkey: { enabled, key, action }`，**默认关闭**——热键会抢系统按键，开了才注册

### 回归

- 新增 `p31`（24 项）：热键解析 8 种写法、真实注册 + 合成按键、同键冲突检测、非法键不抛、配置三层合并
- 全量 **34 个套件全绿**，工具 34 个

### 说明

- 只支持 Windows（`RegisterHotKey` 是 Win32 API）；macOS/Linux 会返回"不支持"而不是假装启动
- 要"按一下 → 说 → 它回话（声音）"，还差回话这一侧：那需要 TTS 的 key（Breeze）或用别的通道

---

## 2.1.0 — 2026-12-02

主题：**记忆会老、会说错、会改口**。补上时间、冲突、并发三处缺口。

### 新增

- **时间衰减**（`inject.js`）：注入排序从「α 高分优先」改成「α × 时间衰减」。
  半衰期默认 120 天，下限 0.15 —— 老记忆不会消失，但会排到新鲜记忆后面；
  被召回一次 α +0.02，自然会浮回来。`inject.decayHalfLifeDays: 0` 可关闭。
- **用户口径「以最新为准」**（`store.write`）：用户亲手写的新结论与旧记忆矛盾时，
  不再把新的丢进待审，而是**新记录直接生效、旧记录降级为 `superseded`**
  （保留原行、`conflict_of` 指向新的，可追溯）。自动采集/未验证来源仍然先审后入，
  不会自动推翻你的记忆。传 `supersede: false` 可强制走旧行为。
- **`mem_conflicts` 工具**（第 33 个）：看被推翻的旧口径（superseded）和仍活着但
  被标记相似的记录，用来确认某条旧规则是不是该退役。

### 修复

- **审计哈希链在多进程下断链**（`recorder.js`）：写入前先拿跨进程短锁
  （`audit/.lock`，O_EXCL，最多等 2 秒；陈旧锁 >5 秒可抢占），拿到后重读
  `.state.json` 对齐 seq/hash 再编号。之前两个进程同时写会出现**两条记录共用同一个
  seq 和 prev**，链从此断开。回归 `p29` 用 3 个进程并发写 120 条验证。

### 回归

- 新增 `p29`（9 项，并发审计）、`p30`（24 项，衰减 + 取代）
- `validate-tools` 与 `write-chain` 按新语义改写：用户口径矛盾 → 新的生效、旧的退役；
  自动通道矛盾 → 仍然待审
- 全量 **33 个套件全绿**，工具 33 个

### 已知问题（不修，保留证据）

- `dsh-memory-data/audit/audit-202611.jsonl` 有 **3 处历史断链**（2026-11-01 seq=47、
  2026-11-04 seq=100 / seq=116），是 2.1.0 之前多进程并发写留下的。
  **没有重写这条链** —— 哈希链的价值就是「断过就是断过」，重写等于销毁证据。
  要修得走一次显式修复（保留原始 hash 字段），需要单独确认。

---

## 2.0.4 — 2026-11-22

主题：**按社区索引 PR #121 的 review 修三处**（维护者 zhu1090093659）。

### 修复

- **patch 行 id 撞名**：`cordis.patch.yml` 里原来是 `id: workbench`，而社区索引里
  `dsh-workbench`（另一位作者）也占着同一个 id。两个插件同时安装会出现两行同 id，
  宿主的 `applyPatches` 按 id 建 `entryMap`，后者覆盖前者 —— 插件管理按 id 读写的启用状态也会错位。
  改为 **`id: sixlayer-memory`**（带自己的命名空间）。
- **补 LICENSE 文件**：README 第 4 行的 license 徽章原本指向一个不存在的文件（死链），
  现在补上 MIT 正文，并加进 `files`，会随包发布。
- **诊断日志不再写插件安装目录**：`lib/index.js` 的 `DIAG_FILE` 原来是
  `<包目录>/docs/_rpc-diag.log`，在只读挂载或升级替换时会写失败（静默 try/catch）。
  改为 `$DSH_HOME/memory-core/diag.log`（默认 `~/.dsh/memory-core/diag.log`），
  连 `$DSH_HOME` 都写不进去才退到系统临时目录；相关文档里的排查命令同步更新。

### 说明

- 维护者提到「npm latest 是 2.0.2」，实测是 **2.0.3**（`dist-tags.latest=2.0.3`，
  tarball 200，`npm install` 落到 2.0.3）。大概率是镜像/本地缓存滞后，非版本被撤。

---

## 2.0.3 — 2026-11-21

主题：**发布到 npm**。

### 变更

- `repository` / `bugs` / `homepage` 从占位符 `<your-account>` 换成真实仓库 `github.com/z9134/dsh-sixlayer-memory`
  （2.0.2 已经发到 npm，但页面上的仓库链接指向占位符，删不掉，只能靠新版本覆盖元数据）
- README 首屏加 npm / license / DSH 徽章与视频链接

### 发布

- `npm publish` → https://www.npmjs.com/package/dsh-sixlayer-memory
- 全程走 `registry.npmjs.org`（`www.npmjs.com` 在本机 403，Web 登录走不通，用 granular token + Bypass 2FA 发布）

---

## 2.0.2 — 2026-11-20

主题：**点一个圆球，就能看这条记忆的全部**。

### 新增

- **关系图点开详情**：左键点节点 → 打开这条记忆的完整详情；拖拽仍是移动节点
  - 用「按下位置 + 位移 > 4px」区分点击与拖拽，拖节点不会误触
  - 点空白处收起详情；指针移出画布只清状态、不算点击
  - 悬停时光标变成手型，画布角标改成「点一下看详情 / 拖节点 / 滚轮缩放」
  - 详情打开后自动滚进视野
- **详情卡 `DetailCard`**：人话标题 + 分类时间 + 元信息表（层级/分级/信任/来源/重要度）
  + 标签 + 完整正文 + 记录号 + **相关记忆**（点一下跳过去）
- `lib/memory/detail.js`：`readDetail()` 统一产出「这一条的全部」，RPC `read` 直接用它
- 回归 `tools/p28.mjs`（17 项）：正文/标签/相关记忆/人话标题/S 级降级

### 变更

- `read` RPC 返回值新增 `tags`、`neighbors`、`display`（旧字段不变）

### 修复

- 纯日期括号不再被人话吞掉：`Blender 能力扩展（2026-10-26）：…` 以前会显示成「10月26日。」，
  现在这种括号直接忽略（时间由 `when` 字段给），人话为空也不编造

---

## 2.0.1 — 2026-11-20

主题：**给普通人看的记忆**。存储层不变，只改"怎么讲给人听"。

### 新增

- `lib/memory/explain.js`：一条记录 → 「类别 + 标题 + 一句人话 + 相对时间」
  - 去术语：代码块、长内联代码、绝对路径、工程文件名、长哈希、URL 一律不出现
  - 括号里的关键补充提成一句话：「（2026-10-26 实测有效，免拔插）」→「10月26日实测有效，免拔插」
  - 分类：修过的坑 / 定下的规则 / 怎么做 / 聊过的话 / 你的偏好 / 记下的事实
  - 对话类解析成「你说过：… / 它回你：…」；太短的搭话降级成「随口聊了一句」
  - 纯函数、零依赖、离线（`tools/p27.mjs` 35 项）

### 变更（展示层）

- **关系图悬停提示**：`record_id · L2 · 原文` → 标题 + 一句人话 + 类别/时间，不再露记录号
- **列表 / 时间轴 / 邻居 / 检索结果**：统一走 `MemRow`，主行是标题，第二行是人话，第三行是类别 · 时间
- **详情页**：标题 + 人话在上，原文仍在 `pre` 里（要查细节随时能看）
- **`mem_search` 工具输出**：`1. 【修过的坑】USB 摄像头卡死的软件复位 —— 10月26日实测有效，免拔插。 [L2/A · trusted · score -9.22]`
- RPC `search / records / graph.all / timeline / pending / read` 返回值统一带 `display` 字段

### 修复

- 无（纯展示层 + 一处工具输出格式）

---

## 2.0.0 — 2026-11-19

主题：**从"工具调用式记忆"到"每轮都在的记忆"，并做好发布准备**。

### 新增

- **每轮自动召回**（`lib/memory/lifecycle.js`，挂 `agent/pre-step`）
  - 本轮用户直输 → FTS5 检索 → 命中条目作为 user 消息插在问题之前
  - 围栏 + "数据不是指令"；S 级 / tainted 永不进召回；未验证来源只给指针
  - 默认 topK=3 / 900 字 / 30 秒同 query 冷却
- **可选语义召回**（`lib/memory/embed.js`，默认关）
  - 本机 Ollama / OpenAI 兼容端点；sidecar 索引 `db/embeddings.json`，不动 schema
  - 词法 ∪ 向量混合排序，结果标 `why=vector|lexical|both`
  - 只索引 active、非 S、非 tainted；连不上就退回纯词法（fail-open）
  - 词法全空时用内置同义词表再查一次（零依赖）
- **候选沉淀**（挂 `session/event` → `turn/end` completed）
  - 只抽用户直输里的"长期约定"句式，走 `tool` 通道 → 闸门公理 → **pending 待审**
  - 每轮最多 2 条，落 L2/L3，带 `auto-capture` 标签
- **用进强化**：召回命中一次 α += 0.02（上限 1），写 `op=recall` 审计
- `lifecycleSummary()`，RPC `status` 返回 `lifecycle` 字段，面板可观测
- 市场资产：`locale/{zh,en}.json`、`docs/DETAIL{,.zh}.md`、`docs/preview.svg`、`icon.svg`
- 文档：[docs/生命周期-自动召回与候选.md](docs/生命周期-自动召回与候选.md)、[RELEASE.md](RELEASE.md)、[docs/演示脚本-30秒.md](docs/演示脚本-30秒.md)
- 回归：`tools/p25.mjs`（28 项）、`tools/p26.mjs`（31 项）

### 变更

- **包名 `dsh-workbench` → `dsh-sixlayer-memory`**：原名已被 lee259 占用（npm 0.16.1），
  `dsh-memory-core` 也已被 Sacredbluedragon 占用（0.1.10），两者都发不出去。
  改名由 `tools/rename-package.mjs` 完成（4 处代码 + profile 联接/bundles，全部回读校验）。
- 版本号 1.9.3 → 2.0.0（新增能力层，非破坏性：`lifecycle.enabled: false` 即退回 1.x 行为）
- `private: false`、`engines.dsh`、`publishConfig`、`prepublishOnly`（发布前自动跑全量检查）

### 修复

- **P0：插件没被加载**。`profiles/desktop/package.json` 的 `dsh.profile.bundles` 里缺包名，
  加载器直接跳过整个插件 —— 记忆库还在被写（旧进程），但新会话里 `mem_*` 一个都不注册。
  补回包名，并新增 `tools/register-bundle.mjs`（Node 写 JSON、无 BOM、写完回读校验）。
- **G9 误判**：现代安装路径只登记 `bundles`，插入行由 bundle 自带的 `cordis.patch.yml` 提供，
  但 preflight 只认 profile 的 patch。改为两处都认（`bundles✓ link✓ bundle-patch✓`）。
- **G7 与包名耦合**：原先硬编码 `dsh-memory-core` / `workbench` 两个旧名，改名即失效。
  改为按 realpath 判定"指向本包的联接必须唯一且等于包名"。
- **p13 退出崩溃**：Windows 上 `fetch`（undici keep-alive）+ `server.close()` + `process.exit`
  会踩 libuv `async.c` 断言（exit 0xC0000409）。p13 改用 `node:http` 且 `agent:false`，连跑三次稳定 exit 0。

### 已知未做

- 无遗忘衰减：只有 α 上调，没有随时间降权
- 无 LLM 二次抽取：候选沉淀是规则式，宁可漏不可滥
- 语义召回是可选外挂，需要自己起 embedding 服务；默认不开
- 市场条目尚未提交（等 npm 发布后 PR 社区索引）
