/**
 * pi-telegram-bridge — Telegram API Helpers
 */
const BASE_URL = "https://api.telegram.org/bot";

// ── Config ──────────────────────────────────────────────────────────

export function getToken(): string {
	const tok = process.env.TELEGRAM_BOT_TOKEN;
	if (!tok) throw new Error("TELEGRAM_BOT_TOKEN not set");
	return tok;
}

export function getChatId(): string {
	const id = process.env.TELEGRAM_CHAT_ID;
	if (!id) throw new Error("TELEGRAM_CHAT_ID not set");
	return id;
}

// ── API ─────────────────────────────────────────────────────────────

export async function telegramApi(
	method: string,
	body: Record<string, unknown>,
): Promise<unknown> {
	const url = `${BASE_URL}${getToken()}/${method}`;
	const res = await fetch(url, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	if (!res.ok) {
		throw new Error(`Telegram API ${res.status}: ${await res.text()}`);
	}
	return res.json();
}

// ── Formattazione ───────────────────────────────────────────────────

const TAG_RE =
	/<\/?(?:b|strong|i|em|u|ins|s|strike|del|code|pre|a|blockquote|tg-spoiler|span)\b[^>]*>/i;

/** Il testo usa tag che Telegram conosce? Se sì, va mandato con parse_mode HTML. */
export function looksLikeHtml(text: string): boolean {
	return TAG_RE.test(text);
}

/**
 * Lascia i tag veri e trasforma in entità i `<` e le `&` che non lo sono: così un
 * messaggio con dentro "a < b" non fa fallire la consegna, e i tag renderizzati
 * non finiscono a schermo come testo.
 */
export function sanitizeHtml(text: string): string {
	return text
		.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g, "&amp;")
		.replace(/<(?![a-zA-Z/!])/g, "&lt;");
}

// ── Registro ────────────────────────────────────────────────────────

/**
 * Una riga per ogni messaggio che entra: tipo, esito. Senza questo, un messaggio
 * scartato (audio file, sticker, video, documento) sparisce senza lasciare traccia
 * e l'unica versione dei fatti è la memoria di chi l'ha mandato.
 */
let _fs: typeof import("node:fs") | null = null;
function awaitFs(): typeof import("node:fs") {
	// import sincrono al primo uso: helpers.ts viene caricato anche dai test
	if (!_fs) _fs = process.getBuiltinModule?.("node:fs") as typeof import("node:fs");
	if (!_fs) throw new Error("node:fs non disponibile");
	return _fs;
}

export function bridgeLog(line: string): void {
	try {
			const fs = awaitFs();
		const dir = `${process.cwd()}/state/logs`;
		fs.mkdirSync(dir, { recursive: true });
		fs.appendFileSync(`${dir}/bridge.log`, `[${new Date().toISOString()}] ${line}\n`);
	} catch {
		// il registro non deve mai fermare il ponte
	}
}

/** Il tipo di messaggio, per il registro: quelli gestiti e quelli che cadono nel vuoto. */
export function updateKind(m: Record<string, unknown>): string {
	if (m.voice) return "voce";
	if (m.photo) return "foto";
	// PATCH LOCALE 2026-12-14: i documenti hanno un gestore, non sono piu' "scartati".
	if (m.document) return "documento";
	// PATCH LOCALE 2026-12-15: anche il resto degli allegati ha un gestore (onExtra).
	if (m.sticker) return "sticker";
	if (m.location && !m.venue) return "posizione";
	if (m.venue) return "luogo";
	if (m.contact) return "contatto";
	if (m.poll) return "sondaggio";
	if (m.dice) return `dado ${String((m.dice as { value?: number }).value ?? "?")}`;
	if (m.video_note) return "video-nota";
	if (m.video) return "video";
	if (m.audio) return "audio";
	if (m.animation) return "animazione";
	if (m.text) return `testo ${String(m.text).length} char`;
	for (const k of ["story"]) {
		if (m[k]) return `IGNORATO (${k})`;
	}
	return "IGNORATO (senza testo)";
}

// ── Messaging ───────────────────────────────────────────────────────

