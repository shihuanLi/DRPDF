interface UpdateStatus {
  state: "idle" | "unsupported" | "checking" | "latest" | "available" | "downloading" | "ready" | "error";
  version?: string;
  percent?: number;
  message?: string;
  checkedAt?: number;
}

// Present only when Folio runs as the desktop app (see electron/preload.cjs).
interface FolioDesktop {
  getPrinters(): Promise<{ name: string; displayName: string; isDefault: boolean }[]>;
  printSheets(job: { images: string[]; paper: "Letter" | "A4" | "Legal"; landscape: boolean; dpi: 150 | 300 | 600;
    copies: number; printer: string; booklet: boolean }): Promise<{ ok: boolean; error?: string }>;
  /** `note` says where a converted Word document's PDF was saved. */
  onOpenFile(callback: (name: string, data: Uint8Array, note?: string, token?: string) => void): () => void;
  onConverting(callback: (name: string, token: string) => void): () => void;
  onOpenFailed(callback: (message: string, token: string) => void): () => void;
  onTabCommand(callback: (command: "new" | "close" | "next" | "previous") => void): () => void;
  onMenuCommand(callback: (command: "print") => void): () => void;
  setCanPrint(enabled: boolean): void;
  openDocument(file: File): Promise<{ name: string; data: Uint8Array; note?: string }>;
  ready(): Promise<boolean>;
  /** Null when the user declines to open an address on their computer or local network, or the request is stopped. */
  fetchPdf(url: string, id: string): Promise<{ name: string; data: Uint8Array } | null>;
  /** Stops the fetchPdf request that was started with this id (it then resolves to null). */
  cancelFetchPdf(id: string): Promise<boolean>;
  getAppInfo(): Promise<{ version: string; mode: "development" | "portable" | "installed" | "appimage" | "package"; location: string; platform: string;
    /** True when updates are announced with a download link instead of installed (unsigned macOS builds). */
    notifyOnly: boolean }>;
  /** "win32", "darwin", or "linux". */
  platform: string;
  defaultPaper?: "Letter" | "A4";
  /** Opens the releases page (macOS, where updates are downloaded manually). */
  openDownload(): Promise<void>;
  downloadOcrModel(code: string): Promise<Uint8Array<ArrayBuffer>>;
  /** M14/T04+T05: screenshot overlay bridge. */
  captureScreen(): Promise<boolean>;
  /** M24: rebind the global screenshot shortcut (Electron accelerator). */
  setScreenshotShortcut?(accelerator: string): Promise<boolean>;
  onScreenshotResult(callback: (dataUrl: string) => void): () => void;
  onScreenshotRequest(callback: () => void): () => void;
  closeScreenshot(): void;
  /** M17: close the overlay and reveal Ask AI settings in the main window. */
  openAiSettings?(): Promise<void>;
  onOpenAiSettings?(callback: () => void): () => void;
  openInstallation(): Promise<string>;
  setTheme(theme: string): void;
  /** Mirror the renderer UI language into the main process for native dialog text. */
  setLocale(locale: "zh" | "en"): void;
  installUpdate(): void;
  onUpdateStatus(callback: (status: UpdateStatus) => void): () => void;
  checkForUpdates(): void;
  getAutoUpdateEnabled(): Promise<boolean>;
  setAutoUpdateEnabled(enabled: boolean): Promise<boolean>;
  ai: FolioAi;
  /** Offline dictionary bridge (FR-05/06/34). Only present in the desktop app. */
  dictionary: {
    lookup(word: string): Promise<DictionaryLookup>;
    translate(text: string): Promise<DictionaryTranslation>;
    status(): Promise<{ ok: boolean; error: string | null; engine: string; entries: number }>;
  };
  /** Draft Studio offline spellcheck (ECDICT word Set in main process). */
  spellcheck(words: string[]): Promise<{ ready: boolean; misspelled: Record<string, string[]>; error: string | null }>;
  spellcheckStatus(): Promise<{ ready: boolean; building: boolean; error: string | null }>;
  draftExport: {
    docx(payload: { title: string; data: Uint8Array }): Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }>;
    pdf(payload: { title: string; html: string }): Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }>;
  };
}

interface DictionaryEntry {
  word: string;
  entry: string;
  lemma: string;
  phonetic: string;
  definition: string;
  translation: string;
  pos: string;
  collins: string;
  oxford: string;
  tag: string;
  exchange: string;
  frequency: number | null;
  level: number | null;
  via?: "direct" | "lemma";
}

