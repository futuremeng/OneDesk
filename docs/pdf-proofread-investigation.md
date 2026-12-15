# PDF 接入 LangFixer 审校通道 — 调查报告

只读调查，不改代码。目标：搞清 Word 审校链路、PDF 现有能力，评估两条接入路线。

## 1. Word 审校链路（已接入，完整链路如下）

### 1.1 触发入口

- 命令注册：`apps/docs/src/shared/commands.ts:431`（`'ai-proofread'`，绑菜单键 `menuAiProofread`）；pro 模式开关 `commands.ts:163-166`（`proofread-pro-mode`）。
- 处理器：`apps/docs/src/renderer/commands/menu-commands.ts:2686-2688` → `host.aiProofread()`；快捷键 F7 在 `apps/docs/src/renderer/shortcuts.ts:640`。
- 渲染层入口：`apps/docs/src/renderer/App.tsx:8980`（`runAiProofread`）→ 实际执行在 `App.tsx:8840`（`runProofreadPassFrom`）。

### 1.2 文本抽取在哪一层

docx 打开后由 docx-engine 载入 Tiptap/ProseMirror 编辑器状态；审校**不走独立的 docx 解析**，而是直接遍历编辑器文档：

- `apps/docs/src/renderer/editor/proofread.ts:57` `collectProofreadParagraphs()` — 按文档顺序收集所有非空 textblock（正文+表格单元格；页眉/页脚/文本框是独立 PM 状态，各有自己的流程）。
- 段落文本用 `editor.state.doc.textBetween(from, to, '\u2029')` 取（`proofread.ts` 的 `runProofreadDetectPass` 内）。

### 1.3 审校请求在哪发出

- 遍历器：`proofread.ts:447` `runProofreadDetectPass()` — 每段一次调用 `opts.detect(lang, text, signal)`；语言由 `proofread.ts:302` `proofreadLangHint()` 推断（kana→ja，Han→zh，Latin→en）。
- 渲染层把 detect 委托给主进程（CORS/CSP）：`App.tsx:8870` 附近 `window.desktop.proofreadDetect({ requestId, baseUrl, token, lang, text, level, forceLlm })`。
- 主进程发请求：`apps/docs/src/main/docs-main.ts:8366` `ipcMain.handle('ai:proofread-detect')` — `net.fetch POST {baseUrl}/gec/detect`，`Authorization: Bearer <token>`，body `{lang, text, level, force_llm}`，180 秒超时（`docs-main.ts:8378`）。取消走 `ai:proofread-detect-cancel`（`docs-main.ts:8427`）。
- 服务地址与令牌：默认 `https://langfixer.jiulu.ltd` 在 `packages/ai-provider/src/providers.ts:596`（`proofread: { baseUrl, token }`）；设置界面在 `apps/shell/src/renderer/src/SettingsModal.tsx`（约 1366 行，占位符即默认 URL）。本机测试实例 `http://127.0.0.1:4801` 只是 settings 里改 baseUrl 的用法（`skills/onedesk/SKILL.md:305` 有记录）。
- 响应解析：`proofread.ts:340` `detectEdits()` — 服务端 span 是 UTF-8 字节偏移，`proofread.ts:315` `byteSpanToUtf16()` 换算成 JS 字符偏移，丢弃已等于 correction 的项、去重叠。

### 1.4 建议怎么回写

- 扫描阶段**不写文档**：每条建议成为一个 `ProofreadSuggestion` 行，经 `onSuggestion` 进入 AI 面板（`apps/docs/src/renderer/ai/AiPanel.tsx:320-326`，diff 渲染 `apps/docs/src/renderer/ai/proofread-diff-rows.tsx`）。
- 用户点"接受"：`App.tsx:5230` `resolveProofreadSuggestion` → `proofread.ts:582` `landProofreadSuggestion()`：
  - `proofread.ts:541` `locateProofreadLanding()` 按**文本再定位**（不是记忆偏移），容忍扫描后的编辑；
  - `proofread.ts:122` `minimalEdits()` token-LCS 只改差异岛屿，写成以 `PROOFREAD_AUTHOR = 'AI'` 为作者的 tracked revision（`w:ins`/`w:del`，经 `revisions.ts` 的 `TRACK_AUTHOR`）；
  - 审校过程自动开 Track Changes，清单处理完归还（`App.tsx:8864` 附近 `autoTrack`、`settleProofreadIfEmpty` `App.tsx:5209`）。