export async function sendMsg(
	text: string,
	replyMarkup?: object,
	parseMode: "Markdown" | "HTML" | undefined = undefined,
): Promise<number> {
	// Interprete flessibile: se il testo contiene tag HTML e nessuno ha chiesto un
	// parse_mode esplicito, si manda in HTML. Se Telegram lo rifiuta, si riprova
	// in testo puro senza perdere il messaggio.
	const mode = parseMode ?? (looksLikeHtml(text) ? "HTML" : undefined);
	const body: Record<string, unknown> = {
		chat_id: getChatId(),
		text: mode === "HTML" ? sanitizeHtml(text) : text,
	};
	if (mode) body.parse_mode = mode;
	if (replyMarkup) body.reply_markup = JSON.stringify(replyMarkup);
	try {
		const r = (await telegramApi("sendMessage", body)) as {
			ok: boolean;
			result: { message_id: number };
		};
		return r.result.message_id;
	} catch (e: unknown) {
		// Retry senza parse_mode se la formattazione ha causato un 400
		const msg = e instanceof Error ? e.message : String(e);
		if (mode && msg.includes("400") && (msg.includes("parse") || msg.includes("entity"))) {
			delete body.parse_mode;
			body.text = text;
			const r2 = (await telegramApi("sendMessage", body)) as {
				ok: boolean;
				result: { message_id: number };
			};
			return r2.result.message_id;
		}
		throw e;
	}}

// ── Photo / File Support ────────────────────────────────────────────

/**
 * Get a Telegram file URL for downloading.
 * Returns { file_path } from the getFile API.
 */
export async function getFileUrl(fileId: string): Promise<string | null> {
	const token = getToken();
	try {
		const res = await fetch(
			`${BASE_URL}${token}/getFile`,
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ file_id: fileId }),
			},
		);
		if (!res.ok) return null;
		const data = (await res.json()) as {
			ok: boolean;
			result: { file_path: string };
		};
		if (!data.ok || !data.result?.file_path) return null;
		return `https://api.telegram.org/file/bot${token}/${data.result.file_path}`;
	} catch {
		return null;
	}
}

/**
 * Download a Telegram file to a local path.
 * Returns the file path on success, null on failure.
 * Creates parent directories automatically.
 */
export async function downloadFile(fileId: string, destPath: string): Promise<string | null> {
	try {
		const fileUrl = await getFileUrl(fileId);
		if (!fileUrl) return null;
		const res = await fetch(fileUrl);
		if (!res.ok) return null;
		const buffer = Buffer.from(await res.arrayBuffer());
		const path = await import("node:path");
		const fsPromises = await import("node:fs/promises");
		const dir = path.dirname(destPath);
		await fsPromises.mkdir(dir, { recursive: true });
		await fsPromises.writeFile(destPath, buffer);
		return destPath;
	} catch {
		return null;
	}
}

/**
 * Send a photo to the Telegram chat.
 * Supports sending from a local file path or a remote URL.
 */
export async function sendPhoto(
	photoPath: string,
	caption?: string,
	replyMarkup?: Record<string, unknown>,
): Promise<number> {
	const fs = await import("node:fs/promises");
	let fileData: Buffer;
	let filename: string;

	// Check if it's a URL
	if (photoPath.startsWith("http://") || photoPath.startsWith("https://")) {
		filename = "photo.jpg";
		const res = await fetch(photoPath);
		if (!res.ok) throw new Error(`Failed to fetch photo: ${res.status}`);
		fileData = Buffer.from(await res.arrayBuffer());
	} else {
		filename = photoPath;
		fileData = await fs.readFile(photoPath);
	}

	const token = getToken();
	const formData = new FormData();
	formData.set("chat_id", getChatId());
	const blob = new Blob([fileData] as any);
	formData.set("photo", blob, filename);
	if (caption) {
		formData.set("caption", caption);
		formData.set("parse_mode", "HTML");
	}
	if (replyMarkup) {
		formData.set("reply_markup", JSON.stringify(replyMarkup));
	}

	const url = `${BASE_URL}${token}/sendPhoto`;
	const res = await fetch(url, {
		method: "POST",
		body: formData,
	});

	if (!res.ok) {
		const errText = await res.text();
		// Retry without caption if parse_mode caused a 400
		if (caption && res.status === 400 && (errText.includes("parse") || errText.includes("entity"))) {
			return sendPhoto(photoPath, undefined, replyMarkup);
		}
		throw new Error(`sendPhoto failed: ${res.status} ${errText}`);
	}

	const data = (await res.json()) as {
		ok: boolean;
		result: { message_id: number };
	};
	return data.result.message_id;
}

