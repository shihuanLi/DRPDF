// DRPDF version identity.
//
// DRPDF runs on its own independent version line (APP_VERSION, single source of truth is
// package.json `version`, starting at 1.0.1). Upstream Folio's version is only the
// architecture baseline shown as "Architecture source" — it is never the app version.
//
// CUSTOM_MILESTONE / CUSTOM_BUILD_DATE are retained only for internal milestone reference
// and the custom changelog, not as a version label in the UI.

import { version as appVersion } from "../package.json";

/** DRPDF's own software version, read directly from package.json. */
export const APP_VERSION: string = appVersion;

/** Architecture baseline borrowed from upstream Folio — display only, unrelated to APP_VERSION. */
export const ARCH_BASE_NAME = "Folio";
export const ARCH_BASE_VERSION = "1.17.0";
export const ARCH_BASE_LABEL = `${ARCH_BASE_NAME} ${ARCH_BASE_VERSION}`;

/** Last development milestone reference (not shown as a version label). */
export const CUSTOM_MILESTONE = "M26";
export const CUSTOM_BUILD_DATE = "2026-12-28";
