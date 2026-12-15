# PDF 审校接入设计方案（收窄版）

前置调查：`docs/pdf-proofread-investigation.md`。主人定调（条目 133 追加）：

1. 先做**内部集成**后端（轻量本地提取）；MinerU API 后端放二期，本设计只留抽象层接口位。
2. 中间解析产物对用户**不可见**（不暴露解析结构、不呈现转换副本）。
3. 审校结果以**标注直接呈现在 PDF 上**（annotation 式落地），不走"转 docx 开副本"那套呈现。

主链一句话：**本地解析（按页取段落 + 字符↔quad 映射）→ 每段送 LangFixer `/gec/detect` → 建议映射回 PDF 坐标，以标注呈现 + 建议清单落地**。

## 1. 解析层抽象：可切换后端的 `pdf-parse`

### 1.1 接口（新增 `packages/pdf-parse/`，纯函数 + 类型）

```ts
export type PdfParseBackendId = 'local' | 'mineru'

/** 解析产物：只在 main/内部流转，UI 永不直接渲染它 */
export interface PdfParsedPage {
  page: number // 1-based
  widthPt: number
  heightPt: number
  /** 阅读顺序的段落块；text 与 charMap 同长 */
  blocks: PdfParsedBlock[]
  /** 该页整页文本（段落 text 顺序拼接，供偏移换算与审计） */
  text: string
  hasTextLayer: boolean // 扫描页 false（chars===0 的探针语义同 read-text.ts）
}
export interface PdfParsedBlock {
  kind: 'paragraph' | 'table' | 'heading' | 'list-item' | 'caption'
  text: string
  /** text 在整页 text 中的 [start, end) */
  range: [number, number]
  /** 逐行 PDF 坐标 quad（y-up，与 MarkupInput.quads 同形，annotations.ts:278）——标注落地全靠它 */
  quads: number[][]
}
export interface PdfParsedDoc {
  pages: PdfParsedPage[]
}

export interface PdfParseBackend {
  id: PdfParseBackendId
  /** bytes 进、结构化产物出；调用方负责传 pdfium/pdfjs 依赖 */
  parse(pdf: Uint8Array, opts: PdfParseOptions): Promise<PdfParsedDoc>
}
export interface PdfParseOptions {
  backend: PdfParseBackendId
  password?: string
  signal?: AbortSignal
  onProgress?(page: number, total: number): void
}
export async function parsePdfDocument(
  pdf: Uint8Array,
  opts: PdfParseOptions,
): Promise<PdfParsedDoc>
```

### 1.2 本地后端（一期，零新依赖）

两个现成来源，推荐 **(a) 为默认**、(b) 为复杂版面的升级位：

- **(a) pdfjs 搜索索引 + 块聚类**（renderer 侧已有）：`apps/pdf/src/renderer/search.ts:73` `buildSearchIndex` 的 `IndexedItem`（`search.ts:12`：字符区间 `[start,end)` + PDF 空间盒）天然携带 char↔quad 映射；`text-block.ts:203` `groupPageBlocks` 已做行→段聚类。段落 `range` 切回 `IndexedItem` 即得逐行 quad——**这是标注落地需要的唯一新胶水**（按字符区间求交、按行聚 quad），零抽取成本。
- **(b) `packages/pdf2docx` 的 extract→analyze**：`pipeline.ts` 的 `extractIrDocument` 出字符级 IR（`ir.ts` 的 `PdfChar`/`Line`/`TextBlock`/`TableBlock`，含阅读顺序、列表 `ListInfo`、脚注、跨页段落缝合），版面分析远强于 (a)，但 IR 的偏移是 pdfium 字符序，做 quad 映射要新写换算。适合留给 MinerU 缺位时提升复杂版面质量，或二期按需启用。

本地后端封装：`(a)` 路径做成 `packages/pdf-parse/src/local.ts`，输入 `SearchIndex`/`PageEntry`（或从 PDF bytes 在 main 进程用同一 pdfjs 重建索引），输出 `PdfParsedDoc`；表格/标题识别先按 `groupPageBlocks` 的现有启发式给粗分类，够用即可（中间产物不可见，分类只影响标注样式）。

### 1.3 MinerU 后端（二期，只留接口位）

- 实现放 `packages/pdf-parse/src/mineru.ts`：`POST {baseUrl}` 提交文件（dual3090 本地化 MinerU 4.4.4+narrative + DocVortex 0.9+narrative），把结构化响应（版面块/表格/阅读顺序/bbox）适配成同一个 `PdfParsedDoc`。**对路线的收益**：阅读顺序与表格识别更准 → 段落边界更干净、表格作为整体块参与检测；quad 来自 bbox，标注落地质量随之后退风险最低。接口位现在就定型：`PdfParseBackend` + `backend: 'local' | 'mineru'` 配置字段，二期只填实现。
- 网络出口与 LangFixer 同款：main 进程 `net.fetch`（renderer 有 CORS/CSP），`sanitizeBaseUrl` 清洗，token 只进 Authorization 头——照抄 `docs-main.ts:8366-8426` 的 `ai:proofread-detect` 模式。

