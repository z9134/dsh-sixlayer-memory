![六层记忆：分层存储经召回进入对话；写入先过闸门，全部动作留审计链](preview.svg)

# 六层记忆底座

**给它一个会遗忘之外的一切。** 分层的本地记忆库 + 按住就能说话的语音链路 + 能看见屏幕的助手。

大多数「AI 助手」每开一个新会话就失忆；这个插件把记忆做成本地数据库里的六层结构，
让它在任何会话里都记得你是谁、在做什么项目、踩过哪些坑——而且**每一笔写入都留审计**。

## 它解决什么问题

- **换会话就忘**：项目背景、约定、踩过的坑，下次还要重讲一遍
- **记得不靠谱**：云端记忆看不见、改不了、删不干净
- **说话比打字快**：但语音输入要么要联网、要么要花钱、要么只能在输入框里粘贴

## 三个核心能力

### 1. 六层记忆 + 自动召回

每次提问前，插件会拿你的话去本地库检索（FTS5 + 中文二元切分），把最相关的几条拼进上下文。
写入走完整链路：通道×身份信任判定 → 投毒/凭证扫描 → 沉淀决策 → S/A 分级 → 去重 → 冲突检测。

- **闸门公理**：非用户亲口说的内容不进正式记忆，先进待审区（`mem_pending` / `mem_review`）
- **冲突以最新为准**：你改口推翻旧结论时，新记录生效、旧记录降级为 `superseded`（可追溯）
- **时间衰减**：120 天半衰期，老记忆自然往后排，被召回会重新加分

### 2. 按住说话，松手就发

全局热键 → 本地流式识别（sherpa-onnx）→ 边说边出字 → 松手直接作为消息发出。

- **不需要点输入框、不需要光标**（直接投递进会话）
- **自动带屏幕截图**：问「这里怎么走」时，它真的看得到
- **热词纠错**：`后世第三关 → 后室第三关`，而且不会把「后面」改成「后室」
- **开口即打断**：它正在念回答时你一开口，立刻闭嘴

### 3. 桌宠联动（装了 dsh-pet 时）

- 桌宠聊天前先查一遍记忆：它知道你上次卡在哪一关
- 它听到的约定（「记住：我打游戏不超过十二点」）会进待审区
- `Alt+C` 直接跟桌宠说话，同样带截图

## 快速开始

```bash
dsh plugin add dsh-sixlayer-memory
```

重启后：

| 键 | 作用 |
|---|---|
| `Alt + V` | 按住说话 → 松开 → 发给助手（带截图） |
| `Alt + C` | 按住说话 → 松开 → 发给桌宠（带截图） |

常用工具：

| 工具 | 用途 |
|---|---|
| `mem_write` / `mem_search` / `mem_read` | 写入 / 检索 / 读全文 |
| `mem_pending` / `mem_review` | 看待审、审核通过或驳回 |
| `mem_check` | 体量体检（待审积压、审计链一致性） |
| `mem_hotkey` | 改热键、切换按住/双击模式 |
| `mem_voice` / `mem_screen` / `mem_terms` | 语音状态 / 持续看屏 / 热词词典 |
| `mem_setup` | 语音链路体检与补装（模型不随包发布） |
| `mem_audit` | 审计链追溯 |

## 配置

```yaml
hotkey:
  key: Alt+V          # 跟我说
  mode: ptt           # ptt=按住说话，toggle=按一下开始再按一下结束
screen:
  enabled: true       # 语音提问自动带截图
  intervalMs: 2000    # 持续观看时每 2 秒一帧
pet:
  hotkeyKey: Alt+C
  capture: true       # 桌宠聊到的约定进待审
tts:
  enabled: true       # 语音提问的回答用桌宠的声音念出来
```

语音识别引擎二选一，随时可切：

```bash
mem_hotkey({ action: 'stream' })    # 本地流式（边说边出字，离线免费）
mem_hotkey({ action: 'asr' })       # DeepSeek 云端（说完一次性出，更准）
```

