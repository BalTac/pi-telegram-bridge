# pi-telegram-bridge

[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](package.json)
[![tests](https://img.shields.io/badge/tests-184%20passing-brightgreen.svg)](#development)
[![pi extension](https://img.shields.io/badge/pi-extension-8b5cf6.svg)](https://github.com/earendil-works/pi)

**Lightweight Telegram control for a single [pi](https://github.com/earendil-works/pi) session.**
2.668 lines, zero runtime dependencies, no build step. One session, one chat: forward text, photos and
voice notes from your phone, and the voice is transcribed before the agent reads it.

Send a text, a photo or a **voice message** from Telegram; the bridge downloads it, transcribes it with
a local Whisper model, a cloud API or the agent's own MCP tools, and hands the result to the agent as a
user message. Replies go back to the chat, with Markdown. Five tools let the agent listen, send, ask a
blocking question with buttons, request approval, and report status.

Fork of `@bytesbrains/pi-telegram-bridge` 1.4.1, rebuilt from the published npm tarball (the original
repository is no longer reachable) and maintained here.

**Keywords:** pi coding agent · telegram bot bridge · telegram bot for AI agents · voice notes to text ·
speech-to-text for Telegram · Whisper STT · faster-whisper · whisper.cpp · OpenAI-compatible
transcription · Groq · Mistral Voxtral · MCP tools · TypeScript · Node.js · agent automation ·
remote control of a coding agent from a phone · BYOK speech recognition.

![pi-telegram-bridge](docs/banner.png)

## Contents

- [What it does](#what-it-does)
- [Why people use it](#why-people-use-it)
- [Differences from the original 1.4.1](#differences-from-the-original-141)
- [Install](#install)
- [Configuration](#configuration)
- [Voice notes: three ways to get a transcript](#voice-notes-three-ways-to-get-a-transcript)
- [When the agent is already busy](#when-the-agent-is-already-busy)
- [Slash-command menu](#slash-command-menu)
- [Commands](#commands)
- [Tools exposed to the agent](#tools-exposed-to-the-agent)
- [Skills](#skills)
- [How it works](#how-it-works)
- [FAQ](#faq)
- [Development](#development)
- [License](#license)

## What it does

- **Phone → agent.** Long-polling listener on the Bot API, no webhook, no public address, works behind
  NAT. Messages arrive as user messages, tagged with an origin prefix the agent can read.
- **Voice notes → text.** OGG/Opus voice messages are downloaded and transcribed before the agent sees
  them, with a provider chain you configure: any OpenAI-compatible endpoint, any local CLI, or the
  agent's own tools (MCP).
- **Agent → phone.** `telegram_send` with Markdown, `telegram_ask` that blocks on a human answer with
  inline buttons, `telegram_notify` for structured notifications, `telegram_override` for approvals.
- **Documents → agent.** A document message (pdf, zip, epub, …) is downloaded into
  `%TEMP%\telegram-docs` and forwarded with its path, MIME type, size and caption.
- **A configurable phone keyboard.** A persistent reply keyboard with the base commands to drive a
  pi-agent session (`/status`, `/sum`, `/files`, `/commit`, `/push`, `/help`, plus Stop / Go /
  Tastiera), an inline editor to turn buttons on and off, and a JSON file (`state/tg/keyboard.json`)
  where a deployment adds buttons of its own — a command for the agent, or a local script whose
  stdout is the reply (see *Custom keyboard*).
- **Never loses a message.** If the agent is mid-run, the message is queued as `followUp` (default) or
  injected as `steer` instead of failing.
- **Survives restarts.** The Telegram update offset is persisted in the session, so nothing is
  replayed or dropped.

## Why people use it

You are running the pi coding agent on a laptop or a server, and you want to check on it from the
phone: "what did the tests say", "commit that", "here, listen to what I want". Text is slow on a phone
keyboard, and voice is how people actually talk. This bridge makes the phone a first-class remote
control for an agent that keeps working on the machine.

It is not a chatbot framework and it is not a Telegram bot SDK: it is the 400 lines that connect one
agent session to one chat.

## Differences from the original 1.4.1

| | original 1.4.1 | this fork |
|---|---|---|
| voice notes | ignored silently | downloaded, transcribed, forwarded with transcript + path |
| speech-to-text | — | provider chain: OpenAI-compatible HTTP, CLI, or agent-side (MCP) |
| language/model | — | configured by env, no rebuild |
| message while the agent is busy | rejected: `Agent is already processing` | queued as `followUp` (or `steer`), nothing is lost |
| bot slash-command menu | stale, inherited from another binding | published on session start from the real command table |
| replies from the `telegram_send` tool | sent as plain text | sent with Telegram Markdown parse |
| forwarded message prefix | none | configurable, default `[telegram]` (lets the agent tell who is talking) |
| STT failure | — | never blocks the pipeline: the file path still reaches the agent |
| document messages | ignored like any unknown message | downloaded and forwarded with path, MIME type, size and caption |
| callback queries | skipped by the background poller | routed to the keyboard editor (`onCallback`); unclaimed ones stay with `telegram_ask` |
| reply keyboard | — | persistent keyboard with the base pi-agent commands; a deployment adds its own buttons in `state/tg/keyboard.json` |
| a transient fetch timeout | process dies (`uncaughtException`) | logged as `unhandledRejection`, the bridge keeps running |

Everything else (polling, `telegram_ask` callback buttons, photo download, `/` commands, offset
persistence across sessions, `telegram_override`, `telegram_status`) behaves as upstream.

## Install

As a pi extension, from a local clone:

```bash
git clone https://github.com/BalTac/pi-telegram-bridge.git
pi --extension ./pi-telegram-bridge/src/index.ts --continue
```

or as a dependency of a private project (keeps `node_modules` local, no global install):

```bash
pi install npm:pi-telegram-bridge
# oppure, dalla sorgente:
npm install github:BalTac/pi-telegram-bridge#v1.5.0
```

`package.json` exposes the extension and the skills through the `pi` field, and the sources are loaded
as TypeScript, so there is no build step and no `dist/` to trust.

A minimal Windows launcher that loads the env file and starts pi with the extension:

```bat
set "ENVFILE=%~dp0..\telegram-bridge.env"
for /f "usebackq tokens=1,* delims==" %%a in ("%ENVFILE%") do set "%%a=%%b"
pi --extension "%~dp0..\.pi-bridge\node_modules\pi-telegram-bridge\src\index.ts" %*
```

## Configuration

Everything is environment based. Copy `.env.example`, or export the variables in the shell that
launches pi.

Required:

```bash
TELEGRAM_BOT_TOKEN=123456789:AA...      # from @BotFather
TELEGRAM_CHAT_ID=123456789              # your numeric chat id
```

Optional:

```bash
PI_TELEGRAM_ORIGIN_PREFIX=[telegram]    # tag prepended to forwarded messages
PI_TELEGRAM_DELIVER_AS=followUp         # or steer: how to queue while the agent works
PI_TELEGRAM_STT_CHAIN=http,cmd,agent    # provider order for voice notes
PI_TELEGRAM_STT_URL=https://api.openai.com/v1/audio/transcriptions
PI_TELEGRAM_STT_MODEL=whisper-1
PI_TELEGRAM_STT_LANG=it
PI_TELEGRAM_STT_KEY=sk-...              # bearer token, if the endpoint needs one
PI_TELEGRAM_STT_HEADER=x-api-key: abc   # extra header for providers that want it
PI_TELEGRAM_STT_CMD=whisper-cli -m /models/ggml-base.bin -l it -nt -f {file}
PI_TELEGRAM_STT_TIMEOUT_MS=120000
PI_TELEGRAM_SYNC_MENU=0                 # 0 disables the slash-menu sync
PI_TELEGRAM_ENV_FILE=/path/to/bridge.env # lets /deliver persist the mode
PI_TELEGRAM_VOICE_MODE=off              # off | phrases | auto (see "Answering with a voice")
PI_TELEGRAM_VOICE_URL=http://127.0.0.1:8197  # GLiClass sidecar, enables the model tiers
PI_TELEGRAM_VOICE_PROVIDER=classify     # classify (local sidecar) | systemone (standard endpoint)
PI_TELEGRAM_VOICE_KEY=                  # bearer token, if the endpoint wants one
PI_TELEGRAM_VOICE_LABELS=voice_answer|text_answer  # systemone: first label means voice
PI_TELEGRAM_VOICE_CATEGORY=decision     # systemone: key inside `questions`
PI_TELEGRAM_VOICE_THRESHOLD=0           # systemone: escalation threshold, 0 keeps System 1
PI_TELEGRAM_VOICE_TIMEOUT_MS=           # default 4000, 8000 for systemone (worker wake-up)
PI_TELEGRAM_VOICE_HIGH=0.7              # score >= high → voice (classify provider)
PI_TELEGRAM_VOICE_LOW=0.3               # score <= low → text, in between → text
PI_TELEGRAM_VOICE_PHRASES=              # extra phrases, pipe-separated
PI_TELEGRAM_STATE_DIR=~/.pi-telegram-bridge  # where saved phrases live
```

A note on `TELEGRAM_CHAT_ID`: the chat id is not the bot id, and a group id is negative. Send `/start`
to the bot, then read `message.chat.id` from `getUpdates`.

## Answering with a voice

An inbound message can be tagged so the agent answers with audio instead of text. The
decision is made by three tiers, cheapest first, and each tier exists because a smaller
machine has to run the same code:

| tier | how | cost | runs on |
|---|---|---|---|
| 1 | deterministic phrase list | 0 ms | anything, including a Pi 4 |
| 2 | GLiClass base v3.0 sidecar | ~160 ms | Pi 5, mini-pc |
| 3 | GLiClass large v3.0 sidecar | ~540 ms | laptop with a GPU / recent CPU |

Tier 1 needs no model: the human says "save this phrase" and the agent calls the
`voice_trigger` tool with `action: "add"`. Phrases persist in
`$PI_TELEGRAM_STATE_DIR/voice-phrases.json` and are matched after normalisation
(lowercase, no accents, no punctuation). A built-in negative list wins over everything,
so "alza il volume della voce" never triggers audio.

Tiers 2 and 3 are the same HTTP contract — `POST {url}/classify` → `{"voice": 0.97}` —
so switching model is a flag on the sidecar, not a change in the bridge
(`voice-intent/server.py --model base|large`, see `voice-intent/README.md`).

A configurable endpoint speaks the SystemOne wire format — the one shared by TypeSafe
SystemOne, Julia-1 pipelines and the OpenClaw Hybrid Edge Gateway (a fast classifier as
System 1, a bigger model as System 2). That is the standard for system-one decision
models, so it is what the bridge adopts instead of inventing a chat prompt:

```bash
PI_TELEGRAM_VOICE_PROVIDER=systemone
PI_TELEGRAM_VOICE_URL=http://192.168.50.222:8092
PI_TELEGRAM_VOICE_LABELS=voice_answer|text_answer   # first label means voice
PI_TELEGRAM_VOICE_CATEGORY=decision                 # key inside `questions`
```

The bridge sends `{state, questions: {decision: {type: "choice", instructions, criteria}},
confidence_threshold}` and reads `answers.decision.choice` plus `confidence`, mapping the
voice label to `confidence` and the text label to `1 - confidence` so `HIGH`/`LOW` keep
working. `PI_TELEGRAM_VOICE_CRITERIA` can override the two descriptions
(`voce=...|testo=...`) and `PI_TELEGRAM_VOICE_INSTRUCTIONS` the question text.

Two settings matter with a gateway like that. `PI_TELEGRAM_VOICE_THRESHOLD=0` keeps the
fast path only: an escalation costs 9-30 s, longer than any sane client timeout, and on
this task the escalated answers were no better (37/40 with System 1 only, 36/40 with the
0.95 threshold). And the timeout defaults to 8 s because a zero-idle-RAM gateway spends
3-5 s waking its worker on the first request after idling — after that it answers in
~270 ms.

On a machine that runs the audio stack anyway, the local sidecar with
`--model large` is the better choice: 40/40 on the same set, ~540 ms, no LAN hop, no
cold start to explain.

If the backend is missing, slow or down, the bridge degrades to tier 1 and keeps
working; after three consecutive failures it stops calling it for a minute.

Measured on 40 sentences (22 asking for audio in it/en/de/fr/es, 18 not), CPU:
phrases only decides 21/40 with no mistakes; phrases + GLiClass base reaches 92,5%;
phrases + GLiClass large reaches 40/40; phrases + the pi5 gateway via systemone
reaches 92,5% at ~220 ms. The phrase list is what turns large's one error into a
correct answer, which is why the cheap tier stays even when a model is available.

## Quoting a message

If the human replies with Telegram's quote feature, the bridge resolves the quoted
message and prepends it to what it forwards — otherwise the agent reads the answer
and knows nothing about what it answers to.

```
↩️ In risposta a Dave (msg 1234):
il preventivo di marzo era 1800

———
🎙️ Voice from Telegram (17s, transcript via http)
Transcript: ok, e questo sconto?
Path: /tmp/telegram-photos/voice_....ogg
[voce] L'utente chiede la risposta come vocale: sintetizza e invia l'audio, non il testo.
```

| quoted kind | what arrives |
|---|---|
| text | the text, truncated at 2000 characters |
| photo | downloaded to the temp folder + caption + path |
| voice / audio / video note | downloaded, transcribed with the STT chain, path |
| video / document | downloaded with the original extension |
| other | the kind name, no download |

`extractQuote()` in `src/helpers.ts` is pure (no network, no disk) and is passed to
the callbacks only when a quote exists, so callers without quotes are unchanged. The
voice gate looks at the **new** message text only: quoting a voice note does not turn
the answer into audio.

## Voice notes: three ways to get a transcript

A Telegram voice note is OGG/Opus. The bridge downloads it to the temp directory and then walks
`PI_TELEGRAM_STT_CHAIN`, stopping at the first provider that returns text. If none does, the agent
still receives the file path, plus the reason each stage failed.

### 1. Local model — recommended: works on CPU, no audio leaves the machine

Any server that speaks the OpenAI `/v1/audio/transcriptions` dialect works:

- **whisper.cpp** — the easiest CPU path. Single binary, GGML models from `tiny` (39 MB) to
  `large-v3-turbo` (~1.6 GB):
  ```bash
  whisper-server -m models/ggml-base.bin --host 127.0.0.1 --port 8080 --convert
  export PI_TELEGRAM_STT_URL=http://127.0.0.1:8080/v1/audio/transcriptions
  export PI_TELEGRAM_STT_LANG=it
  ```
  Tune with `-t $(nproc)`; `base` or `small` with 4 threads transcribes a short voice note in a couple
  of seconds. Quantised models (`ggml-base-q5_1.bin`) halve the memory for a small accuracy cost.
- **faster-whisper-server** (CTranslate2, int8 on CPU, CUDA optional) — same endpoint shape:
  `--model large-v3 --compute_type int8`.
- **whisper-asr-webservice** (Docker, includes an OpenAI-compatible route).
- **LocalAI**, **vLLM** with an audio model, or your own worker, as long as it accepts
  `multipart/form-data` with `file` and answers `{"text": "..."}`.
- A GPU box on the LAN running Whisper — the point is that the bridge does not care whose endpoint it is.

### 2. Cloud provider (BYOK)

Same code path, different URL and model. The key stays in your environment:

```bash
export PI_TELEGRAM_STT_URL=https://api.openai.com/v1/audio/transcriptions
export PI_TELEGRAM_STT_MODEL=gpt-4o-transcribe   # or whisper-1
export PI_TELEGRAM_STT_KEY=sk-...
```

Works the same with **Groq** (`https://api.groq.com/openai/v1/audio/transcriptions`,
`whisper-large-v3-turbo`), **Mistral** (`voxtral-mini-latest`), **DeepInfra**, **together.ai**,
**Fireworks**, and anything else that mirrors the OpenAI audio API. Faster and often cheaper than a
large local model, at the cost of sending the audio out.

### 3. CLI or agent-side (MCP)

- **CLI**: set `PI_TELEGRAM_STT_CMD` and any binary can be the transcriber. `{file}` is replaced with
  the audio path; the bridge reads stdout, and if stdout is empty it reads `<file>.txt` (what
  whisper.cpp writes with `-otxt`).
  ```bash
  export PI_TELEGRAM_STT_CMD=whisper-cli -m /models/ggml-small.bin -l it -nt -f {file}
  ```
- **MCP / agent-side**: set `PI_TELEGRAM_STT_CHAIN=agent` and the bridge forwards only the path:
  ```
  🎙️ Voice from Telegram (12s)
  Path: /tmp/telegram-photos/voice_1730000000000.ogg
  ```
  The agent then calls whatever transcription tool it has — an MCP server, a shell command, a function
  in its toolbox. Right choice when the agent already knows how to transcribe, or when the STT service
  lives behind a session-only credential.

Mix them: `PI_TELEGRAM_STT_CHAIN=http,cmd,agent` tries the local server, falls back to a CLI, then
hands the path over. `off` disables transcription entirely.

## When the agent is already busy

pi's `sendUserMessage()` returns `void`: it is fire-and-forget, and a busy agent produces
`Extension "<runtime>" error: Agent is already processing` with no promise to catch. The bridge
therefore asks the session first: the `isIdle()` probe is registered at session start, so when the
agent is working the message is sent with `deliverAs` in the first place.

```
PI_TELEGRAM_DELIVER_AS=followUp   # default: runs right after the current turn
PI_TELEGRAM_DELIVER_AS=steer      # injects into the running turn, interrupts what it is doing
```

Use `steer` when the message changes what the agent should do *now* ("stop, wrong file"); leave
`followUp` when it is an ordinary new request. Anything that is not the busy error is rethrown, so a
real failure stays visible.

From Telegram, without restarting: `/deliver` shows the current mode, `/deliver steer` and
`/deliver followUp` change it live. To make the change survive a reload, expose the launcher env file
with `PI_TELEGRAM_ENV_FILE=/path/to/telegram-bridge.env`: `/deliver` rewrites the
`PI_TELEGRAM_DELIVER_AS` line there. `/status` shows the active mode too.

## Slash-command menu

On session start the bridge publishes its own command list with `setMyCommands`, so Telegram
autocompletes the commands that actually exist (`/deliver`, `/help`, `/status`, `/stop`, …) instead of
a stale menu left by another bot sharing the token. One call, once per session; disable with
`PI_TELEGRAM_SYNC_MENU=0`. `/commands` is accepted as an alias of `/help`.

## Commands

Agent-directed (the bridge sends them to the agent as an instruction):

| command | aliases | what it asks for |
|---|---|---|
| `/stop` | `/s` | pause at the next safe point |
| `/go` | `/g` | proceed with the current plan |
| `/sum` | | 3-bullet summary of the current work |
| `/redo` | `/r` | retry the last failed action |
| `/skip` | | skip the current step |
| `/files` | `/f` | list modified files |
| `/commit` | `/c` | commit as a checkpoint |
| `/push` | `/p` | push the commits |
| `/issue` | `/i` | create an issue from the session context |

Bridge-only (answered immediately, the agent is not involved):

| command | aliases | what it does |
|---|---|---|
| `/deliver` | `/d` | show or set `steer` / `followUp` |
| `/status` | `/st` | session status, including the delivery mode |
| `/help` | `/h`, `/commands` | the command list |

Keyboard (bridge-only):

| command | aliases | what it does |
|---|---|---|
| `/tastiera` | `/keyboard` | no argument: the inline keyboard editor; `show` / `hide` for the reply keyboard |

## Custom keyboard

The reply keyboard ships with the base buttons to drive a session: `📊 Status`, `📝 Sum`,
`📁 Files`, `💾 Commit`, `🚀 Push`, `❓ Help`. The bottom row is fixed: `⏸ Stop`, `▶️ Go`,
`⚙️ Tastiera` (opens the inline editor, where buttons are toggled on and off and saved).

A deployment adds its own buttons in `state/tg/keyboard.json` (relative to `PI_TELEGRAM_CWD`,
default the working directory). Copy `keyboard.example.json` and edit:

```json
{
  "enabled": ["status", "sum", "temp"],
  "buttons": [
    { "id": "demo", "label": "🧪 Demo", "command": "summarise the last hour in three lines" },
    { "id": "temp", "label": "🌡 Temp", "exec": "python bin/sensors.py temp" },
    { "id": "power", "label": "🔋 Power", "announce": "reading the meter…",
      "exec": "python bin/power.py status", "photo": "state/out/power.png" }
  ]
}
```

| field | what it does |
|---|---|
| `id` | unique key, used by `enabled` and the editor (`lk:t:<id>`) |
| `label` | text on the key; a tap sends this text and the bridge maps it back to the button |
| `command` | what the tap sends: a slash command or a prompt for the agent |
| `exec` | a shell command the bridge runs itself — no agent turn; stdout is the reply |
| `announce` | optional: a line sent if `exec` is still running after 2 s |
| `photo` | optional, with `exec`: an image sent with the stdout as caption |

A button needs `command` or `exec`; a custom `id` replaces a base button with the same id.
`exec` runs in `PI_TELEGRAM_CWD` with a 60 s timeout; a failure is reported in the chat, not
swallowed. Base buttons need no configuration at all.

## Tools exposed to the agent

`telegram_listen` · `telegram_send` · `telegram_ask` (blocking, with option buttons) ·
`telegram_override` (human approval for a blocked action) · `telegram_notify` (rich formatted
notifications) · `telegram_status` (shows the resolved STT chain) · `voice_trigger` (manage the
phrases that make the agent answer with audio) · `telegram_send_photo` · `telegram_send_file` ·
`telegram_send_location` · `telegram_send_venue` · `telegram_send_poll` (regular or quiz: the vote
comes back as a message) · `telegram_send_media` (video, animation, audio, voice, sticker, document).

Inbound: text, photos, voice notes (transcribed), documents, stickers, location, venue, contact,
polls, dice, video, video notes, audio and animations are all forwarded to the agent; the
`poll_answer` of a poll you sent comes back as a message too.

## Skills

- `skills/telegram-first` — how to behave when the conversation comes from Telegram (upstream).
- `skills/telegram-voice` — voice-note workflow: transcript handling, when to ask for a re-record,
  how to reply with audio.

## How it works

```
Telegram  ──long poll──▶  helpers.pollUpdates
                             │  text ───────────▶ pi.sendUserMessage (origin prefix)
                             │  photo ──────────▶ download + path
                             │  document ───────▶ download + path
                             └  voice ──────────▶ download
                                                    │
                              stt.ts chain: http → cmd → agent
                                                    │
                                          transcript + path ──▶ pi.sendUserMessage
```

- `src/index.ts` — extension entry: lifecycle, callbacks, tools.
- `src/helpers.ts` — Bot API client, polling loop, file download.
- `src/stt.ts` — transcription provider chain, env driven, never throws.
- `src/forward.ts` — delivery into the session: idle probe, `steer`/`followUp`, env mode.
- `src/commands.ts` — slash commands and the menu published to Telegram.
- `src/local-buttons.ts` — the reply keyboard, its inline editor, the `exec` buttons.
- `src/tools/telegram.ts` — tool schemas.

## FAQ

**Does it work behind NAT or on a laptop that sleeps?**
Yes. The bridge long-polls the Bot API; there is no webhook and no inbound port.

**Do I need a GPU for voice notes?**
No. whisper.cpp with `ggml-base` or `small`, 4 threads, transcribes short notes in a couple of
seconds on a laptop CPU. A GPU is faster, not required.

**Can I use OpenAI, Groq or Mistral instead of a local model?**
Yes, any OpenAI-compatible `/v1/audio/transcriptions` endpoint. Models seen working: `whisper-1`,
`gpt-4o-transcribe`, `whisper-large-v3-turbo` (Groq), `voxtral-mini-latest` (Mistral).

**Can the agent use its own transcription tool (MCP) instead?**
Yes: `PI_TELEGRAM_STT_CHAIN=agent` forwards only the file path.

**What happens if the agent is busy when a message arrives?**
It is queued, not dropped: `followUp` by default, `steer` if you want it injected mid-run.

**Are the sources TypeScript with no build step?**
Yes, `main` points at `src/index.ts`. Nothing is minified, nothing is compiled before shipping.

**Is this a fork?**
Yes: `@bytesbrains/pi-telegram-bridge` 1.4.1, MIT, rebuilt from the published tarball because the
original repository disappeared. Original copyright preserved.

## Development

```bash
npm install
npm test          # vitest: helpers, commands, tools, forward, stt, menu
```

184 tests, including the polling loop with a mocked Bot API, voice routing, the delivery probe and
the transcription chain. No network and no bot token needed.

## Contributing

Green tests before a PR: `npm test`. Rules and what is easy to accept: [CONTRIBUTING.md](CONTRIBUTING.md).
Changes per version: [CHANGELOG.md](CHANGELOG.md).

## Philosophy

A personal tool, published because it might be useful to someone else.

- **One session, no routing.** Every feature that needs shared state between processes is a feature
  this bridge does not have, on purpose.
- **Readable beats complete.** 2.668 lines you can read in an hour, instead of 128.000 you cannot.
- **No roadmap, no support promises.** It is customized for one person's workflow; fork it and make
  it yours. Patches that keep it small are welcome, patches that add a subsystem are not.
- **Honest failures.** If the transcription does not work, the message says why instead of pretending.

## License

MIT. Original work © bytesbrains; fork modifications © BalTac. See [LICENSE](LICENSE).
