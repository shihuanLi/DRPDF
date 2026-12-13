// Lightweight bilingual UI layer. Dictionary keys are the original English strings,
// so the English edition needs no translation entries at all. Business data
// (dictionary meanings, translations, PDF text, AI prompts) is never localized here.
import { useSyncExternalStore } from "react";
import { readSetting, writeSetting } from "./preferences";

export type Locale = "en" | "zh";

const KEY = "folio:locale";
const EVENT = "folio:locale-changed";

export function getLocale(): Locale {
  return readSetting(KEY) === "zh" ? "zh" : "en";
}

export function setLocale(next: Locale) {
  writeSetting(KEY, next);
  document.documentElement.lang = next === "zh" ? "zh-CN" : "en";
  window.dispatchEvent(new Event(EVENT));
}

export function subscribeLocale(listener: () => void) {
  const onStorage = (event: StorageEvent) => { if (event.key === KEY) listener(); };
  window.addEventListener(EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Translate a UI string. Untranslated strings stay in English. */
export function t(source: string): string {
  return getLocale() === "zh" ? (DICT[source] ?? source) : source;
}

/** Subscribe a component to locale changes so translated labels refresh in place. */
export function useT(): (source: string) => string {
  useSyncExternalStore(subscribeLocale, getLocale);
  return t;
}

// ── English → 简体中文 ──────────────────────────────────────────────────
const DICT: Record<string, string> = {
  // M10: stable side-dock translation panel
  "Click a word or select a passage to translate it here.": "单击单词或划选段落，翻译结果显示在这里。",
  "This panel stays open while you read.": "阅读过程中该面板会保持打开。",
  // Sidebar / outline
  Pages: "页面",
  Outline: "大纲",
  Notes: "笔记",
  Vocabulary: "生词",
  Sentences: "句库",
  Review: "复习",
  "Vocabulary list": "生词本",
  "Sentence collection": "句库",
  "FSRS review": "FSRS 间隔复习",
  Bookmarked: "已收藏",
  "Show all pages": "显示全部页面",
  "Show bookmarked pages": "只显示收藏页面",
  "Organize pages": "整理页面",
  "This document has no outline.": "本文档没有大纲。",
  Expand: "展开",
  "PDF to insert": "要插入的 PDF",

  // Toolbar / annotation
  Select: "选择",
  Highlight: "高亮",
  Draw: "画笔",
  Text: "文本",
  Sign: "签名",
  "Edit mode": "编辑模式",
  "Exit edit mode": "退出编辑模式",
  Done: "完成",
  Undo: "撤销",
  Redo: "重做",
  Eraser: "橡皮擦",
  "Erase mark": "擦除标注",
  "Annotation options": "标注选项",
  Color: "颜色",
  "Drawing tool": "绘图工具",
  "Pen width": "笔宽",
  Pen: "钢笔",
  Rectangle: "矩形",
  Oval: "椭圆",
  Arrow: "箭头",
  Thin: "细",
  Medium: "中",
  Thick: "粗",
  "Automatically highlight selected text": "自动高亮选中文本",
  "Add a signature": "添加签名",
  "Edit existing text and images": "编辑现有文本与图片",
  Copy: "复制",
  Underline: "下划线",
  Remove: "删除",
  "Highlight removed": "已删除高亮",
  "Mark erased": "已擦除标注",

  // Sentence / word cards
  "Offline translation of this passage": "离线翻译所选段落",
  "Generate offline gloss": "正在生成离线释义…",
  "No matching entry": "无匹配词条",
  "Save to sentences and underline": "存入句库并划线",
  "Saved · Underlined": "已保存 · 已划线",
  Saving: "保存中…",
  "Auto underline · Jump back": "自动加下划线 · 可跳回",
  "Sentence translation": "划句译文",
  "Translation panel": "译文面板",
  "Close translation panel": "关闭译文面板",

  // S7 Draft Studio
  "Draft Studio": "写作工坊",
  "My drafts": "我的文稿",
  "New draft": "新建文稿",
  New: "新建",
  "Back to reader": "返回阅读器",
  "Untitled draft": "未命名文稿",
  "Draft title": "文稿标题",
  "Write an English essay, composition or story here…": "在这里写英文文章、作文或小说…",
  "Draft body": "文稿正文",
  words: "词",
  sentences: "句",
  paragraphs: "段",
  "Add local image": "插入本地图片",
  "Image URL": "图片网址",
  "Add URL": "插入外链",
  "Linked image": "外链图片",
  "Image caption": "图片说明",
  Width: "宽度",
  "Remove image": "删除图片",
  "Image added.": "图片已插入。",
  "Please choose an image file.": "请选择图片文件。",
  "Only http(s) image URLs are supported.": "仅支持 http(s) 图片链接。",
  "Linked image added. The URL is stored, not downloaded.": "外链图片已插入；只保存链接，不下载图片。",
  "New draft created.": "已新建文稿。",
  "Delete this draft and all its images and AI results?": "删除该文稿及其全部图片和 AI 结果？",
  "Draft deleted.": "文稿已删除。",
  "Checking structure, word choice and grammar…": "正在检查结构、用词与语法…",
  "Check complete. Suggestions are hints only; the draft was not changed.": "检查完成。建议仅作提示，正文未被改写。",
  "Translating the whole draft…": "正在翻译整篇文稿…",
  "Translation ready.": "译文已生成。",
  "Scoring the essay…": "正在评分…",
  "Score ready. Word counts were calculated locally.": "评分完成。字数统计在本地完成。",
  "Markdown exported.": "Markdown 已导出。",
  "Text exported.": "TXT 已导出。",
  "Check writing": "检查写作",
  "Translate to Chinese": "全文译中",
  "Scoring…": "评分中…",
  "Score essay (P2)": "作文评分（P2）",
  "Delete draft": "删除文稿",
  "Connect an AI provider in Settings → Ask AI to enable check, translation and scoring.": "请在「设置 → Ask AI」连接 AI 供应商后使用检查、翻译与评分。",
  "Writing checks": "写作检查",
  "hints only · never rewrites the draft": "仅提示 · 不改写正文",
  "Click Check writing to see structure, word choice and grammar hints.": "点击「检查写作」查看结构、用词与语法提示。",
  Ignore: "忽略",
  structure: "结构",
  word: "用词",
  grammar: "语法",
  "Chinese translation": "中文译文",
  "Translate the whole draft on demand; the English text stays unchanged.": "按需翻译整篇文稿，英文原文保持不变。",
  "Essay score": "作文评分",
  "P2 · manual trigger": "P2 · 手动触发",
  "Word counts update as you type. Scoring runs only when you click the button.": "字数随输入实时更新；仅在点击按钮时评分。",
  Structure: "结构",
  "Word choice": "用词",
  Grammar: "语法",
  Length: "篇幅",

  // AI
  "Ask AI": "询问 AI",
  "New conversation": "新建对话",
  "Continue with ChatGPT": "使用 ChatGPT 继续",
  "Sign in with ChatGPT": "使用 ChatGPT 登录",
  "Sign out": "退出登录",
  Thinking: "思考中…",
  Send: "发送",
  Stop: "停止",
  "AI provider": "AI 供应商",
  "Custom endpoint": "自定义端点",
  "DeepSeek": "DeepSeek",
  "Tongyi Qianwen": "通义千问",
  Kimi: "Kimi",
  "Zhipu GLM": "智谱 GLM",

  // Settings
  Settings: "设置",
  General: "常规",
  Storage: "存储",
  Appearance: "外观",
  Theme: "主题",
  Light: "浅色",
  Dark: "深色",
  Language: "界面语言",
  English: "English",
  "Chinese (Simplified)": "简体中文",
  "PDF dark mode": "PDF 深色模式",
  Reading: "阅读",
  "Scan languages": "扫描语言",
  "Backup & restore": "备份与恢复",
  "Export JSON backup": "导出 JSON 备份",
  "Restore backup JSON": "恢复 JSON 备份",

  // Common dialogs / menus
  "Document info": "文档信息",
  "Version history": "版本历史",
  "Keyboard shortcuts": "键盘快捷键",
  "Focus mode": "专注模式",
  "Exit focus mode": "退出专注模式",
  "Toggle sidebar (Ctrl+\\)": "切换侧栏 (Ctrl+\\)",
  "Previous page": "上一页",
  "Next page": "下一页",
  "Page number": "页码",
  Print: "打印",
  "About Folio": "关于 Folio",
  "Find in document": "在文档中查找",
  "Match case": "区分大小写",
  "Whole words": "全词匹配",
  "Open from URL": "从网址打开",
  "Password required": "需要密码",
  Close: "关闭",
  Cancel: "取消",
  Delete: "删除",
  "Dismiss all overlays": "收起全部浮层",

  // Welcome
  "Read beautifully.": "优雅阅读。",
  "A calm, fast PDF reader. Your files never leave this device.": "安静、快速的 PDF 阅读器。你的文件永不离开本机。",
  "Opening…": "正在打开…",
  "Open a PDF": "打开 PDF",
  "Drop a PDF, a Word document, a link, or a webpage anywhere, or click to browse": "拖入 PDF、Word 文档、链接或网页，或点击浏览",
  "Drop a PDF, a link, or a webpage anywhere, or click to browse": "拖入 PDF、链接或网页，或点击浏览",
  "Try a sample document": "试用示例文档",
  Recent: "最近打开",
  "Clear all": "清空",
  page: "页",
  pages: "页",
  "Remove from recent": "从最近打开中移除",

  // Search
  "Searching…": "搜索中…",
  "No results": "无结果",
  of: "/",
  "Results may be incomplete while text is being recognized": "文字识别中，结果可能不完整",

  // Ask AI panel
  "Connect an AI provider to ask questions": "请先连接 AI 供应商再提问",
  "Ask about the selected passage…": "询问所选段落…",
  "Ask about this document…": "询问这篇文档…",
  "Ask AI is available in the Folio desktop app.": "Ask AI 仅在 Folio 桌面版可用。",
  "Checking connections…": "正在检查连接…",
  "Choose a model for your questions.": "请选择提问使用的模型。",
  "Add your API key in Ask AI settings. Your key stays encrypted on this device.": "请在 Ask AI 设置中填写 API Key，密钥加密保存在本机。",
  "Open Ask AI settings": "打开 Ask AI 设置",
  "Connect your own API key": "连接你自己的 API Key",
  "Folio sends the passage you ask about and the conversation to this provider. Its terms and billing apply.": "提问时 Folio 会把相关段落和对话发送给该供应商，费用与条款以其为准。",
  "key stored securely on this device": "密钥已安全存储在本机",
  Change: "更改",
  "Checking…": "检查中…",
  "Check connection": "检查连接",
  "Base URL": "接口地址",
  "API key": "API Key",
  "Enter the key again to keep using it": "重新输入密钥以继续使用",
  "Paste your API key": "粘贴 API Key",
  Connect: "连接",
  "Get an API key": "获取 API Key",
  "Couldn't update the provider.": "无法更新该供应商。",
  "Couldn't update the provider. Try again.": "无法更新该供应商，请重试。",
  "Connection verified.": "连接验证成功。",
  "Applies to menus and buttons. PDF text and dictionary meanings are unchanged.": "仅影响菜单与按钮；PDF 正文与词典释义不变。",
  Provider: "供应商",
  "Ask AI provider": "Ask AI 供应商",
  "Backup & restore (vocabulary & sentences)": "备份与恢复（生词与句库）",
  "Export all vocabulary and saved sentences to one JSON file, or restore from a previous backup. Import replaces the current collections.": "将全部生词和句库导出为一个 JSON 文件，或从备份恢复。导入会替换现有内容。",
  "Restore from JSON…": "从 JSON 恢复…",
  "Recognized text": "已识别文字",
  "Saved recognized text": "已保存的识别文字",
  "Recognized text is stored on this device so you can search it later.": "识别文字保存在本机，便于之后搜索。",
  "Clear saved text": "清除已保存文字",
  Signatures: "签名",
  Updates: "更新",
  "Check again": "重新检查",
  "Checking connection…": "正在检查连接…",
  // M7: whole-sentence translation, docked cards, background themes
  "AI translation": "AI 整句翻译",
  "Translate again": "重新翻译",
  "Translating…": "翻译中…",
  "Asking AI for a whole-sentence translation…": "正在请 AI 翻译整句…",
  "Connect an AI provider in Settings to translate whole sentences.": "请先在设置中连接 AI 供应商，以启用整句翻译。",
  "Preparing translation…": "准备翻译…",
  "Word-by-word glossary (offline)": "逐词释义（离线）",
  // M8: separated underline tool, on-demand sentence structure, shortcuts
  "Underline the selection in its own color": "用独立颜色给所选文字加下划线",
  "Sentence structure": "句子结构分析",
  "Analyze clauses, phrases and the core sentence on demand.": "按需分析句子主干、从句与介词短语，不会在每次翻译时自动执行。",
  "Analyze structure": "分析句子结构",
  "Analyze again": "重新分析",
  "Analyzing…": "分析中…",
  "Word card": "单词卡",
  "Card position": "查词卡片位置",
  "Show word cards in the left panel instead of floating over the PDF.": "将单词卡放在左侧面板，不再悬浮遮挡正文。",
  Floating: "浮层",
  "Left panel": "左侧面板",
  "Background theme": "背景主题",
  "Changes the app background and panels; PDF page colors stay untouched.": "只改变界面背景与面板配色，不影响 PDF 页面本身。",
  Default: "默认",
  "Deep navy": "深蓝夜色",
  Sepia: "羊皮纸",
  Slate: "雾蓝灰",
  Mint: "护眼绿",
};
