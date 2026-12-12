// Whole-sentence translation through the AI provider already configured in Ask AI settings.
// The offline ECDICT word-by-word gloss stays available as a fallback and as a vocabulary aid.
import { savedAiModel, savedProvider } from "./ai";

export interface AiChoice {
  provider: string;
  model: string;
}

/** The provider/model currently selected in Ask AI, including preset defaults for Chinese providers. */
export function currentAiChoice(): AiChoice | null {
  const provider = savedProvider();
  const model = savedAiModel(provider);
  return model ? { provider, model } : null;
}

/** Whether a whole-sentence translation can be requested right now. */
export async function aiTranslationReady(): Promise<boolean> {
  const ai = window.folioDesktop?.ai;
  const choice = currentAiChoice();
  if (!ai || !choice) return false;
  try {
    const status = await ai.status() as unknown as Record<string, { configured?: boolean; connected?: boolean } | undefined>;
    const entry = status[choice.provider];
    return !!(entry?.configured || entry?.connected);
  } catch {
    return false;
  }
}

/** Translate one selected sentence into Simplified Chinese. Throws with a user-facing message on failure. */
export async function aiTranslate(text: string): Promise<string> {
  const ai = window.folioDesktop?.ai;
  const choice = currentAiChoice();
  if (!ai || !choice) throw new Error("请先在「设置 → Ask AI」连接一个 AI 供应商并选择模型。");
  const result = await ai.translate({ ...choice, text });
  if (!result.ok || !result.translation) throw new Error(result.error || "AI 未返回译文，请重试。");
  return result.translation;
}

/** M8: on-demand sentence-structure analysis (main clause / subordinate clauses / phrases). */
export async function aiAnalyzeSentence(text: string): Promise<string> {
  const ai = window.folioDesktop?.ai;
  const choice = currentAiChoice();
  if (!ai || !choice) throw new Error("请先在「设置 → Ask AI」连接一个 AI 供应商并选择模型。");
  const result = await ai.analyze({ ...choice, text });
  if (!result.ok || !result.analysis) throw new Error(result.error || "AI 未返回结构分析，请重试。");
  return result.analysis;
}
