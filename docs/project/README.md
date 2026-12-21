# 项目开发资料 / Project Development Docs

本目录收录 Folio PDF 精读工具（fork + 定制开发）从 M1 到 M13 的完整开发资料。
所有报告为**可直接用浏览器打开的 HTML 文件**，结论先行、含对照表与截图证据。

## 阅读顺序（建议）

| 阶段 | 报告 | 内容 |
|------|------|------|
| 立项 | `reports/功能需求开发手册.html` | V2.8 需求基线，FR-01 ~ FR-49；第 27 章写作模块 S7 已开发，第 28 章为实现对照 |
| 立项 | `reports/S1-改造点对照表.html` | 需求 → 源码改造点映射 |
| 开工 | `reports/开工速查卡.html` | 环境与命令速查 |
| M1 | `reports/M1-功能说明与验证报告.html` | 词库识别、快速连点多窗口修复、用户视角自测 |
| M2 | `reports/M2-功能说明与验证报告.html`、`M2-体验自测报告.html`、`M2-交互改进报告.html` | 生词本/句库、划词体验、拖拽误触修复 |
| M3 | `reports/M3-功能说明与验证报告.html` | FSRS 复习引擎 |
| M4 | `reports/M4-功能说明与验证报告.html` | 数据导出（CSV/TSV/Anki/JSON）与公式注入防护 |
| M5 | `reports/M5-打包验证与漏洞审计报告.html` | electron-builder 打包与漏洞审计 |
| M6 | `reports/M6-体验改进与场景走查报告.html` | 字体覆盖、大纲分级、橡皮擦、国内 AI 供应商、中文包、左栏译文、Ctrl+X |
| M7 | `reports/M7-四项修复与增强验证报告.html` | DeepSeek 连接修复、AI 整句翻译、词卡左侧面板、背景主题 |
| M8 | `reports/M8-六项交互增强验证报告.html` | 下划线独立、单击翻译、句子结构分析、英文完整显示、去冗余拼接、翻译快捷键 |
| M8 复测 | `reports/M8-复测四项问题-修复与审计综合报告.html` | 侧边栏滚动 + 单击进左栏两个 Bug 的根因修复；AI 单页限制定性 |
| M8 审计 | `reports/M8-需求审计报告.html` | 手册 41 条 FR 逐条覆盖对照 + P0/P1/P2 补强清单 |
| M9 | `reports/M9-交互优化与写作需求入册验证报告.html` | `###`/`**` Markdown 可读化、截图红字交互、英文写作模块需求入册 |
| M10 | `reports/M10-侧边翻译面板交互修复验证报告.html` | 单击/划句自动进左栏、常驻不收弹、切词原地刷新 |
| M11 | `reports/M11-侧栏收起与浮窗译文修复验证报告.html` | × / Ctrl+X 收起整个侧栏；浮窗长句译文卡可见、可关闭 |
| M12 | `reports/M12-英文写作模块开发验证报告.html` | S7 Draft Studio：文稿 CRUD、本地/外链图片、AI 检查不改写、全文译中、评分/字数统计、TXT/MD 导出 |
| M13 | `reports/M13-七项需求全面检查与优化报告.html` | 7 项：中文化复查（500+ 处 + 379 词条）、全面检查、版本号显示、自更新核查、翻译来源评估、划句体验建议、写作拼写/时态提醒 |

## 目录说明

- `reports/` — 开发手册、各阶段验证/审计报告（HTML）
- `verify-scripts/` — 浏览器端到端验证脚本（Playwright-core + CDP）、词典数据校验脚本
- `screenshots/` — 各阶段真实 Electron 窗口截图
- `data/` — 验证用的词库数据样本

## 复现验证

验证脚本需在仓库根目录运行，且需先 `npm install`。注意：

- 跑 Electron 前清除 `ELECTRON_RUN_AS_NODE`：`env -u ELECTRON_RUN_AS_NODE node docs/project/verify-scripts/verify-m8fix-qa.mjs`
- 阅读器 UI 位于 `iframe(?reader)` 内，定位元素时需切换 frame
- 阅读器回归：`node docs/project/verify-scripts/verify-m11.mjs`（CDP 真实点击/键盘）
- 写作模块回归：`node docs/project/verify-scripts/verify-s7.mjs`（CDP 真实点击/输入，AI 桥接打桩，结果写入 `docs/project/data/qa-s7-result.json`）
- 脚本中的 `ROOT` 路径按本机实际路径调整

## 功能栈

Electron + React + TypeScript + Vite；pdf.js 标注编辑器；ECDICT 离线词典（npm 包 `ecdict`）；
`ts-fsrs` FSRS-6 复习；OpenAI 兼容协议接入 DeepSeek / 通义 / Kimi / 智谱 GLM 等国内供应商；
轻量 i18n（中英）；CSV/TSV/Anki/JSON 导出（含 CSV 公式注入防护）。