/**
 * Sostituisce la foto di un messaggio già inviato (editMessageMedia, 16/12/2026).
 *
 * Telegram non accetta un file_id nuovo in JSON se va ricaricato: si rimanda il
 * file in multipart con `media` = {"type":"photo","media":"attach://photo"} e il
 * campo `photo` col file. La didascalia viaggia dentro `media`; `reply_markup`
 * resta un campo a parte. Ritorna true se il messaggio è stato modificato.
 */
export async function editMessagePhoto(
	chatId: number | string,
	messageId: number,
	photoPath: string,
	caption?: string,
	replyMarkup?: Record<string, unknown>,
): Promise<boolean> {
	const fs = await import("node:fs/promises");
	const pathMod = await import("node:path");
	const fileData = await fs.readFile(photoPath);
	const media: Record<string, unknown> = {
		type: "photo",
		media: "attach://photo",
	};
	if (caption) {
		media.caption = caption;
		media.parse_mode = "HTML";
	}
	const form = new FormData();
	form.set("chat_id", String(chatId));
	form.set("message_id", String(messageId));
	form.set("media", JSON.stringify(media));
	form.set("photo", new Blob([fileData] as any), pathMod.basename(photoPath));
	if (replyMarkup) form.set("reply_markup", JSON.stringify(replyMarkup));
	const url = `${BASE_URL}${getToken()}/editMessageMedia`;
	const res = await fetch(url, { method: "POST", body: form });
	if (!res.ok) {
		throw new Error(`editMessageMedia failed: ${res.status} ${await res.text()}`);
	}
	return true;
}

/**
 * Send any file as a Telegram document. Local paths only: the point is shipping a
 * file that is already on disk (plans, logs, reports), not proxying the web.
 * Bot API caps documents at 50 MB — say so instead of failing with a 413.
 */
export async function sendFile(filePath: string, caption?: string): Promise<number> {
	const fs = await import("node:fs/promises");
	const path = await import("node:path");
	const stat = await fs.stat(filePath).catch(() => null);
	if (!stat || !stat.isFile()) throw new Error(`not a file: ${filePath}`);
	if (stat.size > 50 * 1024 * 1024) {
		throw new Error(`file too large for Telegram (${Math.round(stat.size / 1048576)} MB, max 50)`);
	}

	const formData = new FormData();
	formData.set("chat_id", getChatId());
	formData.set(
		"document",
		new Blob([await fs.readFile(filePath)] as any),
		path.basename(filePath),
	);
	if (caption) {
		formData.set("caption", caption);
		formData.set("parse_mode", "HTML");
	}

	const token = getToken();
	const res = await fetch(`${BASE_URL}${token}/sendDocument`, { method: "POST", body: formData });
	if (!res.ok) {
		const errText = await res.text();
		// Un parse_mode sbagliato non deve impedire la consegna del file.
		if (caption && res.status === 400 && (errText.includes("parse") || errText.includes("entity"))) {
			return sendFile(filePath);
		}
		throw new Error(`sendFile failed: ${res.status} ${errText}`);
	}

	const data = (await res.json()) as { ok: boolean; result: { message_id: number } };
	return data.result.message_id;
}

// ── Posizione, luogo, sondaggio, allegati generici (PATCH 15/12) ────

/** Bottone: un punto sulla mappa (sendLocation). */
export async function sendLocation(latitude: number, longitude: number): Promise<number> {
	const r = (await telegramApi("sendLocation", {
		chat_id: getChatId(),
		latitude,
		longitude,
	})) as { ok: boolean; result: { message_id: number } };
	return r.result.message_id;
}

/** Un luogo con nome e indirizzo (sendVenue). */
export async function sendVenue(
	latitude: number,
	longitude: number,
	title: string,
	address: string,
): Promise<number> {
	const r = (await telegramApi("sendVenue", {
		chat_id: getChatId(),
		latitude,
		longitude,
		title,
		address,
	})) as { ok: boolean; result: { message_id: number } };
	return r.result.message_id;
}

export interface PollInput {
	question: string;
	options: string[];
	anonymous?: boolean;
	type?: "regular" | "quiz";
	correctOptionId?: number;
	explanation?: string;
	allowsMultipleAnswers?: boolean;
}

/**
 * Un sondaggio (sendPoll). La risposta arriva come update `poll_answer` (vedi
 * `PollAnswer` e `onPollAnswer` in pollUpdates): il ponte la inoltra all'agente.
 * Per un quiz servono `type: "quiz"` e `correctOptionId`.
 */
