// Folio fork version identity.
//
// There are three layers, kept deliberately separate:
//   1. Base version  — the upstream Folio version reported by app.getVersion()
//                      (package.json `version`). Changing it would confuse the
//                      electron-updater version comparison, so it stays as-is.
//   2. Custom build  — this fork's local milestone (M1..M13). Shown next to the
//                      base version so the user can see *their* build.
//   3. Product name  — intentionally not branded here; the public product name
//                      is still pending the user's decision (see 产品文档/01).
//
// Both AboutDialog and Welcome read from here so the version is consistent.

export const CUSTOM_MILESTONE = "M13";
export const CUSTOM_BUILD_DATE = "2026-12-21";
export const CUSTOM_BUILD_LABEL = `${CUSTOM_MILESTONE} (${CUSTOM_BUILD_DATE})`;

/** The version string shown to the user: base + custom build marker. */
export function displayVersion(base: string | undefined): string {
  return `${base || ""} · ${CUSTOM_BUILD_LABEL}`.trim();
}
