/** One line about the updater's state, shared by the start screen and Settings. */
import { t } from "./i18n";

export function updateSummary(status: UpdateStatus): string {
  switch (status.state) {
    case "checking": return t("Checking for updates…");
    case "downloading": return t("Downloading ") + `${status.version} (${status.percent ?? 0}%)`;
    case "ready": return t("Version ") + `${status.version} ` + t("is ready to install.");
    case "available": return t("Folio ") + `${status.version} ` + t("is available to download.");
    case "latest": return t("You're up to date.");
    case "error": return t("Couldn't check for updates. ") + (status.message ?? t("Try again."));
    case "unsupported":
      return status.message === "system" ? t("Updates arrive with your system's software updates (apt).") : t("This copy doesn't update itself.");
    default: return "";
  }
}