export async function sendPoll(
	p: PollInput,
): Promise<{ messageId: number; pollId?: string }> {
	const opts = p.options.map((o) => o.trim()).filter(Boolean);
	if (opts.length < 2 || opts.length > 10) {
		throw new Error(`un sondaggio vuole da 2 a 10 opzioni (ne ho ${opts.length})`);
	}
	if (opts.length > 100) throw new Error("opzione troppo lunga");
	const body: Record<string, unknown> = {
		chat_id: getChatId(),
		question: p.question,
		options: opts,
		is_anonymous: p.anonymous ?? true,
	};
	if (p.type === "quiz") {
		body.type = "quiz";
		if (p.correctOptionId !== undefined) body.correct_option_id = p.correctOptionId;
		if (p.explanation) body.explanation = p.explanation;
	} else if (p.allowsMultipleAnswers) {
		body.allows_multiple_answers = true;
	}
	const r = (await telegramApi("sendPoll", body)) as {
		ok: boolean;
		result: { message_id: number; poll?: { id?: string } };
	};
	return { messageId: r.result.message_id, pollId: r.result.poll?.id };
}

export type MediaKind =
	| "photo"
	| "video"
	| "animation"
	| "audio"
	| "voice"
	| "sticker"
	| "document";

const MEDIA_FIELD: Record<MediaKind, { method: string; field: string }> = {
	photo: { method: "sendPhoto", field: "photo" },
	video: { method: "sendVideo", field: "video" },
	animation: { method: "sendAnimation", field: "animation" },
	audio: { method: "sendAudio", field: "audio" },
	voice: { method: "sendVoice", field: "voice" },
	sticker: { method: "sendSticker", field: "sticker" },
	document: { method: "sendDocument", field: "document" },
};

export interface MediaOptions {
	caption?: string;
	duration?: number;
	title?: string;
	performer?: string;
}

/**
 * Un allegato qualsiasi dal disco: foto, video, animazione, audio, vocale, sticker
 * o documento. Una porta sola perché il multipart è sempre lo stesso e la mappa
 * kind -> metodo è la sola differenza.
 */
export async function sendMedia(
	kind: MediaKind,
	filePath: string,
	opts: MediaOptions = {},
): Promise<number> {
	const fs = await import("node:fs/promises");
	const path = await import("node:path");
	const spec = MEDIA_FIELD[kind];
	if (!spec) throw new Error(`tipo di allegato sconosciuto: ${kind}`);
	const stat = await fs.stat(filePath).catch(() => null);
	if (!stat || !stat.isFile()) throw new Error(`not a file: ${filePath}`);
	if (stat.size > 50 * 1024 * 1024) {
		throw new Error(`file too large for Telegram (${Math.round(stat.size / 1048576)} MB, max 50)`);
	}
	const formData = new FormData();
	formData.set("chat_id", getChatId());
	formData.set(
		spec.field,
		new Blob([await fs.readFile(filePath)] as any),
		path.basename(filePath),
	);
	if (opts.caption && kind !== "sticker") {
		formData.set("caption", opts.caption);
		formData.set("parse_mode", "HTML");
	}
	if (opts.duration !== undefined && (kind === "video" || kind === "audio" || kind === "voice" || kind === "animation")) {
		formData.set("duration", String(opts.duration));
	}
	if (opts.title && kind === "audio") formData.set("title", opts.title);
	if (opts.performer && kind === "audio") formData.set("performer", opts.performer);

	const res = await fetch(`${BASE_URL}${getToken()}/${spec.method}`, {
		method: "POST",
		body: formData,
	});
	if (!res.ok) {
		const errText = await res.text();
		if (opts.caption && res.status === 400 && (errText.includes("parse") || errText.includes("entity"))) {
			const { caption: _drop, ...rest } = opts;
			return sendMedia(kind, filePath, rest);
		}
		throw new Error(`${spec.method} failed: ${res.status} ${errText}`);
	}
	const data = (await res.json()) as { ok: boolean; result: { message_id: number } };
	return data.result.message_id;
}

