// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { savedAiModel, saveAiPreference, subscribeAiPreferences } from "./ai";
import { aiTranslate, aiTranslationReady, currentAiChoice } from "./aiTranslate";
import { ModelPicker } from "./OpenRouterSettings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("M7 — DeepSeek connection + AI translation", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("预设模型未写入 localStorage 时仍可解析，连接后不再卡在 Choose a model", () => {
    expect(localStorage.getItem("folio:ai-model:deepseek")).toBeNull();
    expect(savedAiModel("deepseek")).toBe("deepseek-chat");
    saveAiPreference("folio:ai-provider", "deepseek");
    expect(currentAiChoice()).toEqual({ provider: "deepseek", model: "deepseek-chat" });
  });

  it("用户显式选择的模型优先于预设默认值", () => {
    saveAiPreference("folio:ai-model:deepseek", "deepseek-reasoner");
    expect(savedAiModel("deepseek")).toBe("deepseek-reasoner");
  });

  it("偏好变更会通知订阅者（设置页改模型后 Ask AI 面板立即刷新）", () => {
    const listener = vi.fn();
    const off = subscribeAiPreferences(listener);
    saveAiPreference("folio:ai-model:deepseek", "deepseek-chat");
    expect(listener).toHaveBeenCalled();
    off();
  });

  it("整句翻译使用当前供应商与模型，并回传 AI 译文", async () => {
    const translate = vi.fn().mockResolvedValue({ ok: true, translation: "这条总线连接 Cortex-M3 内核与闪存。" });
    Object.defineProperty(window, "folioDesktop", {
      configurable: true,
      value: { ai: { translate, status: vi.fn().mockResolvedValue({ deepseek: { configured: true } }) } },
    });
    saveAiPreference("folio:ai-provider", "deepseek");
    const text = "This bus connects the instruction bus of the Cortex-M3 core to the Flash memory";
    await expect(aiTranslate(text)).resolves.toBe("这条总线连接 Cortex-M3 内核与闪存。");
    expect(translate).toHaveBeenCalledWith({ provider: "deepseek", model: "deepseek-chat", text });
    await expect(aiTranslationReady()).resolves.toBe(true);
  });

  it("ModelPicker 挂载时把预设默认模型写入 localStorage（连接后即可对话）", async () => {
    localStorage.removeItem("folio:ai-model:deepseek");
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(createElement(ModelPicker, {
        storageKey: "folio:ai-model:deepseek",
        load: async () => ({ models: [] }),
        validId: () => true,
        idExample: "deepseek-chat",
        defaultModel: "deepseek-chat",
      }));
    });
    expect(localStorage.getItem("folio:ai-model:deepseek")).toBe("deepseek-chat");
    root.unmount();
    host.remove();
  });

  it("AI 返回错误时抛出用户可读信息", async () => {
    const translate = vi.fn().mockResolvedValue({ ok: false, error: "API key invalid" });
    Object.defineProperty(window, "folioDesktop", { configurable: true, value: { ai: { translate } } });
    saveAiPreference("folio:ai-provider", "deepseek");
    await expect(aiTranslate("hello")).rejects.toThrow("API key invalid");
  });
});
