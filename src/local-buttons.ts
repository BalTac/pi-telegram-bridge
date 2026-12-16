/**
 * The Telegram reply keyboard, its inline editor, and the buttons that answer locally.
 *
 * The keyboard is data: the bridge ships a small set of base buttons that drive a
 * pi-agent session (status, sum, files, commit, push, help) plus the fixed Stop / Go /
 * Tastiera row, and a deployment adds its own buttons in `state/tg/keyboard.json`
 * (under PI_TELEGRAM_CWD). `keyboard.example.json` in the repository root is the template:
 *
 *   {
 *     "enabled": ["status", "sum", "temp"],
 *     "buttons": [
 *       { "id": "temp",  "label": "🌡 Temp",  "exec": "python bin/sensors.py temp" },
 *       { "id": "power", "label": "🔋 Power", "announce": "reading the meter…",
 *         "exec": "python bin/power.py status", "photo": "state/out/power.png" }
 *     ]
 *   }
 *
 * A button is either:
 *   - command: the text a tap sends (a slash command, or a prompt for the agent);
 *   - exec:    a shell command the bridge runs itself — no agent turn — and its stdout
 *              is the reply. Optional "announce" is sent if it still runs after 2 s; optional
 *              "photo" is sent with the stdout as caption, when the file exists.
 */
import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as util from "node:util";
import { bridgeLog, editMessagePhoto, sendMsg, sendPhoto, telegramApi } from "./helpers";

const execAsync = util.promisify(cp.exec);

const ROOT = process.env.PI_TELEGRAM_CWD || process.cwd();
const STATE = path.join(ROOT, "state", "tg");
const FILE = path.join(STATE, "keyboard.json");

export interface LocalButton {
	id: string;
	label: string;
	/** What a tap sends: a slash command or a prompt for the agent. */
	command?: string;
	/** A shell command the bridge runs itself; stdout is the reply. */
	exec?: string;
	/** An image to send with the stdout as caption (only with exec). */
	photo?: string;
	/** A line sent before a slow exec. */
	announce?: string;
	/**
	 * PATCH 16/12/2026: un file da cui leggere l'etichetta al momento di disegnare la
	 * tastiera. Serve ai tasti che riflettono uno stato (es. "✅ Netwatch ON"): il
	 * comando scrive il file e rimanda la tastiera, e il tasto cambia testo da solo.
	 * Relativo a PI_TELEGRAM_CWD se non e' un percorso assoluto.
	 */
	label_file?: string;
	/**
	 * PATCH 16/12/2026: con un tasto `exec` + `photo`, il messaggio esce con un
	 * bottone inline con questa etichetta (es. "♻️ Aggiorna"). Il tocco rifà
	 * l'exec (con in coda " --refresh") e modifica il messaggio stesso: foto con
	 * editMessageMedia, didascalia nuova, stesso bottone.
	 */
	refresh?: string;
}

/** The buttons that drive a pi-agent session from the phone. */
export const BASE_BUTTONS: LocalButton[] = [
	{ id: "status", label: "📊 Status", command: "/status" },
	{ id: "sum", label: "📝 Sum", command: "/sum" },
	{ id: "files", label: "📁 Files", command: "/files" },
	{ id: "commit", label: "💾 Commit", command: "/commit" },
	{ id: "push", label: "🚀 Push", command: "/push" },
	{ id: "help", label: "❓ Help", command: "/help" },
];

/** The row that is always there: stop, go on, open the editor. */
const FIXED_BUTTONS: LocalButton[] = [
	{ id: "stop", label: "⏸ Stop", command: "/stop" },
	{ id: "go", label: "▶️ Go", command: "/go" },
	{ id: "tastiera", label: "⚙️ Tastiera", command: "/tastiera" },
];

function isButton(x: unknown): x is LocalButton {
	const b = x as Partial<LocalButton> | null;
	return (
		!!b &&
		typeof b.id === "string" &&
		b.id.length > 0 &&
		typeof b.label === "string" &&
		b.label.length > 0 &&
		(typeof b.command === "string" || typeof b.exec === "string")
	);
}

