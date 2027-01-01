// Configurable keyboard shortcuts (DRPDF 1.0.7 / M24).
// Single source of truth for defaults, normalization, matching and localStorage persistence.
// System-reserved combinations (browser / Electron menu) stay read-only in the dialog.

export type ShortcutActionId =
  | "screenshot"
  | "translateSelection"
  | "highlight"
  | "underline"
  | "ink"
  | "freetext"
  | "eraseMark"
  | "selectTool"
  | "note"
  | "removeHighlight"
  | "dismissOverlays"
  | "find"
  | "save"
  | "print"
  | "focusMode"
  | "twoPageView"
  | "rotate"
  | "toggleSidebar"
  | "shortcutsDialog";

export interface ShortcutDef {
  id: ShortcutActionId;
  /** i18n key shown in the Keyboard shortcuts dialog. */
  labelKey: string;
  /** Canonical default combo, e.g. "Ctrl+Shift+S", "H", "?". */
  defaultCombo: string;
  /** Registered as an Electron globalShortcut in the main process. */
  global?: boolean;
}

/** Actions the user can rebind. Everything else in the dialog is system-reserved/read-only. */
export const CONFIGURABLE_SHORTCUTS: readonly ShortcutDef[] = [
  { id: "screenshot", labelKey: "Screenshot translation / screenshot OCR", defaultCombo: "Ctrl+Shift+S", global: true },
  { id: "highlight", labelKey: "Highlight selection or enter Highlight mode", defaultCombo: "H" },
  { id: "underline", labelKey: "Enter Underline mode (separate from Highlight)", defaultCombo: "U" },
  { id: "translateSelection", labelKey: "Translate the selected sentence in the left panel", defaultCombo: "Ctrl+Shift+T" },
  { id: "note", labelKey: "Write a note on the selection", defaultCombo: "N" },
  { id: "removeHighlight", labelKey: "Remove a clicked highlight", defaultCombo: "Delete" },
  { id: "eraseMark", labelKey: "Erase a mark", defaultCombo: "E" },
  { id: "dismissOverlays", labelKey: "Dismiss all overlays", defaultCombo: "Ctrl+X" },
  { id: "find", labelKey: "Find", defaultCombo: "Ctrl+F" },
  { id: "save", labelKey: "Save / download", defaultCombo: "Ctrl+S" },
  { id: "print", labelKey: "Print", defaultCombo: "Ctrl+P" },
  { id: "toggleSidebar", labelKey: "Toggle sidebar", defaultCombo: "Ctrl+\\" },
  { id: "selectTool", labelKey: "Select tool", defaultCombo: "V" },
  { id: "ink", labelKey: "Draw", defaultCombo: "D" },
  { id: "freetext", labelKey: "Add text", defaultCombo: "T" },
  { id: "twoPageView", labelKey: "Two-page view", defaultCombo: "2" },
  { id: "focusMode", labelKey: "Focus mode", defaultCombo: "F" },
  { id: "rotate", labelKey: "Rotate pages", defaultCombo: "R" },
  { id: "shortcutsDialog", labelKey: "Shortcuts", defaultCombo: "?" },
];

/** Combinations used by Electron menus / browser that we must not hijack. */
export const RESERVED_COMBOS: readonly string[] = [
  "Ctrl+O", "Ctrl+Shift+O", "Ctrl+T", "Ctrl+W", "Ctrl+Tab", "Ctrl+Shift+Tab",
  "Ctrl+Z", "Ctrl+Shift+Z", "Ctrl+Y", "Ctrl+,", "Ctrl+=", "Ctrl+-", "Ctrl+0",
  "Alt+Left", "Alt+Right", "Escape", "Tab", "F11", "F12", "F5",
];

const STORAGE_KEY = "drpdf.shortcuts.v1";
export const SHORTCUTS_CHANGED_EVENT = "drpdf:shortcuts-changed";

export type ShortcutMap = Record<ShortcutActionId, string>;