export async function pollReply(
	sentId: number,
	chatId: string,
	timeoutMs: number,
): Promise<string | null> {
	const token = getToken();
	const deadline = Date.now() + timeoutMs;

	// Drain pending updates to start fresh
	let lastId = 0;
	try {
		const drain = await fetch(`${BASE_URL}${token}/getUpdates`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ timeout: 0 }),
		});
		if (drain.ok) {
			const d = (await drain.json()) as {
				ok: boolean;
				result: Array<{ update_id: number }>;
			};
			if (d.ok && d.result.length > 0) {
				lastId = d.result[d.result.length - 1].update_id;
			}
		}
	} catch {
		/* ignore drain errors */
	}

	while (Date.now() < deadline) {
		const res = await fetch(`${BASE_URL}${token}/getUpdates`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ offset: lastId + 1, timeout: 5 }),
		});
		if (!res.ok) {
			await new Promise((r) => setTimeout(r, 3000));
			continue;
		}
		const data = (await res.json()) as {
			ok: boolean;
			result: Array<{
				update_id: number;
				message?: {
					message_id: number;
					chat: { id: number };
					text?: string;
				};
				callback_query?: {
					id: string;
					message: { message_id: number; chat: { id: number } };
					data: string;
				};
			}>;
		};
		if (!data.ok) {
			await new Promise((r) => setTimeout(r, 2000));
			continue;
		}
		for (const u of data.result) {
			lastId = u.update_id;
			// Check for text reply
			if (
				u.message &&
				u.message.chat.id === Number(chatId) &&
				u.message.message_id > sentId &&
				u.message.text
			) {
				return u.message.text;
			}
			// Check for callback query (inline button)
			if (
				u.callback_query &&
				u.callback_query.message.chat.id === Number(chatId)
			) {
				await telegramApi("answerCallbackQuery", {
					callback_query_id: u.callback_query.id,
				});
				return u.callback_query.data;
			}
		}
		await new Promise((r) => setTimeout(r, 2000));
	}
	return null; // timeout
}

// ── Listener State ──────────────────────────────────────────────────

export async function getBotId(): Promise<number | null> {
	try {
		const r = (await telegramApi("getMe", {})) as { result: { id: number } };
		return r.result.id;
	} catch {
		return null;
	}
}

export async function seedLastUpdateId(
	lastUpdateId: number,
	signal?: AbortSignal,
): Promise<number> {
	if (lastUpdateId !== 0) return lastUpdateId;
	const token = getToken();
	try {
		const res = await fetch(`${BASE_URL}${token}/getUpdates`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ timeout: 0 }),
			signal,
		});
		if (res.ok) {
			const d = (await res.json()) as {
				ok: boolean;
				result: Array<{ update_id: number }>;
			};
			if (d.ok && d.result.length > 0) {
				return d.result[d.result.length - 1].update_id;
			}
		}
	} catch {
		/* ignore */
	}
	return lastUpdateId;
}

/**
 * The message the human replied to, on Telegram, with the keyboard quote feature.
 * Kept as data: the caller decides what to download and how to describe it.
 */
export interface QuotedMessage {
	/** Message id in the chat, useful to mention it back. */
	messageId: number;
	/** Display name of who wrote the quoted message. */
	from?: string;
	kind:
		| "text"
		| "photo"
		| "voice"
		| "audio"
		| "video"
		| "video_note"
		| "document"
		| "sticker"
		| "location"
		| "venue"
		| "contact"
		| "poll"
		| "other";
	/** Text body, or the caption for media. */
	text?: string;
	/** Media to download, when the quote is not text. */
	fileId?: string;
	/** Duration in seconds for voice/audio/video notes. */
	duration?: number;
	/** Original file name, when Telegram sends one (documents). */
	fileName?: string;
	/** Sticker: the emoji it carries. */
	emoji?: string;
	/** Location / venue. */
	latitude?: number;
	longitude?: number;
	/** Venue title and address. */
	title?: string;
	address?: string;
	/** Contact phone. */
	phone?: string;
}

/** Minimal shape of a Telegram message we care about. */
type TgMessage = {
	message_id: number;
	chat: { id: number };
	from?: { id: number; is_bot?: boolean; first_name?: string; username?: string };
	text?: string;
	caption?: string;
	photo?: Array<{ file_id: string }>;
	voice?: { file_id: string; duration: number };
	audio?: { file_id: string; duration: number; file_name?: string; mime_type?: string; file_size?: number };
	video?: { file_id: string; duration?: number; file_name?: string; mime_type?: string; file_size?: number };
	video_note?: { file_id: string; duration: number };
	document?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number };
	sticker?: {
		file_id: string;
		emoji?: string;
		is_animated?: boolean;
		is_video?: boolean;
		set_name?: string;
	};
	location?: { latitude: number; longitude: number; horizontal_accuracy?: number; live_period?: number };
	venue?: { title: string; address: string; location?: { latitude: number; longitude: number } };
	contact?: { phone_number: string; first_name?: string; last_name?: string; user_id?: number };
	poll?: {
		id: string;
		question: string;
		options?: Array<{ text: string }>;
		total_voter_count?: number;
		is_anonymous?: boolean;
		type?: string;
		correct_option_id?: number;
	};
	dice?: { emoji?: string; value: number };
	animation?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number; duration?: number };
	reply_to_message?: TgMessage;
};