function readConfig(): { enabled?: unknown; buttons?: unknown } {
	try {
		return JSON.parse(fs.readFileSync(FILE, "utf8")) as { enabled?: unknown; buttons?: unknown };
	} catch {
		return {};
	}
}

/** Custom buttons declared in state/tg/keyboard.json ("buttons"), validated. */
export function customButtons(): LocalButton[] {
	const raw = readConfig();
	return Array.isArray(raw.buttons) ? raw.buttons.filter(isButton) : [];
}

/** L'etichetta da un file (label_file), se c'e' e non e' vuoto. */
function labelFromFile(b: LocalButton): string {
	if (!b.label_file) return b.label;
	try {
		const f = path.isAbsolute(b.label_file) ? b.label_file : path.join(ROOT, b.label_file);
		const t = fs.readFileSync(f, "utf8").trim();
		return t || b.label;
	} catch {
		return b.label;
	}
}

/** Base buttons + deployment buttons, unique by id (a custom id replaces a base one). */
export function buttons(): LocalButton[] {
	const out: LocalButton[] = [];
	for (const b of [...BASE_BUTTONS, ...customButtons()]) {
		const i = out.findIndex((x) => x.id === b.id);
		if (i >= 0) out[i] = b;
		else out.push(b);
	}
	return out.map((b) => (b.label_file ? { ...b, label: labelFromFile(b) } : b));
}

// ── stato su disco ──────────────────────────────────────────────────

export function loadEnabled(): string[] {
	const raw = readConfig();
	if (Array.isArray(raw.enabled)) {
		const known = new Set(buttons().map((b) => b.id));
		return raw.enabled.map(String).filter((id) => known.has(id));
	}
	return buttons().map((b) => b.id);
}

function saveEnabled(enabled: string[]): void {
	try {
		fs.mkdirSync(STATE, { recursive: true });
		const raw = readConfig();
		fs.writeFileSync(FILE, JSON.stringify({ ...raw, enabled }, null, 1), "utf8");
	} catch (e) {
		console.warn(`[telegram] tastiera non salvata: ${e instanceof Error ? e.message : e}`);
	}
}

// ── tastiera ────────────────────────────────────────────────────────

export function replyMarkup(enabled: string[] = loadEnabled()): object {
	const rows: { text: string }[][] = [];
	const on = buttons().filter((b) => enabled.includes(b.id));
	for (let i = 0; i < on.length; i += 3) {
		rows.push(on.slice(i, i + 3).map((b) => ({ text: b.label })));
	}
	rows.push(FIXED_BUTTONS.map((b) => ({ text: b.label })));
	return { keyboard: rows, resize_keyboard: true, is_persistent: true };
}

function inlineFor(enabled: string[]): { text: string; callback_data: string }[][] {
	const rows = buttons().map((b) => [
		{ text: `${enabled.includes(b.id) ? "✅" : "⬜"} ${b.label}`, callback_data: `lk:t:${b.id}` },
	]);
	rows.push([{ text: "✔️ Applica", callback_data: "lk:a" }]);
	return rows;
}

/** A keyboard button sends its label: here the label becomes the button again. */
export function findButton(text: string): LocalButton | null {
	const clean = text.trim();
	return [...buttons(), ...FIXED_BUTTONS].find((b) => b.label === clean) ?? null;
}

/** The text a tap sends, for buttons that talk to the bridge or to the agent. */
export function buttonFor(text: string): string | null {
	return findButton(text)?.command ?? null;
}

/** L'inline keyboard del tasto "aggiorna": c'è solo se il tasto lo dichiara. */
function refreshMarkup(btn: LocalButton): Record<string, unknown> | undefined {
	if (!btn.refresh) return undefined;
	return {
		inline_keyboard: [[{ text: btn.refresh, callback_data: `rf:${btn.id}` }]],
	};
}

