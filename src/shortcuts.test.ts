import { describe, it, expect } from "vitest";
import {
  CONFIGURABLE_SHORTCUTS,
  comboFromEvent,
  comboTokens,
  defaults,
  eventMatchesCombo,
  loadShortcuts,
  normalizeCombo,
  toAccelerator,
  validateCombo,
} from "./shortcuts";

const ev = (key: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) =>
  ({ key, ctrlKey: !!mods.ctrl, metaKey: false, shiftKey: !!mods.shift, altKey: !!mods.alt }) as KeyboardEvent;

describe("shortcuts normalization & matching (M24)", () => {
  it("normalizes modifier order and case", () => {
    expect(normalizeCombo("shift+ctrl+s")).toBe("Ctrl+Shift+S");
    expect(normalizeCombo("cmd+shift+t")).toBe("Ctrl+Shift+T");
    expect(normalizeCombo("  h  ")).toBe("H");
    expect(normalizeCombo("Ctrl+\\")).toBe("Ctrl+\\");
  });

  it("does not add Shift for the ? symbol", () => {
    expect(comboFromEvent(ev("?", { shift: true }))).toBe("?");
    expect(eventMatchesCombo(ev("?", { shift: true }), "?")).toBe(true);
  });

  it("matches exact modifiers (no false positives)", () => {
    expect(eventMatchesCombo(ev("s", { ctrl: true, shift: true }), "Ctrl+Shift+S")).toBe(true);
    expect(eventMatchesCombo(ev("s", { ctrl: true }), "Ctrl+Shift+S")).toBe(false);
    expect(eventMatchesCombo(ev("s", { ctrl: true, shift: true, alt: true }), "Ctrl+Shift+S")).toBe(false);
    expect(eventMatchesCombo(ev("S"), "H")).toBe(false);
    expect(eventMatchesCombo(ev("h"), "H")).toBe(true);
  });

  it("rejects modifier-only events", () => {
    expect(comboFromEvent(ev("Control", { ctrl: true }))).toBeNull();
    expect(comboFromEvent(ev("Shift", { shift: true }))).toBeNull();
  });

  it("converts to Electron accelerator", () => {
    expect(toAccelerator("Ctrl+Shift+S")).toBe("CommandOrControl+Shift+S");
    expect(toAccelerator("Ctrl+F")).toBe("CommandOrControl+F");
  });

  it("splits display tokens", () => {
    expect(comboTokens("Ctrl+Shift+S")).toEqual(["Ctrl", "Shift", "S"]);
    expect(comboTokens("?")).toEqual(["?"]);
  });

  it("validates reserved & conflicting combos", () => {
    const map = defaults();
    expect(validateCombo("Ctrl+O", "find", map)).toContain("reserved");
    expect(validateCombo("Ctrl+Shift+S", "find", map)).toContain("already assigned");
    expect(validateCombo("", "find", map)).toContain("empty");
    expect(validateCombo("Ctrl+Alt+G", "find", map)).toBeNull();
  });

  it("has a unique default per configurable action", () => {
    const combos = CONFIGURABLE_SHORTCUTS.map((d) => d.defaultCombo);
    expect(new Set(combos).size).toBe(combos.length);
  });

  it("falls back to defaults when storage is empty", () => {
    expect(loadShortcuts().screenshot).toBe("Ctrl+Shift+S");
  });
});
