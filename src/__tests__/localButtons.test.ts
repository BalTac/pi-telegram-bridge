/**
 * local-buttons: the reply keyboard (base buttons + custom buttons from
 * state/tg/keyboard.json) and its inline editor.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it, expect, beforeAll, afterAll } from "vitest";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "tg-keyboard-"));
const cfgDir = path.join(TMP, "state", "tg");
fs.mkdirSync(cfgDir, { recursive: true });
fs.writeFileSync(
	path.join(cfgDir, "keyboard.json"),
	JSON.stringify({
		enabled: ["status", "sum", "ghost", "temp"],
		buttons: [
			{ id: "temp", label: "🌡 Temp", exec: "echo ciao" },
			{ label: "senza id" }, // dropped by validation
		],
	}),
	"utf8",
);
process.env.PI_TELEGRAM_CWD = TMP;

const buttons = await import("../local-buttons");

afterAll(() => {
	delete process.env.PI_TELEGRAM_CWD;
	fs.rmSync(TMP, { recursive: true, force: true });
});

describe("buttons", () => {
	it("ships the base pi-agent buttons", () => {
		const ids = buttons.BASE_BUTTONS.map((b) => b.id);
		expect(ids).toEqual(["status", "sum", "files", "commit", "push", "help"]);
	});

	it("adds valid custom buttons from state/tg/keyboard.json", () => {
		const all = buttons.buttons();
		expect(all.map((b) => b.id)).toContain("temp");
		expect(all.find((b) => b.id === "temp")?.exec).toBe("echo ciao");
		expect(all.filter((b) => !b.id).length).toBe(0);
	});

	it("keeps only known ids in enabled, dropping unknown ones", () => {
		expect(buttons.loadEnabled()).toEqual(["status", "sum", "temp"]);
	});
});

describe("findButton / buttonFor", () => {
	it("map a keyboard label back to its command", () => {
		expect(buttons.buttonFor("📊 Status")).toBe("/status");
		expect(buttons.buttonFor("📝 Sum")).toBe("/sum");
		expect(buttons.buttonFor("⏸ Stop")).toBe("/stop");
		expect(buttons.buttonFor("▶️ Go")).toBe("/go");
		expect(buttons.buttonFor("⚙️ Tastiera")).toBe("/tastiera");
	});

	it("return the whole button for an exec one, with no command text", () => {
		const hit = buttons.findButton("🌡 Temp");
		expect(hit?.id).toBe("temp");
		expect(hit?.exec).toBe("echo ciao");
		expect(buttons.buttonFor("🌡 Temp")).toBeNull();
	});

	it("leaves ordinary prose alone", () => {
		expect(buttons.buttonFor("ciao, come va?")).toBeNull();
		expect(buttons.findButton("ciao")).toBeNull();
	});
});

describe("keyboardAction", () => {
	it("reads show / hide / editor", () => {
		expect(buttons.keyboardAction("show")).toBe("show");
		expect(buttons.keyboardAction("on")).toBe("show");
		expect(buttons.keyboardAction("hide")).toBe("hide");
		expect(buttons.keyboardAction("off")).toBe("hide");
		expect(buttons.keyboardAction()).toBe("editor");
		expect(buttons.keyboardAction("qualsiasi")).toBe("editor");
	});
});

describe("replyMarkup", () => {
	it("keeps the enabled buttons and always appends the fixed row", () => {
		const m = buttons.replyMarkup(["status", "sum"]) as {
			keyboard: { text: string }[][];
			resize_keyboard: boolean;
			is_persistent: boolean;
		};
		expect(m.keyboard[0].map((b) => b.text)).toEqual(["📊 Status", "📝 Sum"]);
		expect(m.keyboard[1].map((b) => b.text)).toEqual(["⏸ Stop", "▶️ Go", "⚙️ Tastiera"]);
		expect(m.resize_keyboard).toBe(true);
		expect(m.is_persistent).toBe(true);
	});
});