export function defaults(): ShortcutMap {
  const map = {} as ShortcutMap;
  for (const def of CONFIGURABLE_SHORTCUTS) map[def.id] = def.defaultCombo;
  return map;
}

/** Normalizes a combo string to canonical form (Ctrl, then Alt, then Shift, then key). */
export function normalizeCombo(raw: string): string {
  const parts = raw.split("+").map((p) => p.trim()).filter(Boolean);
  const hasCtrl = parts.some((p) => /^(ctrl|cmd|meta|mod)$/i.test(p));
  const hasAlt = parts.some((p) => /^alt$/i.test(p));
  const hasShift = parts.some((p) => /^shift$/i.test(p));
  const key = parts.filter((p) => !/^(ctrl|cmd|meta|mod|alt|shift)$/i.test(p)).pop() ?? "";
  let normKey = key.length === 1 ? key.toUpperCase() : key;
  if (normKey === " ") normKey = "Space";
  if (normKey === "ArrowLeft") normKey = "Left";
  if (normKey === "ArrowRight") normKey = "Right";
  if (normKey === "ArrowUp") normKey = "Up";
  if (normKey === "ArrowDown") normKey = "Down";
  const out: string[] = [];
  if (hasCtrl) out.push("Ctrl");
  if (hasAlt) out.push("Alt");
  // "?" itself requires Shift on US keyboards; don't record Shift for it.
  if (hasShift && normKey !== "?") out.push("Shift");
  if (normKey) out.push(normKey);
  return out.join("+");
}

/** Converts a KeyboardEvent into a canonical combo string, or null for modifier-only / unusable keys. */
export function comboFromEvent(e: KeyboardEvent): string | null {
  if (/^(Control|Shift|Alt|Meta|OS)$/.test(e.key)) return null;
  const key = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  const shift = e.shiftKey && key !== "?";
  return normalizeCombo(
    `${e.ctrlKey || e.metaKey ? "Ctrl+" : ""}${e.altKey ? "Alt+" : ""}${shift ? "Shift+" : ""}${key}`,
  );
}

/** True when a KeyboardEvent matches the given canonical combo. */
export function eventMatchesCombo(e: KeyboardEvent, combo: string): boolean {
  const actual = comboFromEvent(e);
  return actual !== null && actual === normalizeCombo(combo);
}

export function loadShortcuts(): ShortcutMap {
  const base = defaults();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<Record<string, unknown>>;
    for (const def of CONFIGURABLE_SHORTCUTS) {
      const v = parsed[def.id];
      if (typeof v === "string" && v.trim()) base[def.id] = normalizeCombo(v);
    }
  } catch { /* ignore corrupt storage */ }
  return base;
}

export function saveShortcuts(map: ShortcutMap): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(map)); } catch { /* ignore */ }
  window.dispatchEvent(new Event(SHORTCUTS_CHANGED_EVENT));
}

export function resetShortcuts(): ShortcutMap {
  const base = defaults();
  saveShortcuts(base);
  return base;
}

/** Validates a newly recorded combo; returns an i18n error key or null when valid. */
export function validateCombo(combo: string, id: ShortcutActionId, current: ShortcutMap): string | null {
  if (!combo) return "Shortcut cannot be empty.";
  if (RESERVED_COMBOS.includes(combo)) return "This combination is reserved by the system.";
  const conflict = CONFIGURABLE_SHORTCUTS.find((def) => def.id !== id && current[def.id] === combo);
  if (conflict) return "This shortcut is already assigned to another action.";
  return null;
}

/** Splits a canonical combo into display tokens (e.g. "Ctrl+Shift+S" -> ["Ctrl","Shift","S"]). */
export function comboTokens(combo: string): string[] {
  return combo.split("+").filter(Boolean);
}

/** Converts a canonical combo to an Electron globalShortcut accelerator. */
export function toAccelerator(combo: string): string {
  return normalizeCombo(combo)
    .replace(/^Ctrl\+/, "CommandOrControl+")
    .replace(/\+Ctrl$/, "+CommandOrControl")
    .replace(/(^|\+)Ctrl\+/g, "$1CommandOrControl+");
}