- 反馈闭环：接受/拒绝时把服务的原始 error 对象原样 POST 到 `{baseUrl}/gec/feedback` — `App.tsx:5186` `sendProofreadFeedback` → `docs-main.ts:8484` `ai:proofread-feedback`；匹配用 `proofread.ts:732` `matchFeedbackEdit()`（文本优先，位置只作平手裁决）。
- pro 模式（`proofread.ts` 顶部注释 flow P06）：把原文另存一份副本（`docs-main.ts:10537` `docs:save-proofread-copy`），副本 tab 开机自动跑审校（`apps/docs/src/shared/ipc.ts:37-43` `ProofreadCopyPayload`）。

## 2. OneDesk 现有 PDF 能力

### 2.1 打开 / 渲染

- PDF 是独立 app：`apps/pdf`。渲染在 renderer 层用 **pdfjs-dist**：`apps/pdf/src/renderer/PdfPage.tsx:3`（`pdfjs-dist/legacy/build/pdf.mjs`，canvas 渲染 + TextLayer 文本层 + AnnotationMode）。
- 编辑/操作类能力在 main 层用 **PDFium wasm**（`@embedpdf/pdfium`）：`apps/pdf/src/main/text-edit.ts`（字符级文本编辑）、`pdf-shrink.ts`、`redaction.ts` 等；wasm 加载单例见 `apps/pdf/src/main/wasm-path.ts`。
- 按 app 注意 CLAUDE.md 的 build 陷阱：`apps/pdf/src/main` 编译进 **shell** 构建。

### 2.2 文本提取（三条现成路径）

1. `apps/pdf/src/renderer/search.ts:77` — pdfjs `page.getTextContent()`，建全文搜索索引（带 quad 定位，供高亮/搜索）。
2. `apps/pdf/src/main/read-text.ts` — PDFium 只读文本提取（MCP `read_pdf` 用）：逐页 content-order 文本 + 每页字符数（扫描页为 0 的探针）。
3. `packages/pdf2docx/src/extract/` — PDFium **字符级**提取（`ir.ts:16` `PdfChar`：unicode、tight/loose glyph box、baseline、fontSize、font），是质量最高的抽取层。

另外 CLI/agent 侧有 `packages/file-parse/src/pdf.ts` 的 `pdfToText`（pdfjs Node 端）。

### 2.3 段落/位置分析

- `apps/pdf/src/renderer/text-block.ts` — 在搜索索引之上做行→段→文本框聚类（含每行 rect、断段启发式），已有"按页拿段落"的雏形。
- `packages/pdf2docx/src/pipeline.ts` — extract→analyze 纯几何布局分析，含跨页段落缝合（`pipeline.ts:206` 起）。

### 2.4 PDF → docx 转换：已有，且是完整闭环

- 纯函数包 `@onedesk/pdf2docx`：`packages/pdf2docx/src/index.ts:47` `convertPdfToDocx()`（PDFium 抽取 → 几何分析 → docx-engine 重建；扫描页可走本地 OCR `ocr-vision.ts`：macOS Vision / Windows.Media.Ocr）。
- 主进程封装：`apps/shell/src/main/pdf2docx-local.ts:84` `convertPdfFileToDocxLocal()`（wasm 单例 + OCR 引擎 + 密码重试 `convertWithPasswordRetry`）。
- 用户入口：PDF app 转换器下拉（`apps/pdf/src/renderer/App.tsx:8017` `convertTo` → `pdf:convert-office`）和 File 菜单 → `apps/shell/src/main/index.ts:7487` → `exportPdfAsDocxLocal()`（`index.ts:7084`）：保存对话框、密码提示、进度条、降级/扫描页提示，最后 `index.ts:7211` **`openDocumentPath(picked.filePath)` 直接在 Word tab 打开转换产物**。

## 3. 两条候选路线的差距

### 路线 a：PDF → docx 转换后复用 Word 链路

已具备：转换器全链路（2.4）+ Word 审校全链路（1）+ 打开进 Word tab。

缺口：