/** Runs an `exec` button: stdout is the reply, an optional photo is the message. */
export async function runLocalButton(btn: LocalButton): Promise<void> {
	if (!btn.exec) return;
	// The announce line is sent only if the command is still running after 2 s:
	// a cached answer needs no warning, a slow sensor does.
	const timer = btn.announce
		? setTimeout(() => void sendMsg(btn.announce!).catch(() => {}), 2000)
		: null;
	let out = "";
	try {
		const { stdout } = await execAsync(btn.exec, {
			cwd: ROOT,
			timeout: 60000,
			windowsHide: true,
		});
		out = String(stdout || "").trim();
	} catch (e) {
		const err = e as { stdout?: string; message?: string };
		out =
			String(err.stdout || "").trim() ||
			`errore nel comando ${btn.id}: ${(err.message ?? String(e)).slice(0, 200)}`;
	} finally {
		if (timer) clearTimeout(timer);
	}
	bridgeLog(`tastiera: eseguito ${btn.id}`);
	if (btn.photo && fs.existsSync(btn.photo)) {
		const caption = out.length > 1000 ? `${out.slice(0, 997)}…` : out;
		try {
			await sendPhoto(btn.photo, caption || btn.label, refreshMarkup(btn));
			return;
		} catch (e) {
			bridgeLog(`tastiera: foto ${btn.id} fallita: ${e instanceof Error ? e.message : e}`);
		}
	}
	await sendMsg(out || "nessun dato").catch(() => {});
}

export async function openKeyboardEditor(): Promise<void> {
	const enabled = loadEnabled();
	await sendMsg("⌨️ Tastiera attuale", replyMarkup(enabled)).catch(() => {});
	await sendMsg(
		"<b>Tastiera</b>\nTocca un bottone per accenderlo o spegnerlo, poi <b>Applica</b>.\n" +
			"La riga Stop · Go · Tastiera resta sempre.\n" +
			"Altri bottoni: <code>state/tg/keyboard.json</code> (template: keyboard.example.json).",
		{ inline_keyboard: inlineFor(enabled) },
		"HTML",
	).catch(() => {});
}

/**
 * `rf:<id>`: il tasto "♻️ Aggiorna" sotto un messaggio con foto (PATCH 16/12/2026).
 * Rifà l'exec del tasto con " --refresh" in coda, poi modifica il messaggio
 * originale: editMessageMedia per la foto (col caption nuovo), editMessageText
 * quando la foto non c'è. Il bottone resta attaccato anche al messaggio nuovo.
 */
async function handleRefreshCallback(
	cq: { id: string; message?: { message_id: number; chat: { id: number } } },
	id: string,
): Promise<boolean> {
	const btn = buttons().find((b) => b.id === id);
	await telegramApi("answerCallbackQuery", {
		callback_query_id: cq.id,
		text: "aggiorno…",
	}).catch(() => {});
	if (!btn?.exec || !cq.message) return true;
	let out = "";
	try {
		const { stdout } = await execAsync(`${btn.exec} --refresh`, {
			cwd: ROOT,
			timeout: 60000,
			windowsHide: true,
		});
		out = String(stdout || "").trim();
	} catch (e) {
		const err = e as { stdout?: string; message?: string };
		out = String(err.stdout || "").trim() || `errore: ${(err.message ?? String(e)).slice(0, 200)}`;
	}
	bridgeLog(`tastiera: aggiornato ${id}`);
	const markup = refreshMarkup(btn);
	const chatId = cq.message.chat.id;
	const messageId = cq.message.message_id;
	if (btn.photo && fs.existsSync(btn.photo)) {
		try {
			await editMessagePhoto(chatId, messageId, btn.photo, out.slice(0, 1000) || btn.label, markup);
			return true;
		} catch (e) {
			bridgeLog(`aggiorna: editMessageMedia fallita: ${e instanceof Error ? e.message : e}`);
		}
	}
	await telegramApi("editMessageText", {
		chat_id: chatId,
		message_id: messageId,
		text: out || btn.label,
		parse_mode: "HTML",
		reply_markup: markup,
	}).catch(() => {});
	return true;
}

