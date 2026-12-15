/**
 * Bottoni locali della tastiera Telegram + editor della tastiera stessa.
 *
 * Patch locale al fork: vedi `D:\openclaw\.pi-bridge\PATCHES.md` punto 3. Senza il patch
 * in `commands.ts`/`index.ts` il ponte funziona ma i bottoni non esistono; con il reinstall
 * del pacchetto questo file sparisce e va ricopiato.
 *
 * Le informazioni le produce `D:\openclaw\bin\tg-info.py` (sei sottocomandi, stdlib): il
 * ponte non deve sapere come si legge un file di sensori, e i bottoni devono rispondere in
 * meno di un secondo, senza far partire l'agente.
 */
import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as util from "node:util";
import { bridgeLog, sendMsg, sendPhoto, telegramApi } from "./helpers";

const execAsync = util.promisify(cp.exec);

const ROOT = process.env.PI_TELEGRAM_CWD || "D:\\openclaw";
const STATE = path.join(ROOT, "state", "tg");
const FILE = path.join(STATE, "keyboard.json");
const PYTHON = path.join(ROOT, "vision", "venv", "Scripts", "python.exe");
const INFO = path.join(ROOT, "bin", "tg-info.py");
// La powerstation parla BLE: `bleak` sta solo nel Python 3.10-32, non nel venv della vision.
const PYTHON_POWER = "C:\\Program Files (x86)\\Python310-32\\python.exe";
const POWER_SCRIPT = path.join(ROOT, "bin", "power.py");
const POWER_CACHE = path.join(ROOT, "state", "power", "last.json");
const POWER_MAX_AGE = 300;

// Grafico dei flussi: 36 ore è il massimo che resta leggibile su un telefono.
const CHART_SCRIPT = path.join(ROOT, "bin", "afery-chart.py");
const CHART_PNG = path.join(ROOT, "state", "tmp", "afery", "power-36h.png");
const CHART_MAX_AGE = 300;
// matplotlib sta solo in questo Python (installato con --user), non nel venv della vision.
const PYTHON_CHART = "C:\\Users\\openclaw\\AppData\\Roaming\\uv\\python\\cpython-3.12.16-windows-x86_64-none\\python.exe";

export interface LocalButton {
	id: string;
	label: string;
	command: string;
}

/** I sei bottoni che si possono accendere e spegnere. */
export const TOGGLES: LocalButton[] = [
	{ id: "temp", label: "🌡 Temp", command: "/temp" },
	{ id: "disco", label: "💾 Disco", command: "/disco" },
	{ id: "turno", label: "🌙 Turno", command: "/turno" },
	{ id: "carte", label: "✉️ Carte", command: "/carte" },
	{ id: "quake", label: "⛰ Quake", command: "/quake" },
	{ id: "sogno", label: "📖 Sogno", command: "/sogno" },
	{ id: "power", label: "🔋 Power", command: "/power" },
];

/** Riga sempre presente: fermare, proseguire, aprire l'editor. */
const FIXED_LABELS = ["⏸ Stop", "▶️ Go", "⚙️ Tastiera"];

export const LOCAL_COMMANDS = [...TOGGLES.map((b) => b.command), "/tastiera"];

// ── stato su disco ──────────────────────────────────────────────────

export function loadEnabled(): string[] {
	try {
		const raw = JSON.parse(fs.readFileSync(FILE, "utf8")) as { enabled?: string[] };
		if (Array.isArray(raw.enabled)) return raw.enabled.filter((id) => TOGGLES.some((b) => b.id === id));
	} catch {
		/* file assente o rotto: si parte da tutti accesi */
	}
	return TOGGLES.map((b) => b.id);
}

function saveEnabled(enabled: string[]): void {
	try {
		fs.mkdirSync(STATE, { recursive: true });
		fs.writeFileSync(FILE, JSON.stringify({ enabled }, null, 1), "utf8");
	} catch (e) {
		console.warn(`[telegram] tastiera non salvata: ${e instanceof Error ? e.message : e}`);
	}
}

// ── tastiera ────────────────────────────────────────────────────────

export function replyMarkup(enabled: string[] = loadEnabled()): object {
	const rows: { text: string }[][] = [];
	const on = TOGGLES.filter((b) => enabled.includes(b.id));
	for (let i = 0; i < on.length; i += 3) {
		rows.push(on.slice(i, i + 3).map((b) => ({ text: b.label })));
	}
	rows.push(FIXED_LABELS.map((text) => ({ text })));
	return { keyboard: rows, resize_keyboard: true, is_persistent: true };
}

function inlineFor(enabled: string[]): { text: string; callback_data: string }[][] {
	const rows = TOGGLES.map((b) => [
		{ text: `${enabled.includes(b.id) ? "✅" : "⬜"} ${b.label}`, callback_data: `lk:t:${b.id}` },
	]);
	rows.push([{ text: "✔️ Applica", callback_data: "lk:a" }]);
	return rows;
}

/** Un bottone della tastiera manda il suo etichetta: qui torna il comando. */
export function buttonFor(text: string): string | null {
	const clean = text.trim();
	const hit = TOGGLES.find((b) => b.label === clean);
	if (hit) return hit.command;
	if (clean === "⏸ Stop") return "/stop";
	if (clean === "▶️ Go") return "/go";
	if (clean === "⚙️ Tastiera") return "/tastiera";
	return null;
}