function displayName(msg: TgMessage | undefined): string | undefined {
	if (!msg?.from) return undefined;
	return msg.from.first_name || msg.from.username || String(msg.from.id);
}

/**
 * Turn `reply_to_message` into a plain object. Pure: no network, no disk.
 * Returns null when the message is not a reply.
 */
export function extractQuote(msg: TgMessage | undefined): QuotedMessage | null {
	const q = msg?.reply_to_message;
	if (!q) return null;
	const base = { messageId: q.message_id, from: displayName(q), text: q.text || q.caption };
	if (q.text) return { ...base, kind: "text" };
	const largest = q.photo?.[q.photo.length - 1];
	if (largest) return { ...base, kind: "photo", fileId: largest.file_id };
	if (q.voice) return { ...base, kind: "voice", fileId: q.voice.file_id, duration: q.voice.duration };
	if (q.audio) return { ...base, kind: "audio", fileId: q.audio.file_id, duration: q.audio.duration, fileName: q.audio.file_name };
	if (q.video) return { ...base, kind: "video", fileId: q.video.file_id, duration: q.video.duration, fileName: q.video.file_name };
	if (q.video_note) return { ...base, kind: "video_note", fileId: q.video_note.file_id, duration: q.video_note.duration };
	if (q.document) return { ...base, kind: "document", fileId: q.document.file_id, fileName: q.document.file_name };
	if (q.sticker) return { ...base, kind: "sticker", fileId: q.sticker.file_id, emoji: q.sticker.emoji };
	if (q.location) return { ...base, kind: "location", latitude: q.location.latitude, longitude: q.location.longitude };
	if (q.venue) {
		return {
			...base,
			kind: "venue",
			title: q.venue.title,
			address: q.venue.address,
			latitude: q.venue.location?.latitude,
			longitude: q.venue.location?.longitude,
		};
	}
	if (q.contact) return { ...base, kind: "contact", phone: q.contact.phone_number };
	if (q.poll) return { ...base, kind: "poll", text: q.poll.question };
	return { ...base, kind: "other" };
}

// ── Allegati non testuali: descrizione per l'agente (PATCH 15/12) ────

export type ExtraKind =
	| "sticker"
	| "video"
	| "video_note"
	| "audio"
	| "animation"
	| "dice"
	| "location"
	| "venue"
	| "contact"
	| "poll";

/** Un allegato che non è voce, foto o documento: si descrive, e se ha un file si scarica. */
export interface InboundExtra {
	kind: ExtraKind;
	fileId?: string;
	fileName?: string;
	mimeType?: string;
	fileSize?: number;
	duration?: number;
	caption?: string;
	emoji?: string;
	isAnimated?: boolean;
	isVideo?: boolean;
	setName?: string;
	latitude?: number;
	longitude?: number;
	accuracy?: number;
	live?: boolean;
	title?: string;
	address?: string;
	phone?: string;
	firstName?: string;
	lastName?: string;
	userId?: number;
	diceValue?: number;
	poll?: {
		id: string;
		question: string;
		options: string[];
		totalVoters?: number;
		anonymous?: boolean;
		type?: string;
		correctOptionId?: number | null;
	};
}

/** La risposta a un sondaggio del bot (`poll_answer` update). */
export interface PollAnswer {
	pollId: string;
	optionIds: number[];
	from?: string;
}

/**
 * Il messaggio è uno degli allegati «minori»? Pure: si legge e si decide, niente rete.
 * Restituisce null per testo, foto, voce e documento, che hanno già il loro ramo.
 */