/** Handles the `lk:` callbacks of the keyboard editor. Returns true if it was ours. */
export async function handleKeyboardCallback(cq: {
	id: string;
	data?: string;
	message?: { message_id: number; chat: { id: number } };
}): Promise<boolean> {
	const data = cq.data ?? "";
	bridgeLog(`tastiera: callback "${data}"`);
	if (data.startsWith("rf:")) return await handleRefreshCallback(cq, data.slice(3));
	if (!data.startsWith("lk:")) return false;
	const enabled = loadEnabled();
	try {
		if (data.startsWith("lk:t:")) {
			const id = data.slice(5);
			const was = enabled.includes(id);
			const next = was ? enabled.filter((x) => x !== id) : [...enabled, id];
			saveEnabled(next);
			await telegramApi("answerCallbackQuery", {
				callback_query_id: cq.id,
				text: was ? `spento: ${id}` : `acceso: ${id}`,
			});
			await telegramApi("editMessageReplyMarkup", {
				chat_id: cq.message?.chat.id,
				message_id: cq.message?.message_id,
				reply_markup: { inline_keyboard: inlineFor(next) },
			});
			return true;
		}
		if (data === "lk:a") {
			await telegramApi("answerCallbackQuery", {
				callback_query_id: cq.id,
				text: "tastiera aggiornata",
			});
			await sendMsg("✔️ Tastiera aggiornata.", replyMarkup(enabled));
			return true;
		}
	} catch (e) {
		console.warn(`[telegram] callback tastiera: ${e instanceof Error ? e.message : e}`);
		return true;
	}
	return true;
}

/** `/tastiera show` puts the buttons back, `/tastiera hide` removes them, no argument opens the editor. */
export function keyboardAction(sub?: string): "show" | "hide" | "editor" {
	const s = (sub ?? "").trim().toLowerCase();
	if (s === "hide" || s === "off") return "hide";
	if (s === "show" || s === "on") return "show";
	return "editor";
}

async function keyboardCommand(sub?: string): Promise<void> {
	const action = keyboardAction(sub);
	if (action === "hide") {
		// Con la tastiera sparisce anche il bottone "Tastiera": per riaverla si scrive /tastiera show.
		await sendMsg("⌨️ Tastiera nascosta. Per riaverla: /tastiera show", {
			remove_keyboard: true,
		}).catch(() => {});
		return;
	}
	if (action === "show") {
		await sendMsg("⌨️ Tastiera ripristinata.", replyMarkup()).catch(() => {});
		return;
	}
	await openKeyboardEditor();
}

// ── /netwatch (PATCH 16/12/2026) ────────────────────────────────────

const NW_PY = path.join(ROOT, "vision", "venv", "Scripts", "python.exe");
const NW_CTL = path.join(ROOT, "bin", "netwatch-ctl.py");
const NW_PNG = path.join(ROOT, "state", "tmp", "netwatch-48h.png");

/**
 * `/netwatch` → panorama + grafico delle ultime 48 h; `/netwatch on|off` → accende
 * o spegne la sentinella. La logica sta in bin/netwatch-ctl.py (che scrive anche
 * l'etichetta del tasto). Dopo ogni comando la tastiera viene rimandata, così il
 * testo del tasto (label_file) è subito quello nuovo.
 */
export async function runNetwatchCommand(text: string): Promise<void> {
	const sub = (text.trim().split(/\s+/)[1] ?? "").toLowerCase();
	const arg = sub === "on" || sub === "off" ? sub : "report";
	let out = "";
	try {
		const { stdout } = await execAsync(`"${NW_PY}" "${NW_CTL}" ${arg}`, {
			cwd: ROOT,
			timeout: 90000,
			windowsHide: true,
		});
		out = String(stdout || "").trim();
	} catch (e) {
		const err = e as { stdout?: string; message?: string };
		out = String(err.stdout || "").trim() || `errore netwatch: ${(err.message ?? String(e)).slice(0, 200)}`;
	}
	bridgeLog(`netwatch: ${arg}`);
	try {
		await sendMsg(out || "nessun dato", replyMarkup());
	} catch {
		await sendMsg(out || "nessun dato").catch(() => {});
	}
	if (arg === "report" && fs.existsSync(NW_PNG)) {
		await sendPhoto(NW_PNG).catch(() => {});
	}
}

/** Handler for the `/tastiera [show|hide]` slash command. */
export async function runKeyboardCommand(text: string): Promise<void> {
	const sub = text.trim().split(/\s+/)[1];
	await keyboardCommand(sub);
}
