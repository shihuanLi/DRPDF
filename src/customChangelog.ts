// DRPDF release history (M1..M26 milestones + independent software version line starting
// at 1.0.1), distilled from the milestone verification reports in E:/AI/workbuddy/APP-PDF/
// and the delivered source. DRPDF's software version increments independently of Folio.

export interface CustomRelease {
  milestone: string;
  version?: string;
  date: string;
  title: string;
  items: string[];
}

export const customReleases: CustomRelease[] = [
  {
    milestone: "M26",
    version: "1.0.9",
    date: "2027-01-01",
    title: "应用方案 C 图标并接入自有 GitHub 自动更新",
    items: [
      "正式应用 logo 候选方案 C「高亮光束」并统一 favicon，替换 build/icon.png、electron/icon.png 与 Windows ico，应用图标与界面标识保持一致。",
      "恢复自有 GitHub 自动更新链路（检查 → 自动下载 → 一键安装），更新源指向 shihuanLi/DRPDF，安装版可自动检查并升级到最新 Release。",
      "仓库改名为 shihuanLi/DRPDF 并设为公开，同步 package.json / dev-app-update.yml / 主进程更新源 / git remote，支持 1.0.8 自动升级到 1.0.9。",
    ],
  },
  {
    milestone: "M25",
    version: "1.0.8",
    date: "2026-12-31",
    title: "朗读面板按钮行溢出修复与全元素边界验收",
    items: [
      "修复朗读面板按钮行溢出：Read selection / Pause reading 等按钮文字曾伸出面板右边界形成黑块；根因是 grid 的 1fr 默认 min-content 被 nowrap 文案撑破容器。改为 repeat(2, minmax(0,1fr))、面板加宽至 304px 并给按钮文字加省略兜底，按钮不再越界。",
      "强化验收：改为对朗读面板内全部子元素（标题、4 个按钮、Voice/语速下拉、提示文字）逐一做边界与裁切扫描，杜绝同类溢出再漏检。",
    ],
  },
  {
    milestone: "M24",
    version: "1.0.7",
    date: "2026-12-28",
    title: "朗读高亮不遮挡文字、音色下拉防溢出、快捷键可自定义",
    items: [
      "修复朗读高亮遮挡原单词：高亮块改为半透明（mix-blend-mode: multiply，夜间 screen），底层 canvas 文字清晰透出；垂直与水平一律取当前单词自身的 Range 字形矩形，消除父 span 盒带来的高度跳动与错位。",
      "修复朗读面板「音色」下拉文字溢出：缩短默认项文案为「自动优选」，下拉框改为 flex 约束宽度并裁剪长语音名，1080px 及其他宽度下均不越界。",
      "快捷键可自定义：Keyboard shortcuts 面板中应用内快捷键可点击录制改键，支持冲突/系统保留键检测、localStorage 持久化与「恢复默认」；全局截屏快捷键经 IPC 同步至主进程重新注册，改键后立即生效。",
    ],
  },
  {
    milestone: "M23",
    version: "1.0.6",
    date: "2026-12-28",
    title: "英文朗读高亮校准、自然语音与应用图标升级",
    items: [
      "修复英文 PDF 朗读逐词高亮错位：高亮块垂直位置改由当前单词自身的字形矩形计算，不再依赖可能跨多行的父 span 字形盒（密集英文数据手册中会出现高亮横跨两行、卡在词间的问题）；单行 span 仍采用更贴合的字形盒，并清除旧 CSS Custom Highlight 残留，避免双重高亮。",
      "过滤 Windows SAPI 语音在句边界（charLength=0）触发的空白高亮小方块，只在词边界绘制跟读高亮。",
      "改善离线朗读的机械感与「一个词一个词念」：按句切分朗读（逐句语调更自然，并规避长语音在 Chromium 中约 15 秒被截断的问题）；英语音色自动优选自然/温和语音、降低最生硬的 Microsoft Mark 优先级；朗读面板新增「音色」下拉，可选系统已装英语音色并记忆偏好，全程仍离线、无需 AI 或联网。",
      "全新设计 DRPDF 应用图标：珊瑚红渐变圆角底 + 折角文档 + 黄色跟读高亮条 + 声波朗读徽章，替换 build/icon.png、electron/icon.png、Windows ico 与应用内 favicon，在小尺寸（32px/48px）下依然清晰有辨识度。",
      "软件版本独立递增至 1.0.6；架构来源 Folio 1.17.0 与停用上游自动更新的策略保持不变。",
    ],
  },
  {
    milestone: "M22",
    version: "1.0.5",
    date: "2026-12-28",
    title: "PDF 朗读交互修复",
    items: [
      "修复朗读控制条在窄窗口（约 1080px）下向左溢出、遮挡标注工具栏的问题：改为顶栏单个「朗读」按钮 + 按需弹出的朗读面板，顶栏不再拥挤，标注工具（选择/高亮/下划线/画笔/文本/签名/编辑模式）全部完整可见。",
      "修复暂停/继续、停止与语速下拉在溢出区被上层按钮挡住、无法操作的问题：所有朗读控件移入弹出面板内，均可正常点击；朗读中可随时暂停/继续、调速（0.75–1.5×）或停止；点击面板外或按 Esc 自动收起。",
      "修复朗读逐词高亮的垂直位移：由 CSS Custom Highlight 的背景盒改为按字形盒精确定位的覆盖层（水平取词范围、垂直对齐 span 字形盒），不再切过字母升部（如 They、handwritten、lighthouse），与字形盒垂直偏差 ≤1px，且不修改 PDF 文本层。",
      "软件版本独立递增至 1.0.5；架构来源 Folio 1.17.0 与停用上游自动更新的策略保持不变。",
    ],
  },
  {
    milestone: "M21",
    version: "1.0.4",
    date: "2026-12-28",
    title: "PDF 阅读朗读与单词发音",
    items: [
      "PDF 文件浏览界面新增本地离线单词发音：单击任意英文单词弹出的查词浮窗中加入「朗读」按钮，用系统英语语音即时发音，无需联网或 AI、不耗 token，离线可用。",
      "PDF 阅读界面新增「朗读本页 / 朗读选区」：顶部工具栏加入紧凑朗读控制条，支持朗读当前页或选中文字、暂停/继续、停止与四档语速（0.75/1/1.25/1.5×），按语音边界逐词黄色高亮跟读，全程不修改 PDF 文本层内容与版式。",
      "复用写作工坊已验证的离线 TTS 与 CSS Custom Highlight 机制，切换文档或关闭时自动中断朗读并清除高亮，与查词、划词翻译、拼写提示等功能互不干扰。",
      "软件版本独立递增至 1.0.4；架构来源 Folio 1.17.0 与停用上游自动更新的策略保持不变。",
    ],
  },
  {
    milestone: "M20",
    version: "1.0.3",
    date: "2026-12-27",
    title: "PDF 段落重排与离线朗读",
    items: [
      "PDF 编辑升级为「段落框聚类 + 框内换行重排」：改长单词/文本时在原段落矩形内自动换行重排，不再水平压扁；块外标题、图片、其他段落保持不动；超出原段落容量时明确拒绝并提示缩短文本或改用写作/导出 Word 方式（沿用 PDFium 架构，零新增依赖）。",
      "明确能力边界：不支持推动下方版面/跨页续排、不新增 CJK 中文字形（中文内容请走写作工坊 / 导出 Word）。",
      "写作工坊新增本地离线 TTS 单词读音：单击单词浮窗内「朗读」按钮，用系统英语语音即时发音，无需联网或 AI。",
      "写作工坊新增全文/选区朗读（本地离线 TTS）：支持朗读全文、朗读选中文字、暂停/继续/停止、四档语速（0.75/1/1.25/1.5x），并按语音边界逐词黄色高亮跟读，不修改编辑内容与格式。",
      "保持 1.0.2 的写作富文本、离线拼写纠错、单击释义、PDF/Word 导出与 PDF 编辑字体重叠修复等全部功能。",
    ],
  },
  {
    milestone: "M19",
    version: "1.0.2",
    date: "2026-12-24",
    title: "写作工坊升级与 PDF 编辑修复",
    items: [
      "写作工坊支持导出 PDF 与 Word（.docx）：富文本标题、颜色、下划线、波浪线与缩进格式保留；Word 内图片以「[图片: 说明]」占位保留位置（导出 PDF 时本地图片嵌入真图、外链图片显示占位说明）。",
      "新增本地离线拼写纠错：基于内置 ECDICT 词库实时以红色波浪线标出错词，单击弹出编辑距离 1 候选建议并支持一键替换（无需联网或 AI）；同时保留可选 AI 深度检查用于真词误用与语法语境。",
      "新增单击单词本地浮窗释义：单击任意英文单词即弹出 ECDICT 离线音标与中文释义（不耗 AI token，未连接 AI 时同样可用）。",
      "移除作文评分入口与导出中的评分段落，精简右侧写作面板。",
      "正文升级为富文本所见即所得编辑器：工具栏支持正文/标题 1-3、增加/减少缩进、预设与自定义字体颜色、下划线与红色波浪线，插入图片直接内嵌显示并兼容旧纯文本文稿。",
      "修复 PDF 编辑模式字体重叠问题，提升文本编辑重叠场景下的排版稳定性。",
    ],
  },
  {
    milestone: "M18",
    date: "2026-12-24",
    title: "版本号独立与版本变更表",
    items: [
      "软件版本号改为 DRPDF 独立维护，自 1.0.1 起随功能叠加（不再把上游 Folio 的 1.17.0 作为本软件版本号）。",
      "关于中新增「架构来源：Folio 1.17.0」，说明本软件采用 Folio 架构、由 DRPDF 独立开发。",
      "停用指向上游 Folio 发布源的自动更新，避免安装版把上游 1.17.0 误判为新版本覆盖安装。",
      "设置中的更新日志入口统一指向 DRPDF 定制版本变更表。",
    ],
  },
  {
    milestone: "M17",
    date: "2026-12-24",
    title: "分层翻译策略与本地 / AI 界面标示",
    items: [
      "单词/短语沿用本地离线 ECDICT 词典；句子翻译与截图翻译改用 AI，整段一次 AI 调用覆盖选区，支持「中文覆盖 / 对照 / 仅原文」三态切换。",
      "AI 未连接时明确提示「请先在 主界面 → 设置 → Ask AI 连接 AI 供应商并选择模型」，并提供「关闭并前往 AI 设置」入口（新增 folio:open-ai-settings IPC），绝不静默降级为逐词释义；AI 失败显示错误并可重试。",
      "界面明确标示「本地 vs AI」：单词卡标「本地词典 · 离线（不耗 AI）」、句子卡标「AI 整句翻译」与「本地逐词参考 · 非 AI 翻译」，设置页顶部集中展示分工说明。",
      "M16 关闭链路、固定 ×、引导条、无假按钮与 z-index 层级全部保留，CDP 真实复现 22/22 通过。",
    ],
  },
  {
    milestone: "M16",
    date: "2026-12-22",
    title: "截图功能重构：关闭链路、离线逐行覆盖与堵漏洞",
    items: [
      "修复「收不回去」：Ctrl+Shift+S 改为 toggle、全局 Escape 仅在遮罩打开期间注册、ready-to-show 后主动抢焦点、新增右上角固定 ×、点空白关闭与顶部引导条。",
      "纯离线逐行原位中文覆盖：按 tesseract 行 bbox 把中文释义盖在每行英文原位置，支持「中文覆盖 / 对照 / 仅原文」三态与提取文本、复制。",
      "移除四个灰显假按钮与释义堆砌卡片，逐行释义限长、层级清晰互不重叠；新增 text.ts 纯函数单测，全量 351 测试通过。",
    ],
  },
  {
    milestone: "M15",
    date: "2026-12-22",
    title: "三项修复：侧栏主题边框、大纲五级标签与截屏可发现性",
    items: [
      "修复侧栏深色/浅色主题与边框双线问题，翻译面板同步跟随主题，侧栏展开时无双边框。",
      "大纲标题按层级加粗（L0 700 / L1 600 / L2–L4 500），五级 marker 颜色与形状区分并在深色主题下提亮。",
      "顶栏相机按钮与 More 菜单、快捷键面板均标注「截屏翻译 / 截屏 OCR（Ctrl Shift S）」，提升入口可发现性。",
    ],
  },
  {
    milestone: "M14",
    date: "2026-12-21",
    title: "六项需求与 DRPDF 品牌基线",
    items: [
      "大纲标签醒目化（五级 9–12px marker，L0/L1 标题加粗）；单击单词显示本地释义卡，不再误触发 AI 整句翻译。",
      "离线整句翻译增强（350 词组表 + 句型微调，engine=offline-gloss+phrases）；上线 Ctrl+Shift+S 快捷键截屏翻译与一键复制。",
      "改名 DRPDF（productName / artifactName / executableName / desktopName），CUSTOM_MILESTONE=M14，appId=app.folio.reader、version=1.17.0 保持不变。",
    ],
  },
  {
    milestone: "M13",
    date: "2026-12-21",
    title: "七项需求全面检查与优化",
    items: [
      "中文化复查：17/17 CDP 回归通过，设置三个 tab 英文残留为 0；新增 electron/locale.cjs 的 isZh() 与 folio:set-locale，使原生弹窗跟随界面语言。",
      "核查版本号显示、自更新能力与句子翻译是否依赖 AI；补充划句体验说明与写作拼写/时态错误提醒。",
      "DICT 校验 638 个 key 零重复，写作纠错 CDP 10/10、Vitest 330/330 通过。",
    ],
  },
  {
    milestone: "M12",
    date: "2026-12-13",
    title: "英文写作模块（Draft Studio）",
    items: [
      "按 V2.8 的 FR-42 ~ FR-49 全量实现英文写作模块，含写作检查、评分与字数统计。",
      "AI 检查与评分复用「设置 → Ask AI」已配置供应商；CDP 12/12 回归通过。",
    ],
  },
  {
    milestone: "M11",
    date: "2026-12-13",
    title: "侧栏收起与浮窗译文修复",
    items: [
      "修复侧栏收起时浮窗译文卡片的位置与显示问题，长原文正常展示。",
      "同步提交结构分析 Markdown 渲染、中文文案与词查钩子等历史改动，浏览器回归 12/12 通过。",
    ],
  },
  {
    milestone: "M10",
    date: "2026-12-13",
    title: "侧边翻译面板交互修复",
    items: [
      "定位并修复三层根因：过期 effect 清空句子卡、侧栏挂载条件导致舞台宽度回流、单击与拖拽均未直接驱动 SentenceCard。",
      "收敛关闭句子卡调用点至 3 处（Ctrl+X、Escape、面板 ×），仅由快捷键或 × 关闭。",
    ],
  },
  {
    milestone: "M9",
    date: "2026-12-13",
    title: "交互优化与写作需求入册",
    items: [
      "AI 句子结构分析从 Markdown 裸符号改为富文本渲染（复用 react-markdown 安全白名单 + .sc-md 层级样式）。",
      "图 2 红字四项交互真实窗口实测 9/9 通过；英文写作模块需求入册 V2.7。",
    ],
  },
  {
    milestone: "M8",
    date: "2026-12-13",
    title: "六项交互增强与需求/复测审计",
    items: [
      "新增独立下划线标注工具（独立颜色、图标、快捷键与 type:'underline' 持久化），与高亮分离。",
      "修复 90 页长文档滚动被缩略图 effect 反复劫持的问题；按量付费的 AI 单页上下文经审计确认为设计取舍，手册 41 条 FR 全量对照。",
    ],
  },
  {
    milestone: "M7",
    date: "2026-12-12",
    title: "四项修复与增强",
    items: [
      "修复 DeepSeek 已存 key 但 Ask AI 停在「连接供应商」的问题：挂载时写盘预设默认模型，新增 savedAiModel(provider) 回退逻辑。",
      "AI 翻译与对话共用同一模型解析逻辑，避免历史用户 localStorage 缺少模型 key 时对话中断。",
    ],
  },
  {
    milestone: "M6",
    date: "2026-12-12",
    title: "体验改进与客户场景走查",
    items: [
      "按客户阅读动线完整走查：启动、打开 sample.pdf、侧栏 tab 与大纲跳转、标注工具、划词/划句、译文面板、设置与中英切换。",
      "核验 app://folio 协议、preload 桥与 ECDICT、橡皮擦光标、Ctrl+X 与设置记忆，全程无渲染异常。",
    ],
  },
  {
    milestone: "M5",
    date: "2026-12-12",
    title: "打包验证与漏洞审计",
    items: [
      "核验打包产物清单与产物功能，完成安全漏洞审计。",
      "发现并处置 CSV/TSV 公式注入（Spreadsheet Formula Injection，CWE-1236）等风险，最终回归通过。",
    ],
  },
  {
    milestone: "M4",
    date: "2026-12-12",
    title: "导入导出 · Anki · JSON 备份",
    items: [
      "聚焦手册 FR 真正缺口，落地收藏数据的导入导出、Anki/CSV 与 JSON 备份能力。",
      "配套多主题与本地句翻译优化，验证结果可复跑。",
    ],
  },
  {
    milestone: "M3",
    date: "2026-12-12",
    title: "FSRS-6 间隔复习",
    items: [
      "选用 ts-fsrs@5.4.2 实现真实 FSRS-6 调度：生词入队 → 评「认识/模糊/不认识」→ scheduleReview 计算下次复习时间并写回 IndexedDB。",
      "顶栏与侧栏到期计数即时刷新，完成复习闭环与客户体验走查。",
    ],
  },
  {
    milestone: "M2",
    date: "2026-12-12",
    title: "生词本 / 句库 / 下划线与手势消歧",
    items: [
      "完成生词本、句库与划线收藏闭环；以浏览器 getSelection() 折叠与否作为单击/拖选真值，重构手势消歧。",
      "划句卡收敛为一步到位的「选区下划线标注 + 收藏」主按钮；体验自测修复 Esc 与两步删除等卡点。",
    ],
  },
  {
    milestone: "M1",
    date: "2026-12-12",
    title: "英文 PDF 精读辅助工具基线",
    items: [
      "接入 ECDICT 完整离线词库（77 万词条，支持词形还原 running→run），单击查词显示释义卡。",
      "修复验证页连点叠加卡片等缺陷，统一所有出卡路径先关闭旧卡片，同时仅存在一个卡片窗口。",
    ],
  },
];