export function extractExtra(msg: TgMessage): InboundExtra | null {
	if (msg.sticker) {
		return {
			kind: "sticker",
			fileId: msg.sticker.file_id,
			emoji: msg.sticker.emoji,
			isAnimated: msg.sticker.is_animated,
			isVideo: msg.sticker.is_video,
			setName: msg.sticker.set_name,
		};
	}
	if (msg.venue) {
		return {
			kind: "venue",
			title: msg.venue.title,
			address: msg.venue.address,
			latitude: msg.venue.location?.latitude,
			longitude: msg.venue.location?.longitude,
		};
	}
	if (msg.location) {
		return {
			kind: "location",
			latitude: msg.location.latitude,
			longitude: msg.location.longitude,
			accuracy: msg.location.horizontal_accuracy,
			live: msg.location.live_period !== undefined,
		};
	}
	if (msg.contact) {
		return {
			kind: "contact",
			phone: msg.contact.phone_number,
			firstName: msg.contact.first_name,
			lastName: msg.contact.last_name,
			userId: msg.contact.user_id,
		};
	}
	if (msg.poll) {
		return {
			kind: "poll",
			poll: {
				id: msg.poll.id,
				question: msg.poll.question,
				options: (msg.poll.options ?? []).map((o) => o.text),
				totalVoters: msg.poll.total_voter_count,
				anonymous: msg.poll.is_anonymous,
				type: msg.poll.type,
				correctOptionId: msg.poll.correct_option_id ?? null,
			},
			caption: msg.caption,
		};
	}
	if (msg.dice) return { kind: "dice", emoji: msg.dice.emoji, diceValue: msg.dice.value };
	if (msg.video) {
		return {
			kind: "video",
			fileId: msg.video.file_id,
			fileName: msg.video.file_name,
			mimeType: msg.video.mime_type,
			fileSize: msg.video.file_size,
			duration: msg.video.duration,
			caption: msg.caption,
		};
	}
	if (msg.video_note) {
		return { kind: "video_note", fileId: msg.video_note.file_id, duration: msg.video_note.duration };
	}
	if (msg.audio) {
		return {
			kind: "audio",
			fileId: msg.audio.file_id,
			fileName: msg.audio.file_name,
			mimeType: msg.audio.mime_type,
			fileSize: msg.audio.file_size,
			duration: msg.audio.duration,
			caption: msg.caption,
		};
	}
	if (msg.animation) {
		return {
			kind: "animation",
			fileId: msg.animation.file_id,
			fileName: msg.animation.file_name,
			mimeType: msg.animation.mime_type,
			fileSize: msg.animation.file_size,
			duration: msg.animation.duration,
			caption: msg.caption,
		};
	}
	return null;
}