export async function openKeyboardEditor(): Promise<void> {
	const enabled = loadEnabled();
	await sendMsg("⌨️ Tastiera attuale", replyMarkup(enabled)).catch(() => {});
	await sendMsg(
		"<b>Tastiera</b>\nTocca un bottone per accenderlo o spegnerlo, poi <b>Applica</b>.\n" +
			"La riga Stop · Go · Tastiera resta sempre.",
		{ inline_keyboard: inlineFor(enabled) },
		"HTML",
	).catch(() => {});
}

/** Gestisce i callback `lk:` dell'editor. Ritorna true se il callback era nostro. */
export async function handleKeyboardCallback(cq: {
	id: string;
	data?: string;
	message?: { message_id: number; chat: { id: number } };
}): Promise<boolean> {
	const data = cq.data ?? "";
	bridgeLog(`tastiera: callback "${data}"`);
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
			// telegramApi manda un corpo JSON: qui passiamo l'oggetto. Telegram accetta
			// anche la stringa (sendMsg la usa così e funziona), ma l'oggetto è la forma
			// dichiarata dall'API e non lascia dubbi sul doppio passaggio.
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

// ── esecuzione delle informazioni ───────────────────────────────────

/** Età della cache in secondi; Infinity se non c'è. */
function cacheAge(): number {
	try {
		return (Date.now() - fs.statSync(POWER_CACHE).mtimeMs) / 1000;
	} catch {
		return Number.POSITIVE_INFINITY;
	}
}

/**
 * `/power` = stato della powerstation, sola lettura.
 * Una lettura BLE costa ~5 s (connessione + un blocco di 85 registri), quindi si mostra la
 * cache se è fresca e si avvisa prima di una lettura vera, sennò il silenzio sembra un guasto.
 */
async function powerStatus(arg?: string): Promise<string> {
	const forza = !!arg && /^(refresh|live|ora)$/i.test(arg);
	const stantia = forza || cacheAge() > POWER_MAX_AGE;
	if (stantia) await sendMsg("🔋 Leggo la powerstation (~5 s)…").catch(() => {});
	try {
		const { stdout } = await execAsync(
			`"${PYTHON_POWER}" "${POWER_SCRIPT}"${forza ? " --refresh" : ""}`,
			{ timeout: 60000, windowsHide: true },
		);
		return String(stdout || "").trim() || "nessun dato";
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		const out = (e as { stdout?: string }).stdout;
		return String(out || "").trim() || `powerstation: ${msg.slice(0, 200)}`;
	}
}

/**
 * Manda il grafico dei flussi accanto allo stato di `/power`.
 * Si rigenera solo se il PNG ha più di CHART_MAX_AGE secondi: una volta ogni tanto
 * costa 3-4 s di matplotlib, le altre volte si riallega lo stesso file.
 * Non deve mai far fallire il comando: il testo è già arrivato, il grafico è un di più.
 */
export async function sendPowerChart(caption?: string): Promise<boolean> {
	try {
		let fresco = false;
		try {
			const st = fs.statSync(CHART_PNG);
			fresco = Date.now() - st.mtimeMs < CHART_MAX_AGE * 1000;
		} catch {
			fresco = false;
		}
		if (!fresco) {
			fs.mkdirSync(path.dirname(CHART_PNG), { recursive: true });
			await execAsync(
				`"${PYTHON_CHART}" "${CHART_SCRIPT}" 36 "${CHART_PNG}"`,
				{ timeout: 120000, windowsHide: true },
			);
		}
		// Un messaggio solo: immagine + stato come didascalia. Telegram taglia le
		// didascalie a 1024 caratteri: il testo di /power ne usa ~250, ma la siepe resta.
		const testo = caption?.trim();
		const didascalia = testo
			? testo.length > 1000
				? `${testo.slice(0, 997)}…`
				: testo
			: "📈 flussi delle ultime 36 ore";
		await sendPhoto(CHART_PNG, didascalia);
		bridgeLog("grafico /power inviato");
		return true;
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		bridgeLog(`grafico /power fallito: ${msg.slice(0, 200)}`);
		return false;
	}
}

/** `/tastiera show` rimette i bottoni, `/tastiera hide` la toglie, senza argomento apre l'editor. */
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

export async function runInfoCommand(command: string): Promise<string> {
	const [head, ...args] = command.trim().split(/\s+/);
	const cmd = (head ?? "").toLowerCase();
	if (cmd === "/tastiera" || cmd === "/keyboard") {
		await keyboardCommand(args[0]);
		return "";
	}
	const name = cmd.replace(/^\//, "");
	if (name === "power") return await powerStatus(args[0]);
	try {
		const { stdout } = await execAsync(`"${PYTHON}" "${INFO}" ${name}`, {
			timeout: 20000,
			windowsHide: true,
		});
		return String(stdout || "").trim() || "nessun dato";
	} catch (e) {
		const msg = e instanceof Error ? e.message : String(e);
		return `errore nel comando ${name}: ${msg.slice(0, 200)}`;
	}
}
