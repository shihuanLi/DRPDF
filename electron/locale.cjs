// Main-process locale helper for native dialog text.
//
// The renderer keeps the UI language in localStorage under "folio:locale" (see
// src/i18n.ts / src/preferences.ts), which the main process cannot read directly.
// So we first look for a mirrored settings file under the same userData folder
// where main.cjs keeps its own preferences (update-settings.json, window-state.json):
//   <userData>/folio-locale.json  ->  { "locale": "zh" | "en" }
// If that file is absent or unreadable, fall back to the OS locale, matching the
// way main.cjs already consults app.getLocale() / app.getLocaleCountryCode().
const fs = require("node:fs");
const path = require("node:path");

function isZh() {
  try {
    const { app } = require("electron");
    const file = path.join(app.getPath("userData"), "folio-locale.json");
    if (fs.existsSync(file)) {
      const saved = JSON.parse(fs.readFileSync(file, "utf8")).locale;
      if (saved === "zh" || saved === "en") return saved === "zh";
    }
  } catch {}
  try {
    const { app } = require("electron");
    return app.getLocale().startsWith("zh");
  } catch {
    return false;
  }
}

module.exports = { isZh };
