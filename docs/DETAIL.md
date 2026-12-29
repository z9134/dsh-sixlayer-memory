![Six memory layers: layered storage feeds recall; writes pass a gate; every action leaves an audit chain](preview.svg)

# Six-Layer Memory

**Memory that survives the session.** A layered, local-first memory store, a hold-to-talk voice loop,
and an assistant that can actually see your screen.

Most agents forget everything when a new session starts. This plugin keeps memory in a local SQLite
database organised in six layers, so the agent remembers who you are, what you are building, and which
mistakes you already paid for — with an audit trail for every write.

## What it fixes

- **Amnesia between sessions**: project context, agreements and past pitfalls have to be repeated
- **Opaque cloud memory**: you cannot read it, edit it, or reliably delete it
- **Slow input**: voice is faster than typing, but most voice input is online, paid, or paste-only

## Three core capabilities

### 1. Six-layer memory with automatic recall

Before every turn the plugin searches the local store (FTS5 + Chinese bigrams) and injects the most
relevant records into context. Writes walk a full chain: channel × identity trust → poison/credential
scan → value gate → S/A classification → dedupe → conflict detection.

- **Gate axiom**: anything not said by you directly goes to a review queue first (`mem_pending` / `mem_review`)
- **Newest wins**: when a new statement contradicts an old one, the new record becomes active and the old
  one is demoted to `superseded` (kept, traceable)
- **Time decay**: 120-day half-life; old memories sink, recalled ones rise again

### 2. Hold to talk, release to send

Global hotkey → local streaming ASR (sherpa-onnx) → live transcription → released text is delivered
straight into the session.

- **No focus, no composer**: the text is injected as a user message
- **Screenshot attached**: ask "which way do I go" and it can actually see the frame
- **Term correction**: `后世第三关 → 后室第三关`, without corrupting similar-looking words
- **Barge-in**: start speaking and the current spoken answer stops

### 3. Desktop-pet bridge (when `dsh-pet` is installed)

- The pet queries memory before answering: it knows where you were stuck
- Agreements mentioned to the pet land in the review queue
- `Alt+C` talks to the pet directly, screenshots included

## Quick start

```bash
dsh plugin add dsh-sixlayer-memory
```

| Key | Action |
|---|---|
| `Alt + V` | Hold to talk → release → sent to the assistant (with screenshot) |
| `Alt + C` | Hold to talk → release → sent to the desktop pet |

## Configuration

```yaml
hotkey:
  key: Alt+V
  mode: ptt           # ptt = push-to-talk, toggle = press to start / press to stop
screen:
  enabled: true
pet:
  hotkeyKey: Alt+C
tts:
  enabled: true
```

ASR engines are swappable at runtime:

```bash
mem_hotkey({ action: 'stream' })    # local streaming (offline, free, live text)
mem_hotkey({ action: 'asr' })       # DeepSeek cloud ASR (accurate, returns after you stop)
```

## Privacy

- **Memory stays local**: `dsh-memory-data/db/memory.db` (SQLite) — back it up or delete it
- **S-level isolation**: credentials never enter recall or injection unless explicitly requested
- **Audit chain**: hash-chained appends; tampering is detectable (`mem_audit` deep)
- **Screenshots stay local** unless you hold the hotkey to ask a question
- **Loopback-only HTTP**: the panel fallback route accepts loopback addresses/hosts, same-origin Origin, JSON only, bodies ≤ 1MB
- **No shell for local commands**: local ASR commands are split into argv and spawned directly; an empty QQ allowlist rejects everyone
- **Data directory**: defaults to `~/.dsh/memory-core-data` (or a sibling `dsh-memory-data` next to the repo); with a custom `DSH_HOME` data still goes to that default unless `dataDir` / `DSH_MEMORY_DATA_DIR` is set
- **Cloud ASR key**: in `asr` mode without `asr.apiKey`, the host's `DEEPSEEK_API_KEY` (`.credentials.yaml` or env) is reused

### Network paths

| Path | Default | When | Destination |
|---|---|---|---|
| Cloud ASR | off | hotkey action switched to `asr` + DeepSeek key configured | audio → `api.deepseek.com` (key read from `~/.dsh/.credentials.yaml`) |
| Model download | off | `mem_setup({ action: 'install' })` | `hf-mirror.com`, ~280MB, size + SHA-256 verified |
| Parts installer | off | installing a part from the panel | local `dsh plugin add/remove` → reaches GitHub / npm and rewrites the profile (dependencies + bundles) |
| Mail / Feishu notify | off (outbox only without config) | `meta/smtp.json` or webhook configured | SMTP / Feishu bot |
| QQ bridge (two-way) | off | `config.qq.enabled === true` or `qqOfficial` configured | local OneBot WebSocket (default `ws://127.0.0.1:3001`) or QQ Open Platform gateway |
| Spoken reply (edge-tts) | **on** | within 5 minutes after a voice question, reply text is sent for synthesis | Microsoft Edge TTS; turn off in the panel's 语音 tab or with `tts.enabled: false` |

Apart from the spoken reply, no channel makes outbound requests unless enabled.

## Compatibility

- Memory / recall / audit: Windows, macOS, Linux
- Voice, screenshots, hotkey, model install: **Windows only** (`ffmpeg.exe`, `powershell.exe`, `cmd.exe`, `curl.exe`)
- DSH `>=0.2.0-rc.1 <0.5.0-0` (includes the current 0.4.0-rc.1)
- Optional: `dsh-pet` (pet bridge), `ffmpeg` (voice and screenshots; bundled with DSH Desktop)
- Speech models are downloaded separately: streaming ~53MB + SenseVoice ~228MB into `~/.dsh/memory-core/models/`, never shipped in the package
- Local streaming ASR also needs the `sherpa-onnx-node` runtime installed (`mem_setup` only fetches models); spoken replies rely on `dsh-pet`'s `@andresaya/edge-tts` — without it you get text only

## FAQ

**Why isn't the speech model bundled?**
The native runtime plus model is >100MB, and the memory features never need it. It is an opt-in download;
the plugin locates it automatically once present.

**Can it remember the wrong thing?**
That is exactly what the gate, the review queue and the audit chain exist for. Auto-captured content is
always `pending` until you approve it.

**Can I export?**
Yes — `memory.db` is plain SQLite.