export async function pollUpdates(
	token: string,
	chatId: string,
	botId: number | null,
	lastUpdateId: number,
	signal: AbortSignal,
	onMessage: (text: string, quote?: QuotedMessage) => void,
	onPhoto: (photoId: string, caption?: string, quote?: QuotedMessage) => void,
	onVoice: (fileId: string, duration?: number, quote?: QuotedMessage) => void,
	onUpdateId: (id: number) => void,
	/** Callback query (bottoni inline). Se assente, i callback vengono scartati. */
	onCallback?: (cq: {
		id: string;
		data?: string;
		message?: { message_id: number; chat: { id: number } };
	}) => void,
	/** Documento (pdf, zip, txt, epub…). Se assente, i documenti vengono scartati. */
	onDocument?: (
		doc: {
			file_id: string;
			file_name?: string;
			mime_type?: string;
			file_size?: number;
			caption?: string;
		},
		quote?: QuotedMessage,
	) => void,
	/** Sticker, posizione, luogo, contatto, sondaggio, dado, video, audio, animazioni. */
	onExtra?: (extra: InboundExtra, quote?: QuotedMessage) => void,
	/** La risposta a un sondaggio del bot (update `poll_answer`). */
	onPollAnswer?: (answer: PollAnswer) => void,
): Promise<void> {
	while (!signal.aborted) {
		try {
			const res = await fetch(`${BASE_URL}${token}/getUpdates`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				// allowed_updates esplicito: getWebhookInfo del bot riportava solo
				// ["message"], cioè i callback dei bottoni non venivano nemmeno consegnati.
				// 15/12: aggiunto poll_answer, altrimenti le risposte ai sondaggi non arrivano.
				body: JSON.stringify({
					offset: lastUpdateId + 1,
					timeout: 10,
					allowed_updates: ["message", "callback_query", "poll_answer"],
				}),
				signal,
			});
			if (!res.ok) {
				await new Promise((r) => setTimeout(r, 3000));
				continue;
			}
			const data = (await res.json()) as {
				ok: boolean;
				result: Array<{
					update_id: number;
					message?: TgMessage;
					callback_query?: unknown;
					poll_answer?: unknown;
				}>;
			};
			if (!data.ok) {
				await new Promise((r) => setTimeout(r, 2000));
				continue;
			}
			for (const u of data.result) {
				lastUpdateId = u.update_id;
				onUpdateId(lastUpdateId);
				// Risposta a un sondaggio (PATCH 15/12): è un update suo, non un message.
				if (u.poll_answer) {
					const pa = u.poll_answer as {
						poll_id?: string;
						option_ids?: number[];
						user?: { first_name?: string; username?: string };
					};
					if (pa.poll_id) {
						bridgeLog(`poll_answer: poll=${pa.poll_id} opzioni=${(pa.option_ids ?? []).join(",")}`);
						if (onPollAnswer) {
							try {
								onPollAnswer({
									pollId: pa.poll_id,
									optionIds: pa.option_ids ?? [],
									from: pa.user?.first_name || pa.user?.username,
								});
							} catch {
								/* una risposta rotta non ferma il poller */
							}
						}
					}
					continue;
				}
				// Callback query (bottoni inline): se c'è un gestore, passa di lì;
				// i callback non reclamati restano a telegram_ask.
				if (u.callback_query) {
					bridgeLog(
						`callback: ${String((u.callback_query as { data?: string }).data ?? "?")}`,
					);
					if (onCallback) {
						try {
							onCallback(
								u.callback_query as {
									id: string;
									data?: string;
									message?: { message_id: number; chat: { id: number } };
								},
							);
						} catch {
							/* un callback rotto non deve fermare il poller */
						}
					}
					continue;
				}
				// Process messages from the configured chat, not from our bot
				if (
					u.message &&
					String(u.message.chat.id) === chatId
				) {
					if (u.message.from?.is_bot || u.message.from?.id === botId) {
						continue;
					}
					bridgeLog(`in arrivo: ${updateKind(u.message as Record<string, unknown>)}`
						+ (u.message.voice?.duration ? ` (${u.message.voice.duration}s)` : ""));
					// Voice note: forwarded to onVoice, which transcribes it (see stt.ts)
					if (u.message.voice) {
						const q = extractQuote(u.message);
						if (q) onVoice(u.message.voice.file_id, u.message.voice.duration, q);
						else onVoice(u.message.voice.file_id, u.message.voice.duration);
						continue;
					}
					// Photo message
					if (u.message.photo && u.message.photo.length > 0) {
						const largest = u.message.photo[u.message.photo.length - 1];
						const q = extractQuote(u.message);
						if (q) onPhoto(largest.file_id, u.message.caption, q);
						else onPhoto(largest.file_id, u.message.caption);
						continue;
					}
					// Document message (pdf, zip, txt, epub, docx…). PATCH LOCALE 2026-12-14:
					// senza questo ramo il file cadeva nel "scartato senza gestore" e il
					// file_id andava perso (l'offset avanzava: irrecuperabile).
					if (u.message.document && onDocument) {
						const q = extractQuote(u.message);
						const doc = {
							file_id: u.message.document.file_id,
							file_name: u.message.document.file_name,
							mime_type: u.message.document.mime_type,
							file_size: u.message.document.file_size,
							caption: u.message.caption,
						};
						if (q) onDocument(doc, q);
						else onDocument(doc);
						continue;
					}
					// Text message
					if (u.message.text) {
						const q = extractQuote(u.message);
						if (q) onMessage(u.message.text, q);
						else onMessage(u.message.text);
						continue;
					}
					// PATCH 15/12: gli altri allegati — sticker, posizione, luogo, contatto,
					// sondaggio, dado, video, video-nota, audio, animazione.
					const extra = extractExtra(u.message);
					if (extra) {
						if (onExtra) {
							const q = extractQuote(u.message);
							if (q) onExtra(extra, q);
							else onExtra(extra);
						} else {
							bridgeLog(`scartato senza gestore: ${extra.kind}`);
						}
						continue;
					}
					// Niente voce, niente foto, niente testo: e' caduto nel vuoto, e ora
					// almeno resta scritto che e' arrivato.
					bridgeLog(`scartato senza gestore: ${updateKind(u.message as Record<string, unknown>)}`);
				}
			}
		} catch (e: unknown) {
			if (e instanceof Error && e.name === "AbortError") break;
			await new Promise((r) => setTimeout(r, 3000));
		}
		await new Promise((r) => setTimeout(r, 5000));
	}
}
