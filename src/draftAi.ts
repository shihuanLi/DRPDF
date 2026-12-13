// S7 Draft Studio AI wrappers. Reuse the provider/model already configured in Ask AI;
// all three actions are explicitly triggered by the user, never fired while typing.

import { aiTranslationReady, currentAiChoice } from "./aiTranslate";

export const draftAiReady = aiTranslationReady;

function requireAi() {
  const ai = window.folioDesktop?.ai;
  const choice = currentAiChoice();
  if (!ai || !choice) throw new Error("请先在「设置 → Ask AI」连接一个 AI 供应商并选择模型。");
  return { ai, choice };
}

/** FR-45: return the raw structured response; parsing lives in draftText.ts for testability. */
export async function aiCheckDraft(text: string): Promise<string> {
  const { ai, choice } = requireAi();
  const result = await ai.checkWriting({ ...choice, text });
  if (!result.ok || !result.result) throw new Error(result.error || "AI 未返回检查结果，请重试。");
  return result.result;
}

/** FR-47: translate the whole draft (or a selected passage) into Simplified Chinese. */
export async function aiTranslateDraft(text: string): Promise<string> {
  const { ai, choice } = requireAi();
  const result = await ai.translate({ ...choice, text });
  if (!result.ok || !result.translation) throw new Error(result.error || "AI 未返回译文，请重试。");
  return result.translation;
}

/** FR-49: return the raw scoring response for parseScoreResponse(). */
export async function aiScoreDraft(text: string): Promise<string> {
  const { ai, choice } = requireAi();
  const result = await ai.scoreWriting({ ...choice, text });
  if (!result.ok || !result.result) throw new Error(result.error || "AI 未返回评分结果，请重试。");
  return result.result;
}