interface DictionaryLookup {
  ok: boolean;
  entry: DictionaryEntry | null;
  error: string | null;
}

interface DictionaryTranslation {
  ok: boolean;
  text: string;
  glosses: { word: string; meaning: string }[];
  translation: string;
  engine?: string;
  error?: string;
}

interface AgyStatus {
  installed: boolean;
  loggedIn: boolean;
  version?: string;
  models: { id: string; name: string }[];
}

interface AiStatus {
  agy?: AgyStatus;
  gemini: { configured: boolean };
  openrouter: { configured: boolean };
  custom: CustomEndpointStatus;
  deepseek: CustomEndpointStatus;
  qwen: CustomEndpointStatus;
  kimi: CustomEndpointStatus;
  glm: CustomEndpointStatus;
  chatgpt: { connected: boolean; email: string; name: string; welcomeSeen: boolean; encrypted: boolean };
  claude: { installed: boolean; loggedIn: boolean; version?: string; subscription?: boolean; authMethod?: string };
}

interface AiMessage {
  role: "user" | "assistant";
  content: string;
  context?: { text: string; page: number };
}

interface AiEvent {
  id: string;
  type: "delta" | "done" | "error";
  text?: string;
  message?: string;
  code?: string;
  link?: string;
}

interface FolioAi {
  status(): Promise<AiStatus>;
  signInChatGPT(): Promise<{ ok: boolean; status?: AiStatus["chatgpt"]; error?: string }>;
  signOutChatGPT(): Promise<AiStatus["chatgpt"]>;
  chatgptWelcomeSeen(): Promise<boolean>;
  chatgptModels(): Promise<{ ok: boolean; models?: { id: string; name: string }[]; error?: string; code?: string }>;
  recheckClaude(): Promise<AiStatus["claude"]>;
  recheckAgy(): Promise<AgyStatus>;
  openRouterKey(action: "save" | "check" | "remove", key?: string): Promise<{ ok: boolean; configured?: boolean; error?: string }>;
  openRouterModels(): Promise<{ ok: boolean; models?: OpenRouterModel[]; error?: string }>;
  geminiKey(action: "save" | "check" | "remove", key?: string): Promise<{ ok: boolean; configured?: boolean; error?: string }>;
  geminiModels(): Promise<{ ok: boolean; models?: OpenRouterModel[]; error?: string }>;
  customEndpoint(action: "save" | "check" | "remove", input?: { baseUrl: string; key: string }): Promise<{ ok: boolean; status?: CustomEndpointStatus; error?: string }>;
  customModels(): Promise<{ ok: boolean; models?: OpenRouterModel[]; error?: string }>;
  cnEndpoint(action: "save" | "check" | "remove", provider: CnProvider, input?: { baseUrl: string; key: string }): Promise<{ ok: boolean; status?: CustomEndpointStatus; error?: string }>;
  cnModels(provider: CnProvider): Promise<{ ok: boolean; models?: OpenRouterModel[]; error?: string }>;
  translate(request: { provider: string; model: string; text: string }): Promise<{ ok: boolean; translation?: string; error?: string }>;
  analyze(request: { provider: string; model: string; text: string }): Promise<{ ok: boolean; analysis?: string; error?: string }>;
  checkWriting(request: { provider: string; model: string; text: string }): Promise<{ ok: boolean; result?: string; error?: string }>;
  scoreWriting(request: { provider: string; model: string; text: string }): Promise<{ ok: boolean; result?: string; error?: string }>;
  ask(request: { id: string; provider: "chatgpt" | "claude" | "agy" | "gemini" | "openrouter" | "custom" | CnProvider; model: string; document: { name: string; text: string; truncated: boolean; recognized: boolean };
    messages: AiMessage[] }): Promise<boolean>;
  cancel(id: string): Promise<boolean>;
  onEvent(callback: (event: AiEvent) => void): () => void;
}

type CnProvider = "deepseek" | "qwen" | "kimi" | "glm";

interface OpenRouterModel { id: string; name: string; contextLength: number | null }

interface CustomEndpointStatus { configured: boolean; baseUrl: string; hasKey: boolean }

interface Window {
  folioDesktop?: FolioDesktop;
}