### 1.4 配置项（沿用 LangFixer 通道模式）

`packages/ai-provider/src/types.ts` 的 `AiSettings` 增：

```ts
/** PDF 解析后端；absent = 'local'（默认，零依赖） */
pdfParse?: {
  backend?: 'local' | 'mineru'          // 缺省 'local'
  mineru?: { baseUrl: string; token: string }  // 指向本地化 MinerU 服务
} | undefined
```

- 与 `proofread`（`types.ts:294`）并列；默认 `local` 时无任何配置负担。
- 设置面：`apps/shell/src/renderer/src/SettingsModal.tsx` 加"PDF 解析后端"卡片（对照 proofread 卡片约 1366 行的写法）；连接测试按钮 = 对 `{mineru.baseUrl}` 发一次最小请求（对照 `ai:proofread-test`，`docs-main.ts:8437`）。
- 空 baseUrl 的语义与 LangFixer 一致：空白 = 显式回退 local。

## 2. 审校主链：文件/模块级实现计划

审校核心复用：detect 请求、建议收集、反馈闭环的数据结构在 Word 侧已全部成型（`apps/docs/src/renderer/editor/proofread.ts`），其中**纯函数**（`byteSpanToUtf16:315`、`detectEdits:340`、`minimalEdits:122`、`proofreadLangHint:302`、`errorTypeLabelKey`）与 Tiptap 无关，直接抽包复用。

### 阶段 0：抽象层 + 配置（≈2-3 天）

| 动作                                                                                       | 位置                                                                              |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| 新建 `packages/pdf-parse`：`PdfParseBackend`/`PdfParsedDoc` 类型 + `parsePdfDocument` 分发 | 新包；记得进 app 依赖时同步 `externalizeDepsPlugin` exclude（CLAUDE.md 陷阱 3）   |
| 本地后端实现 (a)：SearchIndex→PdfParsedDoc 胶水 + 逐行 quad 计算                           | `packages/pdf-parse/src/local.ts`                                                 |
| MinerU 桩：`parsePdfDocument` 遇 `backend:'mineru'` 报"未配置/未实现"                      | `packages/pdf-parse/src/mineru.ts`（接口位）                                      |
| 配置字段 + 设置卡片 + 连接测试                                                             | `packages/ai-provider/src/types.ts`、`SettingsModal.tsx`、新 `pdf:parse-test` IPC |

### 阶段 1：检测主链（≈4-5 天）

| 动作                     | 位置                                                                                                                                                                                                                                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 抽审校纯函数包           | 新 `packages/proofread-core`（或并入 `pdf-parse` 同级）；docs 侧 `proofread.ts` 改为 re-import，行为不变、docs 测试兜底                                                                                                                                                                                               |
| pdf preload 暴露审校通道 | `apps/pdf/src/preload/index.ts`：`proofreadDetect`/`proofreadDetectCancel`/`proofreadFeedback` 三个 bridge，指向 shell main 已注册的 `ai:proofread-detect` 等处理器（docs-main 编译进 shell 进程，处理器全局可用——CLAUDE.md 陷阱 1 反向利用，**主进程零新增**）                                                       |
| 段落遍历器               | 新 `apps/pdf/src/renderer/proofread/pass.ts`：镜像 `runProofreadDetectPass`（`proofread.ts:447`），但遍历对象是 `PdfParsedDoc` 的 blocks；语言判定复用 `proofreadLangHint`；每段一次 detect，`onSuggestion` 回调携带 `{ page, block.range, span(UTF-16), quads }`                                                     |
| 建议模型                 | 同目录 `suggestions.ts`：`PdfProofreadSuggestion` = Word 的 `ProofreadSuggestion` 去掉 ProseMirror 定位字段（`locateProofreadLanding` 那套按文本文重定位在 PDF 侧不需要——页面坐标是静态的，文本编辑才需要），加 `quads` 与 `pageIndex`；`ProofreadFeedbackEdit` 结构照搬（feedback 只依赖原始 error 对象 + 段落文本） |
| 入口                     | PDF ribbon 加"AI 审校"按钮 + F7：`apps/pdf/src/renderer/App.tsx`（ribbon 组写法对照 `runAiPreset` 约 8010 行处）；命令 id 注册进 `apps/pdf` 的共享命令表；i18n 键进 `apps/pdf/src/renderer/i18n`（zh 定键集，各语言分片补齐）                                                                                         |

### 阶段 2：标注呈现 + 反馈闭环（≈4-5 天）

