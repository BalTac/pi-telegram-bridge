/**
 * local-buttons: the deterministic keyboard of the fork (2026-12-06).
 */
import { describe, it, expect } from "vitest";

const buttons = await import("../local-buttons");

describe("buttonFor", () => {
	it("maps a keyboard label back to its slash command", () => {
		expect(buttons.buttonFor("🌡 Temp")).toBe("/temp");
		expect(buttons.buttonFor("🔋 Power")).toBe("/power");
		expect(buttons.buttonFor("⏸ Stop")).toBe("/stop");
		expect(buttons.buttonFor("▶️ Go")).toBe("/go");
		expect(buttons.buttonFor("⚙️ Tastiera")).toBe("/tastiera");
	});

	it("leaves ordinary prose alone", () => {
		expect(buttons.buttonFor("ciao, come va?")).toBeNull();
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
		const m = buttons.replyMarkup(["temp", "disco"]) as {
			keyboard: { text: string }[][];
			resize_keyboard: boolean;
			is_persistent: boolean;
		};
		expect(m.keyboard[0].map((b) => b.text)).toEqual(["🌡 Temp", "💾 Disco"]);
		expect(m.keyboard[1].map((b) => b.text)).toEqual(["⏸ Stop", "▶️ Go", "⚙️ Tastiera"]);
		expect(m.resize_keyboard).toBe(true);
		expect(m.is_persistent).toBe(true);
	});
});