## 安全与隐私

- **记忆数据在本地**：`dsh-memory-data/db/memory.db`，SQLite，随你备份或删除
- **S 级隔离**：凭证类内容默认不进检索、不进注入，必须显式 `include_sensitive`
- **审计链**：hash 链式追加，任何一条被改都会被发现（`mem_audit` deep）
- **截图不上传**：除非你按住热键提问，否则帧只停留在本地临时目录；提问时截图以本地路径附上
- **本机 HTTP 围栏**：面板用的回落路由只接受回环地址 + 回环 Host + 同源 Origin + JSON，请求体 ≤ 1MB
- **命令不经 shell**：本地识别命令拆成 argv 直接执行；QQ 白名单为空时拒绝所有消息
- **数据目录**：默认 `~/.dsh/memory-core-data`（仓库旁的 `dsh-memory-data` 存在时优先）；自定义 `DSH_HOME` 时数据仍在默认位置，除非配了 `dataDir` 或 `DSH_MEMORY_DATA_DIR`
- **云端 ASR 的 key**：`asr` 模式没单独配 `asr.apiKey` 时复用宿主 `.credentials.yaml` / 环境变量里的 `DEEPSEEK_API_KEY`

### 会联网的通道

| 通道 | 默认 | 触发条件 | 去向 |
|---|---|---|---|
| 云端语音转写 | 关 | 把热键动作切成 `asr` 并配置 DeepSeek key | 录音 → `api.deepseek.com`（key 从 `~/.dsh/.credentials.yaml` 读） |
| 模型下载 | 关 | `mem_setup({ action: 'install' })` | `hf-mirror.com` 下载约 280MB（字节数 + SHA-256 双重校验） |
| 零件安装 | 关 | 面板里点安装零件 | 本机 `dsh plugin add/remove` → 访问 GitHub / npm，并改写 profile（dependencies + bundles） |
| 邮件/飞书通知 | 关（无配置只写本地 outbox） | 配置了 `meta/smtp.json` 或 webhook | SMTP / 飞书机器人 |
| QQ 机器人桥（双向收发） | 关 | `config.qq.enabled === true` 或 `qqOfficial` 配置启用 | 本地 OneBot WebSocket（默认 `ws://127.0.0.1:3001`）或 QQ 开放平台网关 |
| 语音回复（edge-tts） | **开** | 语音提问后 5 分钟内，把回复文本发去合成 | 微软 Edge TTS；可在面板「语音」页签或 `tts.enabled: false` 关闭 |

除语音回复外，其余通道不开启就没有出站请求。无自动上报。

## 兼容性

- 记忆/检索/审计：Windows / macOS / Linux
- 语音、截图、热键、模型补装：**仅 Windows**（依赖 `ffmpeg.exe`、`powershell.exe`、`cmd.exe`、`curl.exe`）
- DSH `>=0.2.0-rc.1 <0.5.0-0`（含当前 0.4.0-rc.1）
- 可选依赖：`dsh-pet`（桌宠联动）；`ffmpeg`（语音与截图，DSH 桌面版自带）
- 语音模型需单独下载：流式约 53MB、终稿 SenseVoice 约 228MB（放 `~/.dsh/memory-core/models/`），不随插件包发布
- 本地识别需另装 `sherpa-onnx-node` 运行时（`mem_setup` 只下载模型）；语音朗读依赖 `dsh-pet` 的 `@andresaya/edge-tts`，没装就只出文字

## 常见问题

**为什么语音不放在插件包里？**
模型和 native 运行时合计上百 MB，塞进 npm 包会让每个用户都下载，而且大部分功能（记忆）根本不需要它。
现在是「用得上才装」，装完插件会自己找。

**会不会记错东西？**
闸门 + 待审 + 审计链就是为这个设计的。自动采集的内容一律先进待审，你点一下才进正式记忆。

**能导出吗？**
能。库是标准 SQLite，`memory.db` 可以直接用任何工具打开。