| 动作                                                                                                                                           | 位置                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 建议即标注：每条建议在其 quads 上渲染 squiggly/highlight 注释（错误色按 `errorTypeLabelKey` 粗分类映射到 `MARKUP_COLORS`，`annotations.ts:7`） | 新 `apps/pdf/src/renderer/proofread/annot-layer.tsx`；**未接受前用轻量浮层渲染（不动文档），接受后才写进注释管线**                                                                                                                                                       |
| 落地写注释                                                                                                                                     | 接受 → 走既有 `MarkupInput` 保存管线（`apps/pdf/src/shared/ipc.ts:279`：`markups` 数组 + `annotationAuthor`，pdfium 落盘，`annotDeletes` 支持撤销/拒绝的反向删除）                                                                                                       |
| 建议清单                                                                                                                                       | 复用 Word 的交互形态：`apps/docs/src/renderer/ai/AiPanel.tsx:320-326` 的清单行/accept/reject 语义照搬成 PDF 侧面板（`apps/pdf/src/renderer/proofread/ReviewPanel.tsx`）；点行 → 翻到该页并闪烁对应标注（`showProofreadSuggestion` 的 PDF 等价物，quad 已带，无需重定位） |
| 反馈闭环                                                                                                                                       | 接受/拒绝 → `proofreadFeedback`（`ai:proofread-feedback`，`docs-main.ts:8484`）原样上报原始 error + 段落文本；匹配逻辑照 `matchFeedbackEdit`（`proofread.ts:732`）                                                                                                       |
| 收尾                                                                                                                                           | 扫描页（`hasTextLayer:false`）跳过并 toast 汇总；长文档进度/中止/续跑（镜像 flow X02，`onProgress`+AbortController 已设计进 pass.ts）；可选：接受后原地改字（`apps/pdf/src/main/text-edit.ts` 的 pdfium 文本编辑），改短不影响版面，改长会溢出——默认不做，留开关         |

**阶段 0-2 合计 ≈ 2 周**（单人），产出即主人定调的形态：打开 PDF → 审校 → 错误以标注呈现在页面上 + 右侧清单可逐条接受/拒绝，解析中间产物全程不可见。

### 阶段 3（二期，另排）：MinerU 后端

`packages/pdf-parse/src/mineru.ts` 实装 + 设置卡片连通 + 版面质量回归测试。预估 1 周 + 联调（dual3090 服务可用性、token 签发同 LangFixer 双实例教训——见 `skills/onedesk/SKILL.md` 测试/生产令牌不互通的记录）。

## 3. 组合矩阵（收窄后的呈现路线 × 双后端）

|                                                | 本地后端                                                                                                                                                                | MinerU 后端                                                                                    |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **标注式落地（本设计）**                       | 段落边界靠 `groupPageBlocks` 启发式；多栏/竖排/旋转页 quad 易错但可检（旋转行已被 `IndexedItem.rot` 排除出聚类）；扫描页需 OCR（pdf app 已有 `ocr.ts`/`ocr-layer.tsx`） | 阅读顺序/表格/标题识别显著更准 → 段落更干净、表格成整体块、bbox 定位更稳；标注落地质量上限更高 |
| **转换开副本（调查里的路线 a，已被收窄出局）** | 全链路现成（`shell/index.ts:7084`）                                                                                                                                     | 可改善重建质量，但呈现形态不再是主人要的，降级为备选                                           |

结论：标注式落地对解析质量最敏感的点是**段落边界**和**quad 定位**——恰是 MinerU 的强项，所以接口位值得现在就定型；本地后端 (a) 的 char↔quad 胶水质量决定一期体验，阶段 1 应优先用它做真实文档回归。

## 4. 风险点

1. **pdfjs 文本层与注释写入的坐标系一致性**：quad 来自 `getTextContent` 的 transform，写入走 pdfium 的 `MarkupInput`（y-up）——`selectionQuadsByPage`（`annotations.ts:242`）已趟过同一条路，照抄其换算即可，但需真实 PDF 回归。
2. **字符区间求交的碎 quad**：一段跨多个 `IndexedItem` 时逐 item 求交可能产生碎片 quad，需在胶水层按行合并（`quadSetsMatch`，`annotations.ts:106` 有近似匹配先例）。
3. **无 tracked-changes 等价物**：PDF 侧"接受"= 写注释 + （可选）原地改字，改长文本会破版——默认只落注释，改字留开关，避免体验反噬。
4. **大文档**：逐段 detect 的请求数 = 段落数，180s 超时与续跑语义要在 pass.ts 一期就带（Word 侧 flow X02 的设计直接照搬）。
5. **`apps/pdf/src/main` 编译进 shell**：preload/主进程改动需重建 shell 才生效（CLAUDE.md 陷阱 1、2）。
