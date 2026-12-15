# Changelog

All notable changes to this fork of `@bytesbrains/pi-telegram-bridge`. The fork starts from upstream
1.4.1, whose history is not available (the original repository is unreachable).

## Unreleased — a configurable keyboard

- The reply keyboard is data: the bridge ships the base pi-agent buttons (`📊 Status`, `📝 Sum`,
  `📁 Files`, `💾 Commit`, `🚀 Push`, `❓ Help` plus the fixed Stop / Go / Tastiera row) and a
  deployment adds its own in `state/tg/keyboard.json` — a `command` for the agent, or an `exec`
  script whose stdout is the reply (optional `announce` line, optional `photo` caption).
  Template: `keyboard.example.json`.
- `/tastiera [show|hide]` stays; the deployment-specific `/temp`, `/disco`, … commands and their
  scripts are no longer part of the repository — they are a `keyboard.json` away.

## Unreleased — keyboard, local commands, documents

- **Reply keyboard with local commands** (`src/local-buttons.ts`): a persistent Telegram keyboard
  with deterministic buttons (`/temp`, `/disco`, `/turno`, `/carte`, `/quake`, `/sogno`, `/power`)
  plus `/stop`, `/go` and `/tastiera`. Buttons send their label; `buttonFor()` maps it back to the
  command. `/tastiera` opens an inline editor that toggles each button; `/tastiera show|hide`
  shows or removes the keyboard.
- **Callback queries reach the keyboard**: `pollUpdates()` asks for `allowed_updates:
  ["message", "callback_query"]` and takes an optional `onCallback`; unclaimed callbacks stay with
  `telegram_ask`. The inline editor works from the background poller too, not only from a tool call.
- **Documents**: a `message.document` is downloaded to `%TEMP%\telegram-docs` and forwarded to the
  agent with path, MIME type, size and caption; `updateKind()` reports it as `documento` instead of
  dropping it as unknown.
- **A transient network failure no longer kills the process**: an `unhandledRejection` handler logs
  the error and keeps the bridge alive (a Telegram fetch timeout used to make pi exit).
- **`/power` is one message**: the 36 h chart with the status as caption; text alone only if the
  chart fails.

## Unreleased — formatting that arrives readable

- `sendMsg()` used to pass `parse_mode: undefined`, so any `<b>`, `<i>`, `<code>` the agent wrote
  reached the chat as literal characters. The bridge now looks at the text: if it contains tags
  Telegram understands, it sends with `parse_mode: HTML` and escapes the stray `<` and `&` that
  are not tags; if Telegram still refuses, it retries as plain text instead of losing the message.
  Verified against the Bot API: `entities: [bold, code]`; a body containing `5 < 6` goes out plain.

## Unreleased — philosophy

- README gained a *Philosophy* section: one session, readable beats complete, no roadmap, honest
  failures. It states what the project refuses to become, which is the part a fork most needs to know.

## 1.5.1 — positioning

- One-line identity in README, npm description, GitHub description and `llms.txt`:
  *lightweight Telegram control for a single pi session*. Measurable claim: 2.668 lines,
  zero runtime dependencies, no build step.
- npm keywords gained `lightweight` and `single-session`.

## 1.5.0 — first npm release (== git tag v1.4.1-baltac.5)

- Published to npm as `pi-telegram-bridge`, so `pi install npm:pi-telegram-bridge` works.
- README rewritten for discovery, `llms.txt`, `CHANGELOG.md`, `CONTRIBUTING.md`.

## 1.4.1-baltac.5 — delivery while the agent works, for real

- `sendUserMessage()` is `void` in pi 1.5.x and reports the busy state as a runtime error that cannot
  be caught. The bridge now registers `ctx.isIdle()` at session start and sends with `deliverAs` up
  front, instead of retrying after a failure that never reaches the caller.
- `setIdleProbe()` in `src/forward.ts`; probe failures are treated as idle.
- 4 new tests (busy, steer, idle, probe throwing).

## 1.4.1-baltac.4 — command menu published to Telegram

- `setMyCommands` on session start, built from the real command table: Telegram autocompletes the
  commands the bridge implements, not a stale menu inherited from another binding (`PI_TELEGRAM_SYNC_MENU=0`
  disables it).
- `/commands` accepted as an alias of `/help`.

## 1.4.1-baltac.3 — `/deliver`

- `/deliver` shows the active delivery mode; `/deliver steer` and `/deliver followUp` change it live,
  no restart.
- With `PI_TELEGRAM_ENV_FILE` set, the choice is written back to the env file and survives a reload.
- `/status` shows the active mode.

## 1.4.1-baltac.2 — queue messages during a run

- A Telegram message arriving while the agent is busy is no longer rejected with
  `Agent is already processing`: it is queued as `followUp` (default) or `steer`
  (`PI_TELEGRAM_DELIVER_AS`).
- Applied to text, photos, voice notes and slash commands.

## 1.4.1-baltac.1 — voice notes and pluggable STT

- Voice notes downloaded and transcribed before reaching the agent.
- `src/stt.ts`: provider chain with three stages — `http` (any OpenAI-compatible
  `/v1/audio/transcriptions` endpoint: whisper.cpp server, faster-whisper-server, whisper-asr-webservice,
  LocalAI, OpenAI, Groq, Mistral, DeepInfra, together.ai, Fireworks), `cmd` (any CLI, `{file}`
  placeholder), `agent` (path only, agent uses MCP or its own tool).
- Configurable origin prefix (`PI_TELEGRAM_ORIGIN_PREFIX`, default `[telegram]`).
- `telegram_send` uses Telegram Markdown parse.
- Tests: voice routing added, poll signature updated, suite green.

## 1.4.1 — upstream baseline

Polling listener, photo download, five tools, slash commands, offset persistence. Rebuilt from the
published npm tarball.