- **入口**：没有"审校这个 PDF"的一键动作。需要把转换产物以 pro 模式副本的方式打开（`ProofreadCopyPayload` + `autoProofread` 已存在，`ipc.ts:37-43`），并跳过/适配保存对话框（审校副本应落在临时/同目录命名文件）。工作量小：shell 主进程加一个 `pdf:proofread` 流程，复用 `convertPdfFileToDocxLocal` + 现有 tab 打开逻辑。
- **回写位置**：所有建议落在**转换后的 docx 副本**上，与原版式无位置对应；原 PDF 不被标注。这是设计取舍而非缺陷（转换本身有版式损耗）。
- **转换质量依赖**：扫描页需 OCR；图像降级页丢文字（`index.ts:7150-7175` 已有 warnings/OCR 通报）。审校前应把 warnings 透传给用户。
- 分页/页面对应：转换后的 docx 分页 ≠ PDF 分页（docx 重排版），"第几页有问题"只能按副本计。

### 路线 b：直接对 PDF 抽取文本调审校 API

已具备：

- 审校核心算法全部是**纯文本函数**，可直接复用：`byteSpanToUtf16`、`detectEdits`、`minimalEdits`、`proofreadLangHint`（`proofread.ts`）。目前它们埋在 docs renderer 里且 import 了 Tiptap 类型 — 要抽包（如 `packages/proofread-core`）或复制。
- detect 的 IPC 处理器 `ai:proofread-detect` 注册在 `docs-main.ts`，而 docs main 编译进 shell 进程（CLAUDE.md 陷阱第 1 条），**处理器对所有窗口可用** — pdf preload 只需暴露一个 bridge。
- pdf app 已有 `getAiSettings()`（`apps/pdf/src/shared/ipc.ts:1332`），`AiSettings.proofread` 是共享配置，无需新设置面。
- 高亮回写有现成通道：PDF 的注释层（`apps/pdf/src/renderer/annotations.ts`、`annotation-catalog.ts`、markup 高亮）+ 搜索索引的 quad 数据（`search.ts`）可做"点建议行 → 页面高亮定位"。

缺口：

- **段落抽取**：pdfjs 的 textContent 是无结构的行碎片；需要用 `text-block.ts` 聚类（目前只为文本编辑/比较服务）或 `pdf2docx` 的 analyze 层出段落。扫描页需要接 OCR（pdf app 已有 `ocr.ts`/`ocr-layer.tsx`）。
- **位置映射**：建议的字节偏移 → 段内 UTF-16 偏移已有算法，但"段落 ↔ 页面 quad"的映射要新建：detect 返回的 span 只到段落文本，要落回页面高亮需把段落的 `text-block.ts` 行/quad 结构带在建议对象里（docs 的 `ProofreadSuggestion` 没有页面/quad 字段）。
- **接受/落地**：Word 的落地是 tracked revision；PDF 没有对应物。PDF 的"落地"只能是（i）注释高亮标记 + 用户手动改文本（pdf 已有 pdfium 文本编辑 `text-edit.ts`），或（ii）改文字后局部重排（PDF 无重排，改长句会破版）。这是最大设计缺口 — 建议 PDF 只做"检测 + 高亮 + 建议清单"，不做自动落地。
- **反馈闭环**：`/gec/feedback` 需要原始 error 对象 + 段落文本，数据结构可照搬 `ProofreadFeedbackEdit`，成本低。
- **分页**：按页检测天然保页，但要控制单请求段落数与 180s 超时；跨页段落缝合是可选增强。

## 4. 推荐

**先做路线 a（推荐，工作量 ≈ 2-4 天）**：转换器 → Word tab 的链路已经全通，只差一个"AI 审校"入口把转换产物当 pro 模式副本打开并自动 `runProofreadPassFrom(0)`。产出立即可用：建议清单、tracked revision 落地、feedback 闭环全部继承，零新审校逻辑。风险点：① 转换质量（扫描页/图像页 → 透传 warnings + OCR 提示，已有）；② 副本文件命名与落盘位置（审校副本不落原 PDF 旁边会困惑用户）；③ 大文档转换耗时（已有进度条与在飞守卫）。

**路线 b 作为二期（工作量 ≈ 1.5-2 周）**：抽 `proofread-core` 包 + pdf 侧段落抽取（text-block 聚类）+ 建议行→页面高亮（注释层）+ 反馈闭环。风险点：① pdfjs/pdfium 抽取的行碎片聚段质量决定检测段落边界（跨行断词、连字符 `restoreLineHyphens` 已有但只在 read-text 路径）；② 无 tracked-changes 等价物，接受/落地只能走注释+手改，体验弱于 Word；③ quad 映射在多栏/竖排/旋转页上易错。适合"在 PDF 上直接标问题"的场景，与路线 a 不冲突、可共存。
