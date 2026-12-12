// Shared by the Ask AI panel and Settings: the providers' pages, and the ChatGPT sign-in flow.
import { readSetting, writeSetting } from "./preferences";

export const PROVIDERS = {
  chatgpt: "ChatGPT", claude: "Claude", gemini: "Gemini", openrouter: "OpenRouter",
  deepseek: "DeepSeek", qwen: "Tongyi Qianwen", kimi: "Kimi", glm: "Zhipu GLM",
  custom: "Custom endpoint",
} as const;
export type AiProvider = keyof typeof PROVIDERS;
export type GeminiMode = "agy" | "api";

/** Presets for the built-in Chinese OpenAI-compatible providers. Keys are never bundled. */
export const CN_PROVIDERS: { id: CnProvider; baseUrl: string; defaultModel: string; keyUrl: string }[] = [
  { id: "deepseek", baseUrl: "https://api.deepseek.com/v1", defaultModel: "deepseek-chat", keyUrl: "https://platform.deepseek.com/api_keys" },
  { id: "qwen", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", defaultModel: "qwen-plus", keyUrl: "https://dashscope.console.aliyun.com/apiKey" },
  { id: "kimi", baseUrl: "https://api.moonshot.cn/v1", defaultModel: "moonshot-v1-8k", keyUrl: "https://platform.moonshot.cn/console/api-keys" },
  { id: "glm", baseUrl: "https://open.bigmodel.cn/api/paas/v4", defaultModel: "glm-4-plus", keyUrl: "https://open.bigmodel.cn/usercenter/apikeys" },
];
export const isCnProvider = (id: string): id is CnProvider => CN_PROVIDERS.some((p) => p.id === id);

export function savedProvider(): AiProvider {
  const saved = readSetting("folio:ai-provider");
  return saved && Object.hasOwn(PROVIDERS, saved) ? saved as AiProvider : "chatgpt";
}

export function savedGeminiMode(): GeminiMode {
  return readSetting("folio:ai-gemini-mode") === "api" ? "api" : "agy";
}

/** Model for a provider, including the preset default for Chinese providers that may not be persisted yet. */
export function savedAiModel(provider: string): string {
  return readSetting(`folio:ai-model:${provider}`)
    ?? (isCnProvider(provider) ? CN_PROVIDERS.find(p => p.id === provider)?.defaultModel ?? "" : "");
}

// Storage events reach the other document tabs. The local event updates the panel beside Settings.
export const AI_PREFERENCES = "folio:ai-preferences";
export function subscribeAiPreferences(listener: () => void) {
  const sync = (event: StorageEvent) => { if (!event.key || event.key.startsWith("folio:ai-")) listener(); };
  window.addEventListener("storage", sync);
  window.addEventListener(AI_PREFERENCES, listener);
  return () => {
    window.removeEventListener("storage", sync);
    window.removeEventListener(AI_PREFERENCES, listener);
  };
}
export function saveAiPreference(name: string, value: string) {
  writeSetting(name, value);
  window.dispatchEvent(new Event(AI_PREFERENCES));
}

export const USAGE_URL = "https://chatgpt.com/settings/usage";
export const CLAUDE_CODE_URL = "https://claude.com/claude-code";
export const AGY_URL = "https://antigravity.google/docs/getting-started";
export const GEMINI_KEYS_URL = "https://aistudio.google.com/apikey";

/** Runs the ChatGPT sign-in (it opens the browser); resolves once it's over with the refreshed status. */
export async function signInChatGPT(ai: FolioAi): Promise<{ status: AiStatus; error: string | null }> {
  const result = await ai.signInChatGPT();
  return { status: await ai.status(), error: result.ok ? null : result.error ?? "ChatGPT sign-in failed." };
}
