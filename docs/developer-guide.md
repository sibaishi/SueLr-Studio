# SueLr Studio Developer Guide

> Current architecture baseline: 2026-12-20.

## Overview

SueLr Studio is a local-first multimodal workspace made of:

- a Vite + React + TypeScript frontend under `src/`
- an Express backend under `backend/`
- local storage, workflow execution, provider access, and runtime observability owned by the backend

The current architecture goal is clear ownership:

- `src/app/` owns shell bootstrapping and top-level navigation
- `src/domains/` owns domain product surfaces (`workflow`, `image-studio`, and `agent`)
- `src/features/` owns cross-domain product surfaces, currently centered on settings
- `src/providers/` owns React context providers
- `src/shared/` owns reusable UI, hooks, API clients, provider adapters, runtime helpers, and workflow infrastructure
- `backend/src/modules/` owns HTTP feature modules (all API boundaries validated via Zod; concurrent JSON writes serialized via `withFileLock` / `updateJsonFileLocked`)
- `backend/src/engine/` owns workflow runtime and node execution
- `backend/src/platform/` owns infrastructure such as AI adapters (`platform/ai/image/`, `platform/ai/video/`, `platform/ai/runtime-config.ts`, `platform/ai/project-models.ts`), storage, logging, and system helpers. `platform/` must not import from `engine/`, and `backend/src/` enforces strict typing with zero `DynamicValue = any` or `noExplicitAny` suppressions (guarded by `backend/tests/architecture-layering.test.ts`).

Frontend large surfaces are decomposed into focused submodules while keeping thin orchestration entrypoints:

- `src/domains/image-studio/NodeCanvasEditorModal.tsx` composes `src/domains/image-studio/node-canvas/` (dedicated image & color grading studio domain)
- `src/domains/workflow/lib/nodeModality.ts` owns canonical `IO`/`AI` 4-modality typing (`text`/`image`/`video`/`audio`), visual palette resolution, legacy mixed-IO detection, and `selectedOutputIndices` subset helpers (paired with backend `collectInputs` filtering in `backend/src/engine/executor-helpers.ts`)
- `src/domains/workflow/components/AiStylePanel.tsx` composes `src/domains/workflow/components/ai-style-panel/` (`AiModePicker`, `TextAiConsole`, `ImageAiConsole`, `VideoAiConsole`, `AudioAiConsole`, `ImageTaskPopover`, `PromptToolsPopover`, `OrchestrationControls`)
- `src/domains/workflow/components/IoStylePanel.tsx` composes `src/domains/workflow/components/io-style-panel/IoMediaConsole.tsx` and delegates PDF/document parsing and attachment sorting to `src/domains/workflow/lib/ioDocumentParsing.ts`
- `src/domains/agent/AgentPanel.tsx` composes `src/domains/agent/agentPanelModel.ts` and `src/domains/agent/AgentMessageCards.tsx`
- `src/domains/workflow/components/AssetLibraryModal.tsx` composes `src/domains/workflow/components/asset-library/`
- `src/features/settings/components/SettingsPanel.tsx` composes `src/features/settings/components/settings-panel/`
- `src/domains/workflow/index.css` imports cascade-ordered stylesheets under `src/domains/workflow/styles/`
- `tests/e2e/` splits Playwright E2E coverage into domain specs (`studio-smoke.spec.ts`, `studio-flagship.spec.ts`, `studio-canvas.spec.ts`, `studio-canvas-editor.spec.ts`, `studio-assets.spec.ts`, `studio-agent.spec.ts`, `studio-gallery.spec.ts`) sharing `tests/e2e/helpers/studio-helpers.ts`

This document is the first place a maintainer should look before searching the whole repo.

Repository note:

- the active trunk in this repository is currently `main`
- release-planning docs may still describe a future or cross-repo `main` model, but maintenance work in this repo should follow the actual local branch layout

## 生图长连接与断线处理

`backend/src/platform/ai/image/shared.ts`（`engine/helpers/imageGenShared.ts` 保留薄重导出）通过 `platform/http/image-request-timing.ts` 调用 `imageTransport.fetch`。图片请求单独缓存 Undici Agent，保留原有代理选择及 CONNECT 隧道。HTTPS 通过 ALPN 优先协商 HTTP/2，PING 周期为 20 秒。HTTP/1.1 使用 TCP keepalive。心跳无法延长网关对单个请求的硬性时限。

`requestImageApi` 为 Gemini、图片生成与编辑、对话生图和 Seedream 独立入口管理一次请求的完整生命周期。`platform/http/image-timeout.ts` 将外部取消与本地超时合并到同一个信号。上传、建连重试和等待响应头共用 `imageTimeoutMs`，默认值为 1200000。收到响应头后清除等待计时器，读取成功或错误响应时仅由非空数据块刷新空闲计时器。空闲上限取配置与 300000 毫秒中的较小值。整次请求的上限取配置与 1200000 毫秒中的较大值，心跳和数据均不会延长该上限。结果 URL 的下载独立使用 60 秒等待和空闲上限，保留原有大小限制。手动取消时跳过残片恢复和 URL 回退。

请求诊断按 Undici 请求对象关联实际协议和发送完成时间，不记录请求头、地址或密钥。Node FormData 在发送前转为配套的 Undici FormData，保留同名文件顺序。只有建连超时可执行连接重试。参数降级需要明确的参数错误，单独的 502 或等待响应时断线不应重发。中断响应及不完整 JSON 中的内联图片须通过文件尾和解码校验，方可交给工作流或 Seedream 图片入口。

## 工作流提示词素材引用

`PromptReferenceEditor.tsx` 在系统提示词、图像和视频提示词、语音合成文本中复用同一个候选菜单和编辑逻辑。`filterAiInputSlots` 决定可用素材和排序。节点的 `prompt`、`systemPrompt` 保存纯文本，`promptRefs`、`systemPromptRefs` 保存每个引用的 UTF-16 偏移、长度和输入槽 ID，兼容旧 `promptImageRefs`。IO 文本使用连接 ID 加 `/text`，文件使用连接 ID 加 `/f文件ID`，无 ID 的旧文件使用内容指纹，上游 AI 输出使用连接 ID。复制子图时同步重映射绑定和输入排序。DOM、预览和候选菜单仅存于组件内。

`src/shared/workflow/prompt-images.ts` 负责标记解析和活动字段选择。前端执行前检查可用输入。请求内的 IO 数据携带 `_rawImageIds`、`_rawVideoIds`、`_rawAudioIds`。`collectInputs` 生成按连接对齐的 `_inputImageIds`、`_inputVideoIds`、`_inputAudioIds` 和来源名称 `_inputLabels`。执行器按类型独立排序，按来源 ID 展开文本或生成媒体编号。已绑定来源缺失时必须报错。只对提示词原文解析一次，保留上游正文中的字面标记。系统提示词消费过的文本不再自动追加，隐藏的生成草稿不参与对话执行。展开结果只用于本次请求。

## 图生图参考图优化

通用生图与工作流的 `generateImages` 在素材解析后、供应商请求封装前调用 `platform/ai/image/reference-optimization.ts`，仅处理发送用的内联参考图，按输入顺序逐张处理并复用结果。模型路由后的 `providerConfig.optimizeImageReferences` 默认启用，可按连接关闭。蒙版编辑保留原始像素对齐，外部 URL 保留原有分发方式。生成来源仍记录原始素材，节点进度只记录优化前后的尺寸、格式和体积。独立 Seedream HTTP 入口沿用其上传契约。

工作流节点通过执行事件发布内联媒体时，先把原始字节写入本次运行的临时存储，界面通过 `/api/runtime/workflows/` 加载。执行图继续使用节点返回的原值，输出 IO 按原有规则归档到 `/api/outputs/`。草稿只保存可长期访问的媒体地址。本地 IO 输入保留文件地址，供后端适配器按需读取。

`output-generation.ts` 在写入生成记录和读取旧的内联记录时把参考转换为本地文件引用，按 MIME 类型与文件字节复用现有上传素材。缺失的原始文件用内容哈希命名并原子写入。旧记录转换成功后原子替换记录，保留引用顺序、蒙版用途及生成参数。

## Seedream 5.5 图片入口

`POST /api/images/seedream-5.5` 由 `backend/src/modules/images/seedream.ts` 实现。JSON 用于文生图，multipart 文件用于图生图。入口按请求范围读取已启用连接，使用连接的文生图与图生图路径，或模型明确定义的自定义路径。尺寸按精确比例换算，参考图临时落盘并在请求结束时清理。上游统一请求 `b64_json`，结果通过现有生成文件存储归档。

工作流的 `generateImages` 对模型 ID 为 `seedream-5.5` 的图片接口复用 `backend/src/platform/ai/image/seedream.ts`，跳过 Ark、对话和 Gemini 路径。每次请求发送 `model`、`prompt`、`n=1`、`size=1.5K|2K|4K`、`ratio` 和 `response_format=b64_json`，图生图按原顺序追加 `image[]`。工作流的自动档位映射为 1.5K。下载或解码后读取原图元数据，比例相对偏差超过 1% 或长边低于档位参考值（1440、1920、3840 像素）时记录警告。这些阈值仅用于诊断，不触发重试或缩放。

## Canvas Visual Foundations

### 2026-12-02：几何尺度与连续曲率

`src/ui/geometry.css` 是界面几何尺度的唯一基础来源，在主题与组件样式之前加载。`--ui-space-1` 至 `--ui-space-24` 每档增加 4px；主要层级优先使用 12、24、36、48px，4、8px 用于局部微调，16、20、28、32 等用于明确的密度调整。正向 padding、margin、gap 使用尺度变量；超过 96px 的布局留白仍取 4 的倍数。负向叠放、calc 中的定位补偿、字体、边框、图标笔画、阴影、滑块与绘图坐标独立于布局尺度。

圆角变量按用途分为 detail 4、small 8、control 12、surface 24、large 36、hero 48px，圆形与胶囊单独使用 round 轮廓。主题、Tailwind 的旧半径名及节点、面板别名指向这套基础变量；圆角不直接引用间距变量。嵌套容器优先采用外圆角 24、内缩 12、内圆角 12 的组合，结合实际内容密度调整。

支持 `corner-shape: squircle` 时统一启用连续曲率，否则保留普通圆角。每个声明圆角的表面同时声明自身轮廓；`inherit` 圆角的媒体和装饰层继承父轮廓。Glisse 使用 `--lg-corner-shape` 跟随同一尺度，圆形/胶囊表面局部覆写为 round，确保裁切与高光一致。不要全局裁切外层容器，节点端口、外置工具栏、焦点框仍需正常溢出。工作流 smoothstep 连线、SVG 图标和画布绘制图形的转角参数保持独立。


2026-12-19 更新（Phase 1–5 架构升级）。共享底板已全面收敛为原生哑光设计系统（Native Matte Design System），移除了 `glisse` 运行时依赖；`src/ui/GlassSurface.tsx` 与 `GlassSurface.css` 直接通过原生语义底色、阴影与连续曲率轮廓渲染浮动表面与内层面板。全站叠放层级统一收敛至 `src/ui/theme.css` 中的语义 `--z-*` 变量（`--z-canvas`、`--z-chrome`、`--z-floating`、`--z-popover`、`--z-modal`、`--z-modal-top`、`--z-confirm`、`--z-toast`、`--z-splash`），取代各组件分散的魔术数字 `z-index`。

2026-12-04 更新。`src/ui/GlassSurface.tsx` 与 `GlassSurface.css` 提供共享实色表面。深浅主题分别定义不透明的底板色和内层色。应用使用原生 DOM 渲染底板与执行按钮。共享样式统一关闭背景滤镜，画布保留常规网格和光晕渲染。装饰层继承宿主的圆角和轮廓，并使用 `pointer-events: none`。节点状态边框、内容底板和按钮布局由各自的领域组件控制。

Updated 2026-11-22: `src/ui/foundations.css` owns the reusable floating-surface and icon-button styles (`ui-floating-surface`, `ui-icon-button`) and their dark/light semantic tokens. It is imported by the workflow stylesheet. New consumers should reuse these foundations instead of declaring per-component blur, border, shadow, hover, active, or disabled colors. The surface uses an inset hairline so borders do not alter layout dimensions. Both themes define their own surface and control colors; the shared default is dark.

`src/domains/workflow/index.css` owns canvas placement and its `--canvas-*` tokens, including bottom-bar clearance, minimap masking, and theme-aware grid glow. Workflow React components compose these foundations without changing graph state or command ownership. Layout uses a 4px step and prefers 12px rhythm; borders, typography and optical drawing values can be finer. This is the first migrated surface, not a completed app-wide design system; other domain styles are not yet migrated.

The reusable React entry is `src/ui/CanvasPrimitives.tsx`: `FloatingSurface`, `IconButton`, `ActionButton`, and `ToolGroup`. They own native button semantics, accessible names, standard/compact sizing and active/pressed/disabled states; styles remain centralized in `foundations.css`. Use `pressed` for toggle state and `active` for attention indicators such as unsaved content. Tool groups use group semantics and normal Tab navigation.

Workflow-specific `CanvasRunControls`, `CanvasDocumentTab`, and `CanvasNavigation` live under `src/domains/workflow/components/` and are used by the editor and component catalogue. Document selection and close controls are sibling native buttons; `aria-current` identifies the selected document. Navigation must stay inside React Flow and consumes its viewport directly.

In Vite development, `/?view=canvas-components` opens one interactive virtual canvas. Nodes, a containing group, edges, document tabs, tools, minimap, run controls and the selected-node editor share this canvas. Switch themes without remounting the fixture; use the optional inspector for content/state variants. React Flow owns fixture nodes, edges and viewport through local hooks. No App, workflow store, API requests or project persistence are initialized. The route is excluded from production builds. Layout stays in the workflow stylesheet, with no component-specific style files. `WorkflowGalleryNode` adapts production card/group presentations; `WorkflowGalleryPanel` composes the production input, attachment, model and parameter components with local demo callbacks. The real image/text preview modal is reused with an optional portal theme; the canvas editor mounts when editing is requested. Upload sources use bundled sample data rather than reading local files or assets. Other app domains still require migration.

### Shared node presentation

Updated 2026-11-22: `WorkflowNodePrimitives.tsx` owns the presentation-only `WorkflowNodeSurface`, `WorkflowNodeHeader`, `WorkflowNodeHandle` and `WorkflowNodeStatus` components. Both `FlowNode` and `V2WorkflowNodeShell` consume them. `node-foundations.css` is the single owner of the shared node palette, shell states, port rows/handles and status badges; duplicated palette and shell-state declarations were removed from `node.css` and `node-v2.css`. Those renderer styles retain content and group-specific layout.

The active canvas registers only AI, IO and group nodes (`flowCanvasConfig.ts`). Generic labelled-port branches in `FlowNode` are not a current catalogue variant. AI/IO retain their current layered card shadows, floating toolbar and external status appendix; they must not inherit the generic header or group treatment. Execution state, selection, disabled and locked flags remain independent; errors take precedence over running/warning/success colours, and locking never hides an execution result. Running animation stops for disabled nodes and reduced-motion preferences. Existing handle IDs, node definitions, execution commands, resizing and group layout contracts are preserved. The legacy labelled port inset is now 20px; handle circles/borders and edge-centred offsets remain optical exceptions.

Correction 2026-11-22: the former synthetic standard/card/group preview was incorrect and has been removed. `WorkflowCardPresentation` and `WorkflowCardToolbar` now own the actual AI/IO shell structure used by both the connected renderer and catalogue. `WorkflowGroupPresentation.tsx` owns the group surface, header and frame consumed by `FlowNode` and the catalogue. Group title editing, locking and expand/collapse controls are included. Group previews intentionally do not show AI/IO execution appendices, matching the production renderer. The gallery uses isolated callbacks and local fixture state; card previews now compose the shared content frame and empty state; model and file actions remain isolated fixtures. Do not create lookalike node structures for the catalogue or present an unregistered generic node as a current component.

AI/IO rename triggers remain keyboard-focusable. Keyboard focus reveals the appendix, and Enter/Escape return focus to the title after editing; Tab/blur retain normal focus movement. Existing graph IDs, model configuration, execution and persistence remain owned by the connected renderer.

### Shared text entry and node content

Updated 2026-11-22: consolidation proceeds by component responsibility across AI and IO. `src/ui/TextComposer.tsx` owns the existing textarea-plus-toolbar structure; both `AiStylePanel` (all five modes) and `IoStylePanel` consume it. Native textarea props, Chinese IME behaviour, prompt update callbacks and IO buffered persistence stay with callers. `.text-composer` styles now live once in `src/ui/foundations.css`, including shared padding (12px), radius (16px), neutral focus, read-only, disabled and invalid states. The previous declarations in `src/index.css` were removed; that entry imports the shared foundations for other composers.

`WorkflowContentPrimitives.tsx` provides `NodeContentSurface`, `NodeContentFrame`, `NodeEmptyState`, `NodeTextPreview`, `NodeImagePreview` and `NodeMediaPreview`. Both current AI and IO content renderers consume these components. Frame variants describe content layouts (preview, empty, text, list); text and image variants describe response/snippet and full/thumbnail usage, never node types. Their appearance is centralized in `node-foundations.css`; the former `node-gallery-*-v2` rules and inline snippet hover mutations were removed. Image and text preview activation supports keyboard Enter/Space as well as the existing double-click entry. Preview modals, uploads, ordering, model output resolution and upstream connection handling remain in connected business components.

The AI/IO shell fixtures also compose the production content frame and empty state. The catalogue includes an isolated shared-content section for text entry states and empty/text/image/audio/video presentation. Native media controls have no source in this fixture and do not fetch remote assets. Model lookup and file actions retain their business components; shared menu controls are described below. This is not completion of the entire form or media library.

### Shared menus and parameter controls

Updated 2026-11-22: `src/ui/MenuPrimitives.tsx` provides `MenuTrigger`, `MenuGroup`, `MenuItem`, `ChoiceGroup`, `ControlField` and `SearchInput`. `src/ui/foundations.css` is the single visual owner for menu/control sizes, hover, expanded/pressed, disabled and focus states in both themes. These are native buttons and labelled fields with normal Tab navigation, not ARIA menu/listbox widgets. Choice buttons retain independent pressed semantics.

`ModelTreeSelector.tsx` owns workflow-specific channel/category/model filtering and composes the common menu primitives. AI modes share that selector and the same parameter choice/field controls; `FileSourceButton` uses the same groups/items while retaining local picker and asset-library callbacks. `WorkflowStylePanelShell` owns panel resizing and popover dismissal (outside click and Escape with trigger focus restoration). Static panel geometry, cascade layout and file-source positioning styles live in `src/domains/workflow/index.css`; only measured height and anchor coordinates remain inline. Parameter triggers are 28px high, menu options and inputs have a 32px minimum, and group spacing/radii use 4px steps.

The former `ai-parameters.css` and `file-source.css` have been removed. The agent panel no longer imports workflow parameter styles; its existing menus reference the shared foundation classes/tokens. `WorkflowGalleryPanel` mounts the production workflow model selector and popover in the selected-node editor using local fixture models. It covers search, cascade navigation, selected/no-result/no-enabled-model states, parameter choices/quantity, toggles and file-source options without opening files or writing settings. Model IDs, capability routing, numeric constraints and runtime handlers remain with existing business callers.

`WorkflowStylePanelShell` 的 `attachments` 插槽把附件栏放在面板顶部操作行左侧，浮动／停靠按钮在同一行右侧保留独立空间并复用 `IconButton`。拖动区域在操作行上方，浮窗的边角缩放区域仍由外壳管理。

节点参数面板每次脱离时根据可见画布区域和停靠面板尺寸计算居中放大后的矩形，再通过 `useFloatingWindow.place` 应用视口约束。仍处于浮动模式时取消选中节点只隐藏面板，其浮动几何由页面保留。

## 工作室共用样式与组件

页面由 `src/index.css` 一次性加载 `src/ui/theme.css` 和 `src/ui/foundations.css`。前者维护深浅主题色、常用语义变量与玻璃层色值，后者维护共享组件的尺寸、状态和可视焦点。设置、库与工作流媒体弹窗共用 Tab 焦点循环，媒体编辑器继续控制画布的快捷键隔离。需要在 React 属性中引用颜色时，`src/ui/theme.ts` 返回 CSS 变量。React 主题上下文只提供已解析的深浅模式，供画布网格等 Canvas 绘制代码在切换时重读当前容器样式。画布网格和光效继续由工作流样式表维护。

- `PanelPrimitives.tsx` 的分区卡、空态、徽标与小标题为设置和库界面提供共享展示。库界面从 `src/ui` 获取视觉组件。
- `FormPrimitives.tsx` 提供通用按钮、文本输入、密码显示、选择、分段、开关、复选、颜色和滑杆控件。设置、引导、弧光和资产库复用表单状态，画板复用颜色、滑杆和复选。设置与引导共用连接检测反馈。
- `SearchInput` 共用于画布模型选择、设置模型库、资产库、工作流库和弧光 Skills。搜索、筛选和分页状态由调用方维护。
- 模型库的渠道、类型和模型行使用 `MenuItem`，批量操作与资产库使用相同的按钮、复选和反馈元件。工作流卡片的重命名、复制和删除复用图标按钮，封面上的按钮与媒体预览共用浮层样式。
- `ModalSurface` 的工作区规格负责共享外框。设置、库和媒体编辑器可在自己的样式表中调整布局，工作流媒体编辑器继续保留专用键盘隔离。`DialogPrimitives.tsx` 提供标题、关闭按钮和底部操作区，资产库、工作流库、导入导出、错误提示与确认弹窗共用。
- `MediaPlayer.tsx` 统一节点、资产、结果、参考图旁的音视频和弧光播放器。使用原生控制条。
- `TextWorkspace.tsx`、`MarkdownDocument.tsx` 与 `textWorkspaceUtils.ts`（搭配 `text-workspace.css`）构成共享的 L3 全屏文本查看/编辑工作区，支持 GFM Markdown 渲染、目录大纲、文本内查找、多语言语法高亮及 HTML/SVG 沙箱预览、JSON 树形预览、CSV/TSV 表格预览和分屏实时编辑；`ImagePreviewModal` 文本模式与 `LongTextEditorModal` 共用该组件并继续保持各自的 `ModalSurface` 键盘隔离和分片/IME 语义。
- `FeedbackPrimitives.tsx` 提供状态反馈和错误卡，已接入应用启动失败、渲染异常与 Toast。各类反馈按语义色适配主题。设置诊断日志、工作流日志和运行历史共用状态徽标。
- 开发模式的 `/?view=studio-components` 用正式组件展示表单、滑杆、可编辑和只读文本、菜单、反馈和工作区弹窗，具备本地交互和深浅主题。画布组件库的资产库、工作流库和导入导出入口可打开正式弹窗。资产库通过数据源接口加载示例资产，收藏、分类、导入和回填作用于演示数据。工作流库使用示例记录，导入创建本地示例草稿，导出记录所选选项。

## Encoding Baseline

Repository text files should remain `UTF-8` without BOM.

When changing text transport or persistence paths:

- keep frontend and backend text flows explicitly UTF-8
- preserve Chinese text correctly in user-visible UI, logs, workflow output, and saved files
- avoid ad hoc encoding conversions unless they are isolated compatibility shims with a clear reason
- run `npm run check:encoding` before shipping encoding-related changes

If a new regression test covers text handling, prefer asserting against the actual Chinese string that should survive the round trip.

High-signal UI surfaces that deserve extra care during refactors:

- `src/ui/`
- `src/features/settings/components/`

These files are user-facing and Chinese-first. If text becomes mojibake during a move or mass edit, fix the source string directly and rerun `npm run check:encoding`.

## Repository Layout

Top-level layout:

- `src/`: frontend source
- `backend/`: backend source, tests, and runtime entry
- `docs/`: public release and execution documentation only
- `scripts/`: repo scripts, including release-doc checks
- `tests/`: frontend-focused tests

Root ownership rules:

- keep stable source roots, launcher entrypoints, and repo-wide config files at the repository root
- keep maintenance helpers in `scripts/` instead of creating new ad hoc root files
- treat `dist/`, `release/`, `.run-logs/`, `playwright-report/`, `test-results/`, and repository-local `storage/` as generated or runtime-only surfaces, not source structure
- keep `.private-docs/` as the home for private plans, local acceptance notes, and temporary implementation records; do not track those files unless a private artifact is explicitly promoted into public docs
- keep `development/` drained; if durable content appears there during a refactor, move it into `scripts/`, `docs/`, or `.private-docs/` in the same change

Important entry points:

- frontend bootstrap: `src/main.tsx`
- frontend shell: `src/app/App.tsx`
- backend entry: `backend/server.ts`
- backend app factory: `backend/src/app/create-app.ts`
- one-click local launcher: `scripts/start-dev.mjs`
- public docs gate: `scripts/check-release-docs.mjs`

Backend TypeScript cleanup note:

- backend runtime is TypeScript-first: `backend/server.ts`, `backend/src/**/*.ts`, and `backend/tests/**/*.test.ts` run through Node 22 `--experimental-strip-types`
- do not recreate `backend/server.js`, `backend/src/**/*.js` facades, or `backend/tests/**/*.js`
- backend runtime code should import backend modules through `.ts` paths; frontend shared workflow `.js` modules remain out of scope

Current cleanup and ownership notes:

- root `src/lib/` has been removed after the shared helper migration; do not recreate it
- new application code must not import from `@/lib/*`
- canonical homes are:
  - app shell constants in `src/app/`
  - shared UI components in `src/shared/ui/`
  - node glyphs in `src/domains/workflow/components/nodes/WorkflowNodeIcon.tsx`, keyed by the workflow node catalog
  - the theme-aware app icon sources in `build/icon.svg` (dark) and `build/icon-light.svg` (light). Keep both runtime PNGs and the default dark ICO and ICNS exports in sync. The renderer updates the favicon and sends its resolved theme through preload to `electron/app-icon.cjs`
  - provider contracts and routing in `src/shared/providers/`
  - browser/runtime helpers in `src/shared/runtime/`
  - shared frontend contracts in `src/shared/types/`
  - domain-owned constants and helpers in `src/domains/*`
- `src/components/`, `src/hooks/`, and `src/utils/` are no longer growth targets
- 可复用界面控件集中在 `src/ui/`。启动画面由 `src/app/bootstrap/` 维护，诊断日志由设置模块维护。

## Frontend Structure

### App shell

- `src/app/App.tsx`
  - top-level application composition
  - mounts the workflow-first surface, modal settings, and shared providers
- `src/app/bootstrap/useAppBootstrap.ts`
  - startup loading, capability bootstrap, and shell-ready state
- `src/app/bootstrap/ErrorBoundary.tsx`
  - top-level render error isolation

### Settings

- `src/features/settings/components/SettingsPanel.tsx`
  - modal settings shell and section assembly
- `src/features/settings/components/ConnectionSettingsSection.tsx`
  - upstream base URL, API key, auth mode, connection test, and model discovery
- `src/features/settings/components/ModelsSection.tsx`
  - per-configuration discovered-model import, manual model creation, capability tagging, and enablement for chat/image/video/Midjourney
- `src/features/settings/components/DefaultsSection.tsx`
  - theme mode, external data path, restart backend action, and runtime-aware gating for host-only controls
- `src/features/settings/components/DiagnosticsSection.tsx`
  - diagnostics, logs, search, runtime mode display, and capability inspection
- `src/features/settings/useSettingsPanelController.ts`
  - section orchestration and action wiring
- `src/features/settings/useStudioSettingsState.ts`
  - settings state loading, editing, persistence, and dirty tracking
- `src/features/settings/runtimePresentation.ts`
  - shared runtime-mode labels and user-facing hints for capability-gated settings actions

### Workflow

- `src/domains/workflow/App.tsx`
  - workflow workspace shell
- `src/domains/workflow/components/Toolbar.tsx`
  - canvas overlays for workflow identity and document actions
- `src/domains/workflow/components/FloatingToolbar.tsx`
  - workflow-edge actions for node access, settings, and theme
- `src/domains/workflow/components/WorkflowLibraryModal.tsx`
  - card-based workflow library, covers, save/open/duplicate/import/export/delete flows
- `src/domains/workflow/components/AiStylePanel.tsx`
  - capability-aware controls for the AI node, whose persisted type is `ai` (legacy `aiV3` is normalized on read and import); delegates upstream value and media-type resolution to the shared style-panel input resolver
- `src/domains/workflow/components/IoStylePanel.tsx`
  - text/file/media editing for the unified `io` node; delegates upstream value and media-type resolution to the shared style-panel input resolver
- `src/domains/workflow/components/stylePanelInputResolver.ts`
  - shared `ai`/`io` upstream input value resolution, persisted-file fallback, nested runtime-output flattening, and media-type inference
- `src/domains/workflow/components/FlowCanvas.tsx`
  - canvas graph rendering, context menus, centered node-picker panel, keyboard shortcuts, grouping, connection, drag/drop, and editor interactions
- `src/domains/workflow/components/flowCanvas*.ts*`
  - extracted canvas helpers for render-model building, clipboard behavior, geometry, connection rules, UI helpers, text handling, and catalog UI
- `src/domains/workflow/components/nodes/FlowNode.tsx`
  - workflow node frame rendering, node chrome, group collapse controls, and node-level actions
- `src/domains/workflow/components/nodes/V2WorkflowNode.tsx`
  - shared `ai`/`io` node shell for rename, disable, lock, duplicate, execute-to-node, runtime status, resizing, and common handles; node-specific wrappers preserve type, label, color, ports, and content semantics
- `src/domains/workflow/components/nodes/NodePorts.tsx`
  - regular node handles. Canvas groups have no handles
- `src/domains/image-studio/NodeCanvasEditorModal.tsx`
  - 图片与草图共用的独立图像工作室。编辑会话管理画布尺寸、位图图层、矩形、椭圆和自由手绘套索选区，以及吸管（`I`）、文字（`T`）、画笔不透明度、专业调色（色轮/曲线/LUT）与蒙版 PNG（`inpainting-mask.png`）导出。图层工程通过 `src/domains/image-studio/node-canvas/canvasProjectStorage.ts` 非破坏性地持久化到浏览器 IndexedDB，再次打开可恢复独立图层与混合模式。绘画辅助在 `src/domains/image-studio/nodeCanvasShapes.ts` 中处理指针平滑、形状路径与手绘识别，应用后写入图层像素。选区布尔运算与羽化在 `src/domains/image-studio/nodeCanvasSelection.ts` 中生成透明度蒙版。自由变换的预览保存在会话状态，应用时只提交一条历史；几何与位图绘制在 `src/domains/image-studio/nodeCanvasTransform.ts`。撤销历史复用未修改的图层位图。预览与 PNG 输出使用同一合成画布，保存回调接收 PNG 文件。
  - 画板、图片预览和长文本使用与工作室设置、资产库相同的 `ModalSurface` 和遮罩样式。弹窗与浮层菜单分别使用 `modal-surface` 和 `menu-surface`，共用主题边框与阴影。弹窗与菜单使用实色底板，设置、资产库和工作流库的 `modal-inset-panel` 使用不同的实色色阶，`menu-group` 在同一底板上区分菜单选项和控件。画板、预览、长文本和确认弹窗共用 `workflowModalIsolation.ts` 管理键盘焦点，并用 inert 暂停工作区和下层弹窗的交互。工作流快捷键和粘贴入口在这些弹窗打开时暂停。
  - 带来源节点 ID 的大图预览通过 `ImagePreviewTools` 使用当前图片与预览图库。调色和修图通过画板打开事件传递图片、初始工具和可选保存回调。单图增强与画布多选的双图 AI 操作共用 `ImageEnhancementSettings`，确认后才调用派生与执行逻辑。单图增强需要从多张或生成图中取一张时，先把当前图片固定为独立的参考 IO 节点。
  - Mac 原生版对应模块位于 `native/macos/Sources/SueLrStudio/NodeWorkspaces.swift`（`NodeImageWorkspaceSheet`、`TextWorkspaceSheet`）与 `StudioCore/StudioAPIClient.swift`（对接 `/api/images/split-grid`、`/api/images/stitch`、`/api/images/extract-control`、`/api/capabilities/optimize-prompt` 与 `/api/capabilities/fetch-url`），由画布节点双击、`SelectedNodeActionBar` 与底部样式面板统一调度。
- `src/domains/workflow/components/CommandPaletteModal.tsx`、`ShortcutHelpModal.tsx`、`ArcInlineBar.tsx`、`GhostPlanOverlay.tsx` 与 `asset-library/AssetDockDrawer.tsx`
  - 分别负责 `Cmd/Ctrl + K` 全局命令面板、`?` 快捷键速查、`Cmd/Ctrl + J` 弧光画布快捷指令栏、画布变更方案 Ghost Diff 预览浮层，以及可停靠拖放至画布的资产抽屉。
- `src/domains/workflow/components/ResultsPanel.tsx`
  - outputs, logs, and run diagnostics
- `src/domains/workflow/lib/groupLayout.ts`
  - group sizing, collapsed group size, child constraints, and root-node placement around groups
- `src/domains/workflow/lib/groupPorts.ts`
  - legacy group-port normalization and migration to direct node edges
- `src/domains/workflow/lib/graphHierarchy.ts`
  - canonical parent lookup, absolute canvas coordinates, descendant collection, and action-selection expansion shared by clipboard, editor, grouping, and execution projection
- `src/domains/workflow/lib/executionGraph.ts`
  - projection from editable grouped canvas graph to executable flat graph
- `src/domains/workflow/lib/browserImage.ts`
  - workflow-domain browser image loading and dimension-reading primitive shared by preview, canvas editing, and size labels
- `src/domains/workflow/lib/store.ts`
  - main workflow state store
- `src/domains/workflow/lib/store/document.ts`
  - workflow document persistence state
- `src/domains/workflow/lib/store/editor.ts`
  - composed canvas editing operations
- `src/domains/workflow/lib/store/editorGraph.ts`
  - node and edge editing, connection changes, and graph mutation helpers
- `src/domains/workflow/lib/store/editorGraphEdgeBuilders.ts`
  - bypass-edge and insertion-edge construction helpers
- `src/domains/workflow/lib/store/editorGraphGroupEdges.ts`
  - group-edge and group-port cleanup helpers
- `src/domains/workflow/lib/store/editorGraphNodeRemoval.ts`
  - shared node-removal graph rebuild helper
- `src/domains/workflow/lib/store/editorGraphRuntimeState.ts`
  - runtime-state cleanup for removed nodes
- `src/domains/workflow/lib/store/editorGroups.ts`
  - group creation, drag-to-adopt (`adoptNodesIntoGroup`), fit-to-content (`fitGroupToContent`), color presets (`setGroupColor`), ungrouping, release, and group membership operations
- `src/domains/workflow/lib/store/editorSession.ts`
  - transient editor session state such as selection-oriented canvas state
- `src/domains/workflow/lib/canvasLayout.ts`
  - pure TypeScript canvas layout & multi-selection alignment engine (`flow` / `compact` / `grid`, ALAP feeder pull-right, multi-pass barycenter crossing reduction, fan-in/fan-out vertical centering, isolated node grid gathering, locked-node collision avoidance, and align/distribute helpers)
- `src/domains/workflow/lib/store/editorShared.ts`
  - shared editor helpers for locking, disabling, group movement, and related graph updates (re-exports layout actions from `canvasLayout.ts`)
- `src/domains/workflow/lib/store/execution.ts`
  - run lifecycle and execution status
- `src/domains/workflow/lib/store/runtimeState.ts`
  - explicit runtime reset contracts for node-status clearing, full document replacement, and new-run initialization
- `src/domains/workflow/hooks/useWorkflowHistory.ts`
  - local undo/redo history orchestration backed by React refs, not Zustand
- `src/domains/workflow/hooks/useWorkflowImport.ts`
  - workflow import file parsing, conflict retry, and report modal state
- `src/domains/workflow/hooks/useWorkflowPageCommands.ts`
  - page-level workflow commands such as save, load, duplicate, delete, execute, cancel, export, and node backfill
- `src/domains/workflow/lib/api.ts`
  - compatibility re-export for workflow API helpers
- `src/domains/workflow/lib/api/workflows.ts`
  - workflow CRUD, duplicate, import, and export API helpers
- `src/domains/workflow/lib/api/execution.ts`
  - workflow execution SSE, cancellation, and run-status API helpers
- `src/domains/workflow/lib/api/files.ts`
  - generated-output operations plus workflow-specific success/error adapters over the shared upload and metadata client
- `src/domains/workflow/lib/api/settings.ts`
  - settings, provider connection, model discovery, and available-model API helpers
- `src/domains/workflow/lib/importExport.ts`
  - workflow import/export serialization helpers
- `src/domains/workflow/lib/hotkeys.ts`
  - workflow workspace shortcut resolution for undo, redo, grouping, and execution

### Shared frontend infrastructure

- `src/shared/ui/AnimatedEdgePath.tsx`
  - common animated SVG edge-path renderer; Bezier and smooth-step edge wrappers retain only path construction and their path-specific options
- `src/shared/workflow/port-visuals.ts`
  - canonical workflow port colors, labels, and default edge style used by node handles and canvas edges
- `src/shared/api/capabilities.ts`
  - capability discovery client
- `src/shared/api/pathPicker.ts`
  - select-directory and save-path helpers
- `src/shared/api/serverState.ts`
  - backend status and restart helpers
- `src/shared/api/files.ts`
  - canonical low-level upload, uploaded-file metadata, and uploaded-file URL parsing client
- `src/shared/providers/`
  - shared provider adapters, configuration contracts, and model-routing helpers
- `src/shared/runtime/`
  - shared browser/runtime helpers such as safe URL validation, storage helpers, and runtime mode contracts
- `src/shared/types/`
  - shared frontend contracts such as API config, models, generation records, and theme types
- `src/ui/`
  - shared theme, form, feedback, media, dialog, and panel primitives
- `src/ui/useFloatingWindow.ts`
  - shared drag and eight-edge resize geometry for floating panels; the Arc panel and the node parameter panel both use it through `useAgentWindow` and `StylePanelWindowContext`
- `src/shared/workflow/node-registry.js`
  - base workflow node-definition source of truth used by the editor, persistence normalization, and backend runtime contracts
- `src/shared/workflow/node-registry-helpers.js`
  - helper composition for registry assembly and compatibility surfaces
- `src/shared/workflow/node-definitions/`
  - compatibility-first node-definition tree grouped by category, with one folder per node and `node.js` owning the actual definition

### Workflow node extension rules

Adding a workflow node is a cross-chain capability change, not only a canvas component change.

The shared ownership model is:

- `src/shared/workflow/node-registry.js` is the base source of truth for node definitions
- `backend/src/engine/nodes/index.ts` registers executable backend implementations


1. Add the isolated definition through `src/shared/workflow/node-definitions/<group>/index.js -> <node>/index.js -> <node>/node.js`.
2. Register the backend executor in `backend/src/engine/nodes/index.ts`.
3. Add a dedicated frontend renderer only when generic node rendering is insufficient.
4. Add scheduler handling in `backend/src/engine/executor.ts` only when the node changes execution semantics, such as iterative downstream replay.
5. Update runtime and runtime tests, then run `npm run check:encoding` and `npm run check`.


## Frontend Build Shape

The main app shell in `src/app/App.tsx` and the workflow shell in `src/domains/workflow/App.tsx` lazy-load non-critical and heavy product surfaces through `React.lazy`:

- modal settings, first-run onboarding, and heavy workflow modals/drawers (such as asset library, workflow library, canvas editor, command palette, and Arc side surfaces) are code-split and loaded on demand to keep initial startup bundles lean
- Workflow stays mounted as the primary surface; Settings is opened as a modal child of the workflow workspace
- workflow CSS stays imported by the app shell because it is a shared canvas styling dependency

The normal Vite build uses explicit vendor chunks in `vite.config.ts`:

- `vendor-react`
- `vendor-react-flow`
- `vendor-markdown`
- `vendor-icons`

`VITE_SINGLEFILE=1` disables manual chunking so the single-file build path remains compatible with `vite-plugin-singlefile`.

## Backend Structure

Cross-runtime contracts remain independently typed at each runtime boundary. Behavioral compatibility is fixed by shared samples in `tests/contracts/cross-runtime.samples.json`, exercised by both frontend Vitest and backend Node tests for runtime capabilities, project models, and execution snapshots.

### Backend entry and HTTP app

- `backend/server.ts`
  - process entry, server startup, and boot wiring
- `backend/src/app/create-app.ts`
  - Express app composition, middleware registration, and route mounting
- `backend/src/app/http/contract-schemas.ts`
  - reusable Zod primitives for safe resource ids and plain-object request boundaries

### Feature modules

- `backend/src/modules/assistant/`
  - assistant conversation routes, service, schema, and persistence
- `backend/src/modules/capabilities/`
  - feature capability reporting used by frontend bootstrap and diagnostics
- `backend/src/modules/execution/execution.routes.ts`
  - workflow execution endpoints with Zod route-boundary validation
- `backend/src/modules/execution/execution.service.ts`
  - run-state tracking, execution orchestration, and stop behavior
- `backend/src/modules/execution/execution.schema.ts`
  - Zod schemas for execution params and request bodies
- `backend/src/modules/images/images.routes.ts`
  - image generation endpoints
- `backend/src/modules/images/images.service.ts`
  - image request handling and response normalization; raw generated image files are written under `files/generated/images/`
- `backend/src/modules/settings/settings.routes.ts`
  - settings routes
- `backend/src/modules/settings/settings.controller.ts`
  - HTTP controller for settings, restart, and path operations
- `backend/src/modules/settings/settings.service.ts`
  - settings business rules and storage-root coordination
- `backend/src/modules/settings/settings.repository.ts`
  - persisted settings reads and writes
- `backend/src/modules/files/files.routes.ts`
  - file management routes
- `backend/src/modules/files/files.service.ts`
  - path resolution, file listing, and storage-facing operations
- `backend/src/modules/workflows/`
  - workflow persistence, import/export, migration chain, and Zod route-boundary schemas
  - `workflow-templates.ts` defines the 10 starter graphs (for e-commerce designers, short-drama directors, and artists) seeded into an empty library; upload-required source IO nodes declare `requireReferenceImage: true` for preflight validation. On startup the repository updates an older untouched starter (matching either `ai` or legacy `aiV3` snapshots in `legacy-workflow-templates.ts`) in place without overwriting edited, deleted, or custom user workflows.

### Workflow engine

- `backend/src/engine/executor.ts`
  - workflow runtime coordinator; supports DAG incremental execution via optional `cachedNodeOutputs` (validated by `execution.schema.ts` and forwarded by `execution.service.ts`), reusing valid cached outputs for unchanged upstream nodes instead of re-invoking them
- `backend/src/engine/executor-helpers.ts`
  - executor-side helper extraction for shared runtime behavior
- `backend/src/engine/contracts/node-registry.ts`
  - backend node contract registry
- `backend/src/engine/nodes/index.ts`
  - backend node module aggregation
- `backend/src/engine/nodes/io.ts`
  - unified general-purpose input/output behavior
- `backend/src/engine/nodes/ai/`
  - capability-routed chat, image, video, and Midjourney execution
  - 音频项目模型使用 `audio` 类型和端点分类，分类默认路由至 `/v1/audio/speech`，自定义路径沿用模型路由。AI 节点的音频模式发送兼容的语音合成请求，校验 MP3 后交给现有 IO 节点持久化。
  - 视频服务以供应商请求 URL 解析相对结果地址，通过远程下载校验重定向和媒体内容，再向工作流返回视频数据。
  - AI 能力节点将图像输出档位保存为 `imageResolution`，旧节点读取 `resolution` 时只接受有效的图像档位。`src/shared/workflow/image-capabilities.ts` 负责按模型收敛档位：默认最高 4K，仅 Nano Banana 3（含 `gemini-nano-banana-3` 别名）额外提供 8K；后端 `ALLOWED_IMAGE_RESOLUTION` 同步接受 `8k`，Gemini 路线通过 `imageConfig.imageSize = "8K"` 传给上游，Seedream 5.5 图片接口使用 `size` 档位，其他路线仍用 `resolution` 字段。视频能力接口仍忽略旧请求中的 `resolution`；视频分辨率使用节点字段 `videoResolution`，仅在所选模型支持时写入上游任务。
- `backend/src/engine/nodes/cleanModelText.ts`
  - model-output cleanup used by the maintained execution chain
- `backend/src/engine/helpers/imageGeneration.ts`
  - image-node request and output helpers; generated image URLs use `/api/outputs/images/...`; multi-image attempts use the settled concurrency primitive so partial successes remain available
- `backend/src/engine/helpers/downloadRemoteImageFile.ts`
  - bounded, abort-aware, network-guarded remote image retrieval shared by runtime nodes that require an in-memory image buffer
- `backend/src/engine/helpers/saveHelper.ts`
  - save-file output handling; materialized workflow outputs are grouped by media type under `images/`, `videos/`, `audio/`, `text/`, and `data/`
### Platform layer

- `backend/src/platform/ai/image-service.ts`
  - upstream image provider calling and response adaptation
- `backend/src/platform/ai/chat-service.ts`
  - upstream chat request handling
- `backend/src/platform/ai/responses-chat.ts`
  - per-model `nativeWebSearch` routes chat requests to Responses API with `web_search`, converting replies and citations to the shared chat completion contract. Workflow chat also requires the node’s `enableWebSearch` flag and rejects a search request when the selected model has search disabled
- `backend/src/platform/ai/video-service.ts`
  - upstream video request handling; synchronous or downloaded video results are materialized under `files/generated/videos/`
  - 视频参数以 `src/shared/workflow/video-capabilities.ts` 为唯一能力来源，数据对照方舟「创建视频生成任务」文档：前端据此收敛时长、比例、分辨率选项，后端校验时长、分辨率、水印、生成音频、参考图/视频/音频数量。方舟接口不提供 `seed` 与 `camera_fixed`，请求体不再发送这两个字段。首帧与尾帧使用 `first_frame` / `last_frame` content 角色；单图默认首帧（不写 role），多图写 `reference_image`。首帧、首尾帧与全模态参考三种场景互斥，同时出现参考素材时提交阶段报错。
  - 存在显式素材时优先按素材列表构建 content 并保留角色，`messages` 只在没有显式素材时作为回退，避免工作流路径丢失参考图角色。异步轮询最长等待 20 分钟，单次视频下载超时 60 秒、上限 150 MB。
  - 远程下载返回 `{ buffer, mimeType }`，持久化路径直接写入 `files/generated/videos/`，只有非持久化的工作流输出才转换成 data URL。AI 节点按连接顺序收集最多 30 张图片、10 段参考视频和 10 段参考音频，再按所选模型的上限校验：2.5 为 30/10/10、2.5-flash 为 10/5/5、2.0 系列为 9/3/3，1.0 只接受单张首帧。
  - 用户手动停止且任务仍在轮询时，`executeVideoGeneration` 会向 Ark 任务端点发送 `DELETE .../tasks/{id}`（5 秒超时、尽力而为），供应商不支持取消时保持原有“任务可能继续运行”的行为。
  - Ark 运行时按 Base URL 识别，不再只认北京域名：`volces.com` 下任意区域、`ark.` 前缀主机，以及显式包含 `/contents/generations/tasks` 的地址都走内容任务协议。非 Ark 域名可在连接的「Provider 适配 → 视频接口」中填写异步任务路径；默认回退仍是 `/v1/video/generations`。
  - Seedance 带图任务走 `/v1/video/generations` 时使用 New API 格式。顶层 `images` 保留输入顺序，`metadata.content` 描述媒体角色，`metadata` 同步时长、比例和其他生成参数。提示词仅放在 `prompt`，不再附加 `messages`。方舟原生接口继续使用顶层 `content`。工作流发送前将本地图片解析为数据 URL，无法读取时终止提交。进度与生成记录都包含首尾帧。
  - Seedance 版本由模型 ID 解析（`2.5` / `2.0` / `1.0`），能力值对照官方文档：2.5 与 2.5-flash 时长 4–30 秒或自动，2.5 分辨率 480P/720P/1080P/4K、flash 仅 480P/720P；2.0 系列时长 4–15 秒或自动，2.0 分辨率 480P/720P/1080P/4K、fast/mini 仅 480P/720P；1.0 保留 5/10 秒兼容值。2.5 的首帧/首尾帧任务在引擎侧强制 `ratio=adaptive`。新增变体只需扩展能力表的版本分支。`resolveSeedanceVersion` 同时兼容第三方中转别名（`seedance2.5（满血版）`、`seedance 2.5` 等点号/空格写法），避免把 2.5 误判为 2.0 而只给出 4–15 秒。
- `src/shared/workflow/video-capabilities.ts`
  - 视频模型能力表与 `supportsVideoDuration` / `supportsVideoRatio` / `supportsVideoResolution` 查询函数，同时被画布参数面板和后端执行器引用；`resolveSeedanceVersion` 负责把模型 ID 归到 1.0/2.0/2.5 分支。
- `backend/src/platform/http/proxy-aware-fetch.ts`
  - shared fetch wrapper with proxy awareness; supports app-level outbound proxy settings, environment proxy variables, and Windows system proxy fallback
- `backend/src/platform/http/fetch-error.ts`
  - transport error description shared by remote image and provider request paths
- `backend/src/platform/runtime/concurrency.ts`
  - normalized workflow concurrency plus explicitly separated settled-result and settle-then-throw runners; callers choose semantics rather than reimplementing worker pools
- `backend/src/platform/providers/`
  - provider adapter contracts, registry wiring, compatible provider support, and shared provider HTTP behavior
- `backend/src/platform/security/network-guards.ts`
  - outbound network allow/block checks used before provider requests
- `backend/src/platform/storage/index.ts`
  - storage exports used by modules and engine
- `backend/src/platform/storage/storage-root.ts`
  - active storage root resolution
- `backend/src/platform/storage/storage-bootstrap.ts`
  - app-data root bootstrap, environment override handling, and custom root persistence
- `backend/src/platform/storage/storage-paths.ts`
  - canonical directories and files under the active app data root
- `backend/src/platform/storage/json-store.ts`
  - JSON read/write helpers for persisted settings and records
- `backend/src/platform/storage/safe-path.ts`
  - storage-root-relative path validation
- `backend/src/platform/storage/legacy-storage.ts`
  - migration and compatibility helpers for older storage layouts
- `backend/src/platform/system/select-directory.ts`
  - native directory picker integration
- `backend/src/platform/system/restart-backend.ts`
  - backend restart entry
- `backend/src/platform/system/restart-runner.ts`
  - restart process launcher
- `backend/src/platform/system/restart-trigger.ts`
  - guarded restart orchestration
- `backend/src/platform/logging/logger.ts`
  - shared logger
- `backend/src/platform/logging/runtime-observability.ts`
  - runtime probes used to diagnose stuck or invalid transitions
- `backend/src/platform/logging/request-context.ts`
  - request-scoped runtime metadata carrier for local HTTP handlers
- `backend/src/platform/runtime/request-scope.ts`
  - local single-user request scope model used by HTTP context and diagnostics
- `backend/src/platform/runtime/resource-ownership.ts`
  - local compatibility helpers for older records that may still contain ownership metadata
- `backend/src/platform/logging/workflow-run-logger.ts`
  - workflow run log persistence
- `backend/src/platform/logging/workflow-log-sanitizer.ts`
  - trims oversized payloads such as inline base64 before they flood logs

### Generated media storage

The active app data root owns runtime files. Under that root, generated media uses these canonical directories:

- `files/generated/images/`: raw outputs from workflow image generation
- `files/generated/videos/`: raw video outputs produced synchronously or downloaded by `executeVideoGeneration`
- `files/generated/assistant-images/`: legacy assistant image gallery compatibility assets
- `files/generated/assistant-videos/`: legacy assistant video gallery compatibility assets

The public URL contract remains rooted at `/api/outputs/...` for generated outputs and `/api/assistant/files/...` for assistant gallery files. New code should preserve relative subpaths when converting between URLs and `STORAGE_PATHS.generatedDir`.

## Runtime Guardrails

SueLr Studio is delivered as `desktop` and `local-web`. Shared code should keep the runtime boundary explicit so local behavior remains portable:

- storage settings APIs must not expose absolute host filesystem paths unless the runtime capability allows it
- settings UI must not imply control over paths the active runtime cannot edit
- workflow output results must prefer relative URLs and semantic state over absolute `savedPaths`
- request-scoped metadata should be attached through `request-context`, not inferred from globals
- local request scope always resolves to the single-user identity; browser-supplied scope headers are ignored
- persisted resources should not add user/workspace ownership fields; local governance fields such as knowledge `scope` remain domain-level metadata
- scoped storage always resolves to the active app data root used by desktop and `local-web`

If a new API needs to surface storage or generated outputs, prefer relative URLs or semantic state, never raw host paths.

For the product-facing external data path entry, `desktop` and `local-web` may use it as a local machine storage-root setting when the runtime exposes that capability.

### Request flow examples

#### Workflow image generation

1. frontend workflow store submits an execution request
2. backend execution service starts a run
3. engine executor traverses the normalized graph and invokes the registered node executor
4. `ai/image.ts` routes the selected project model to the image-generation helper and provider path
5. result is normalized and written into node outputs
6. workflow run logger stores sanitized logs and artifacts
7. frontend results panel renders outputs and logs

#### Workflow management and execution contracts

- React Flow owns canvas nodes, edges, and viewport. Workflow Zustand state may keep workflow metadata, editor UI state, execution status, and persistence status, but not React Flow viewport ownership.
- Workflow document operations return structured results for save, load, duplicate, delete, and import paths so the UI can show action-specific errors instead of generic boolean failures.
- Workflow and execution HTTP routes validate params, query strings, and request bodies with Zod at the route boundary. Deeper graph normalization remains in workflow migration and persistence services.
- Node progress SSE can include structured `nodeProgress` telemetry. Keep diagnostic messages in run logs. Terminal events and run history carry the executable step total plus counts of completed and failed nodes. Aborted siblings do not count as failures. Active-run status and node-start events carry node start timestamps so the canvas can recover elapsed time after reconnecting.
- API clients localize recognized validation fields and preserve the original message as diagnostic detail when no structured detail is supplied. The backend error envelope and validation rules keep their existing shape.
- Execution SSE transport errors should be normalized before reaching UI state. Non-JSON backend errors and fetch/read failures should produce a user-facing workflow error rather than leaking raw transport text.
- Closing an SSE connection is treated as a client disconnect, not as workflow cancellation. Explicit cancellation must go through the cancel endpoint, and polling `/api/execute/runs/:runId/status` is the recovery path after refresh or reconnect.
- Terminal execution status is cached briefly after a run leaves the active registry so refreshed clients can settle completed, failed, or cancelled state.

## Testing Strategy

`npm run test:backend` preloads `backend/tests/helpers/isolated-storage.ts` for each Node test worker. Its temporary storage keeps generated fixtures out of the local asset library. When running an individual backend test that produces files from the repository root, include `--import ./backend/tests/helpers/isolated-storage.ts` in the Node command.

Current test layers:

- frontend unit coverage under `tests/`
- Playwright E2E suites under `tests/e2e/`, including `tests/e2e/studio-flagship.spec.ts` (covering `1024×680` Electron minimum window layout, first-run onboarding sticky footer & presets, `Cmd/Ctrl + K` command palette & `?` shortcut sheet, blank canvas right-click menu, and backend-offline `BootstrapBlocker` resilience)
- backend tests under `backend/tests/`
- release doc guard through `npm run check:docs`

Current canonical node surface:

- `io`: general input/output
- `ai`: chat, image, video, and Midjourney execution selected by project-model capability
- `group`: canvas organization

The node picker is a flat list of executable node definitions. Canvas groups remain structural. Workflow document loading and normalization omit retired transformation nodes and their incident edges. The [redesign checklist](workflow-node-redesign.md) records their former behavior.

Older V2-specific node documents and definitions are migration history, not templates for new work.

When changing behavior:

- run the narrowest relevant tests first
- broaden to adjacent tests if the change touches shared workflow, settings, or storage code
- for public release work, re-run `npm run check:docs`
- for request-scope changes, run `node --test --experimental-strip-types backend/tests/request-scope.test.ts`

High-value regression areas:

- workflow document save/load/import/export
- workflow group creation, collapse, ungroup, locking, and disabling behavior
- direct node connections across expanded group boundaries and legacy group-port migration
- centered node-picker panel, blank-canvas double-click open, and blank-canvas right-click paste menu
- workflow keyboard shortcuts for copy, paste, grouping, execution, undo, and redo
- workflow node registry compatibility after node-definition moves
- per-node folder compatibility exports under `src/shared/workflow/node-definitions/`
- editable grouped graph to executable flat graph projection
- workflow execution state transitions
- image generation response normalization
- external data path persistence and restart behavior
- log sanitization for large inline payloads

## Public Documentation Policy

Only these public markdown docs and approved public documentation directories belong under `docs/`:

- `docs/user-guide.md`
- `docs/developer-guide.md`
- `docs/release-sop.md`
- `docs/imageGenV2-changes.md` as a clearly marked historical migration record
- `docs/workflow-node-redesign.md` as a clearly marked historical node-redesign record
- `docs/macos-native-roadmap.md` as the macOS native client development roadmap


Rules for future work:

- every structural or behavior change that affects user flows must update `docs/user-guide.md`
- every structural or ownership change that affects developer navigation must update `docs/developer-guide.md`
- every desktop release workflow change must update `docs/release-sop.md`
- do not add private working notes, weekly scratch files, or internal-only plans under `docs/`
- keep this guide aligned with the actual file layout so maintainers can jump directly to the right module instead of re-scanning the repo

## Variant Delivery Model

SueLr Studio follows the shared `main` trunk plus two release-variant branches:

- `main`: shared product trunk in this repository
- `release/local-web`: local browser deployment branch
- `release/desktop`: Electron desktop branch

Working rules:

- implement shared behavior on `main` first in this repository
- keep release branches focused on packaging, deployment, and shell-specific differences
- keep release commands and deployment checks in `docs/release-sop.md`, `docs/user-guide.md`, and this guide

## Maintenance Workflow

Before opening or merging a maintenance change, run the repo quality gate:

- `npm run check`
- `npm run check:dead-code` when dependencies, entrypoints, exports, or source ownership change; root and backend Knip configurations stay separate so each package boundary is evaluated correctly
- `npm run lint` for a quicker Biome lint pass while iterating (also included in `npm run check`)
- `npm run format:check` before committing formatting-only or broad structure changes
- `npm run check:encoding` when the change touches user-visible text, persisted content, upload names, or file-path transport

For browser-facing changes, install and run the E2E smoke suite:

- `npm run test:e2e:install`
- `npm run test:e2e`

For desktop release packaging, run the Electron distribution build:

- `npm run electron:dist`

Configured desktop targets:

- Windows: portable x64
- macOS: dmg and zip for x64 and arm64; build these on macOS
- Linux: AppImage and deb for x64

For an unpacked desktop inspection build:

- `npm run electron:pack`

Desktop shell maintenance rules:

- 2026-12-02：桌面运行时升级为 Electron 42（最低 `42.11.18`）。`npm ci` 不再自动下载 Electron 二进制；`npm run electron:install` 显式下载，`electron:pack` 与 `electron:dist` 的前置脚本自动执行该步骤，`electron:dev` 首次启动按需下载。
- 打包工具链中的 `app-builder-lib` 与 `@electron/universal` 定向覆盖 `minimatch` 为 `11.0.10`；不要全局覆盖其他主版本的消费者。`tar` 保持上游版本：node-gyp 仍使用 Node 流解包接口，不能直接覆盖成已移除该接口的 tar 8。当前剩余 tar 安全告警属于打包工具链，后续需随兼容修补或上游适配处理。
- Electron 42 的 macOS 系统通知要求应用签名。渲染进程保留 HTML5 Notification 的点击聚焦行为，并处理构造与异步投递失败，避免影响工作流收尾；画布运行记录仍是执行结果的可靠入口。

- keep `electron/main.cjs` as a thin CommonJS composition entrypoint
- move single-instance, window lifecycle, and embedded-backend orchestration into dedicated `electron/*.cjs` helper modules when they grow beyond trivial wiring
- preserve the single-window contract unless a later milestone explicitly expands desktop scope
- keep first-run onboarding behavior aligned with shared product rules: onboarding may discover models, but model enablement remains an explicit settings action

Current desktop shell module split:

- `electron/main.cjs`
  - wires the Electron app lifecycle, IPC origin guards and error dialogs. Closing the last window requests quit on every platform. Embedded backend shutdown is awaited before the app exits.
- `electron/preload.cjs`
  - narrow `contextBridge` bridge exposing `focusWindow` and `setIconTheme`
- `electron/single-instance.cjs`
  - single-instance lock and second-launch focus behavior
- `electron/window-lifecycle.cjs`
  - BrowserWindow creation, `will-navigate` / `will-attach-webview` guards, session permission filtering, IPC sender-frame validation, and focus/close lifecycle helpers
- `electron/embedded-backend.cjs`
  - in-process Express backend startup with `EADDRINUSE` port retry, readiness await, and connection-draining teardown
- `electron/menu.cjs`, `electron/app-icon.cjs`, `electron/relaunch.cjs`, `electron/runtime-paths.cjs`
  - packaged-aware application menu, theme-synced dock/window icons, relaunch options, and data/logs folder openers

## Local Launching

Use `npm start`, `start.bat`, or `start.sh` for normal local startup. The launcher owns dependency bootstrapping, Node version validation, port selection, backend health gating, frontend proxy wiring, log files, browser opening, and shutdown coordination.

Use `npm run dev` when you explicitly want the raw concurrently-based command. Use `npm run dev:frontend` and `npm run dev:backend` only when debugging one side of the app in isolation.

When isolating the frontend, remember that workflow, settings, and other local app requests still use the Vite `/api` proxy. If the backend is running on a non-default port, set `VITE_DEV_PROXY_TARGET` so the frontend talks to the intended backend instance.

The launcher may choose the next free frontend or backend port. Treat `5173` and `3001` as preferred defaults, and use the URLs printed by the launcher as authoritative for that run.

## Local runtime boundaries

The backend binds to loopback addresses only. Media downloads validate the destination at each redirect and enforce the byte limit while reading the response stream. JSON saves use a temporary file in the same directory followed by an atomic rename. The workflow library logs unreadable entries and preserves the original files for recovery.

Workflow executions resolve model connections through the same scoped settings service. Proxied requests use the fetch implementation supplied by the same Undici package as the proxy dispatcher. Video submission and polling report phase-specific HTTP errors without surfacing raw upstream response bodies.

Updated 2026-12-02: after the Undici security update, both environment and app-configured proxy agents explicitly set `proxyTunnel: true`. This preserves the existing CONNECT tunnel behavior for HTTP model endpoints as well as HTTPS endpoints; do not rely on Undici's changing default. The image-generation proxy integration test exercises the HTTP CONNECT path.

## Asset library

The workflow-domain `AssetLibraryModal` owns library browsing, importing, organization and backfill. The local `useAssetPage` hook owns the query, request cancellation, page data and selection IDs. Refresh reconciles selection with the returned page. Filter and page changes clear selection. Unsaved metadata drafts stay in the open view, keyed by asset ID. The picker passes an ordered array to `FileSourceButton.onAssets`. IO and Arc support multi-selection within their limits, while the board uses the default single-selection limit and an image filter. `lib/api/assets.ts` exposes typed library requests. Backfill stores persistent media URLs and media-kind metadata in IO nodes, without creating an upload or a raw-file cache entry.

The files module owns `GET /api/assets` and `PATCH /api/assets/:id`. Zod validates filters, pagination, identifiers and metadata. `asset-library.ts` inventories runtime-resolved upload and generated directories, skips hidden entries and symlinks, includes historical outputs, and paginates at 48 items. Uploaded original names and MIME types come from upload metadata. IDs are SHA-256 of source and relative path.

Organization metadata (display name, category, tags, favorite) is stored atomically in `files/asset-library.json` under the resolved runtime data root. Original media files remain unchanged. Corrupt organization metadata produces an explicit error and is never silently overwritten. Asset thumbnails use the existing lazy thumbnail endpoints. The initial implementation scans local files per request; very large libraries may require an indexed inventory later.

The asset library uses the shared workspace `ModalSurface` with a toolbar, collapsible location sidebar, browser and collapsible inspector. `useAssetPage.ts` keeps one ordered set of IDs scoped to the current page. `useAssetSelection.ts` handles modifier keys, ranges, geometry-based navigation and per-entry limits. `AssetLibraryBrowser.tsx` renders locations, cards and context actions. `AssetLibraryPreview.tsx` handles thumbnail fallback and quick look with a separate navigation index, while the full image viewer remains available. `FileSourceButton` supplies picker action text and limits. The preview and metadata scroll independently of the action bar. The asset stylesheet owns content layout only. The project adapter provides optional batch backfill into one new IO, using `buildIoFilePatch` and the existing node selection handler. Replacing the content of an existing IO requires confirmation and a fresh `findEditableIoNode` check.

WorkflowLibraryModal also reuses the settings modal classes through ModalSurface and renders its header, search and browser as glass sections. Its portal remains mounted under document.body. Search data stays local; the existing workflow callbacks continue to own mutations.

Settings header layout lives in `src/features/settings/components/settings-panel.css`. It uses a flexible title column and a wrapping configuration/status column instead of inheriting the canvas toolbar's 220px identity width. Header typography continues to use the settings style helpers shared by the library dialogs.

## Workflow run history and portable media

Execution history uses per-run JSON records under the scoped `logs/workflow-history` directory. Run status falls back to these records after the recent in-memory entry expires. The history API returns a compact snapshot of source IO, errors and saved output paths. Provider task handles stay in local records and are omitted from public responses. Video recovery polls the saved task with the current credentials for its original connection and adds the downloaded file to generated storage. Recovery does not invoke the executor.

The workflow client supports both its existing JSON format and ZIP bundles with a workflow document, media manifest and file entries. Bundle import uses the existing upload API to materialize references and cleans up files if import fails.

## 弧光

`src/domains/agent/` 负责右侧会话界面、附件预览和图像转换。会话、草稿与附件保存在浏览器 IndexedDB，导入和保存的 Skills 存在浏览器本地。 `AgentMarkdown` 在显示层渲染回复，复制和下载直接使用原文，历史请求和 Skill 导入继续读取原始回复。工作流页面负责右侧面板互斥切换。

`POST /api/agent/chat` 校验会话顺序、附件数据和 Skills，按已启用的连接解析模型及凭据，复用现有模型适配层。接口支持基于 `Accept: text/event-stream` 的 SSE 流式输出（推送 `step`、`delta`、`done`、`error` 事件帧，并兼容普通 JSON 响应回退）。客户端只提交文本和图像数据，视频由浏览器抽帧。前端请求取消会传递到上游模型请求。

画布变更提案支持 Ghost Diff 预览浮层（`GhostPlanOverlay.tsx`）与 `Cmd/Ctrl + J` 快捷指令栏（`ArcInlineBar.tsx`），在应用方案前直观展示新增/修改/删除节点和连线的增量摘要。

画布引用由工作流域生成，只传白名单字段、截断后的日志及匹配的运行摘要。画布引用按会话保存开关，按消息捕获快照，区分活跃任务和历史记录。快照包含节点位置和历史运行的本地时间，帮助弧光使用可读的节点与运行描述。请求只从当前会话构建历史，保留已完成的用户消息和回复，并剔除旧快照与自动附带的画布产物。缺少快照起始位置的旧记录使用原始用户文字和附件名恢复历史。会话持久化按顺序写入，以保留删除与切换结果。

画布方案通过 `propose_canvas_changes` 函数工具返回，经后端验证后展示给用户。应用时复用编辑器的节点与边操作，在暂存状态中完成整批检查，成功后一次写入画布状态。应用绑定原画布，并遵守锁定节点与执行状态。

弧光的直接生成通过 `propose_direct_generation` 提案和 `POST /api/agent/generate` 执行。生成请求按用户选择的连接和模型类型校验，复用图像、视频运行服务，产物返回会话。

`FileSourceButton` 复用资产库的选取模式并保留各入口原有的本地文件选择器。IO 引用已有媒体 URL，弧光和画板则将所选资产读取为文件后交给各自的附件或图层逻辑。

`useAssetPage` 在资产库弹窗内记录查询条件、页码和首张可见卡片的偏移，并为多文件选材保存按选取顺序排列的资产。网格／列表和缩略图大小保存在浏览器本地。管理模式的框选、键盘选择和拖拽归类使用本页条目，归类复用 `POST /api/assets/batch` 的分类更新。选材提交通过 `POST /api/assets/resolve` 按当前运行范围重新核验最多 48 个 ID，接口省略已移除或不存在的条目，客户端保留清单并标出缺失项。组件演示通过 `AssetLibrarySource` 使用内存中的资产。

就地重命名复用单项元数据接口，只提交显示名称。批量编辑的 `appendTags` 与 `tags` 互斥，服务端为每项保留既有顺序、去重并校验合并后的上限，整批校验后一次写入。常用搜索从本地恢复查询条件并应用到第一页，演示与真实资产库使用各自的存储键。

弧光通过 `load_skill` 和 `read_skill_resource` 在单次对话请求中加载技能正文与引用文本。前端发送技能目录及有界资料，后端仅向上游模型提供目录、显式指定的正文，以及工具调用所需的内容。技能元数据不改变现有工具授权。

弧光、IO 和 AI 能力的输入区通过 `src/ui/foundations.css` 共用 `text-composer`，多行编辑器使用中性色焦点提示。

工作流页面维护弧光的停靠和浮动可见性。同一个会话组件在两种模式之间切换，浮窗的移动、缩放和视口约束由 `useAgentWindow` 管理。


### Component catalogue organization

Updated 2026-11-22: catalogue navigation follows canvas objects rather than source-file boundaries. Each theme has a Node section containing complete AI/IO presentations, state controls, and a native expandable “组成部分” area for the existing content and menu fixtures. `WorkflowNodeGallery` composes those fixtures; their file boundaries remain independent of catalogue hierarchy. `WorkflowGroupGallery` is a peer section with its own selected/locked/collapsed state, reusing the production group presentation. Execution/disabled/warning controls apply only to AI/IO cards. All catalogue interactions remain local fixtures.

Updated 2026-11-22: AI and IO upstream attachment rows share `NodeInputAttachments` and its strip/chip/thumbnail primitives in `WorkflowContentPrimitives.tsx`. Presentation owns transient drag feedback only; panels retain input resolution, same-type ordering callbacks and persistence. IO uploaded files reuse the same visual primitives. Styles live in `node-foundations.css`, with 4px spacing, 12px chip corners and 24/28px thumbnails; failed thumbnails show a type fallback. The existing Node → 组成部分 gallery includes isolated reorder/removal fixtures.

Updated 2026-11-22 (supersedes the earlier sectional catalogue notes): the multi-section, dual-column catalogue has been replaced by the single virtual canvas described above. Former `WorkflowNodeGallery`, `WorkflowGroupGallery`, `WorkflowContentGallery` and `WorkflowMenuGallery` fixture sections are removed; node variants are selected on the canvas and inspected in context. Theme changes retain node positions, content and selection; resetting recreates fixture state. Grid colour resolution uses the canvas element’s inherited theme variables rather than document-root variables.


### 画布组件层级表

更新日期：2026-11-22。演示画板现已直接使用正式画布的 `Toolbar`、`FloatingToolbar` 和 `StatusBar`，复用它们的位置样式及 `workflow-page` 布局基准。此前演示页单独制作的顶部标签栏、横向工具栏、通栏页头页脚和常驻侧栏已移除。检查面板改为默认收起的悬浮层，展开时不改变 React Flow 画布的尺寸。`StatusBar` 仅接收展示所需的文档字段；正式页面的文档状态和操作仍由原有模块负责。

2026-12-20 更新。普通节点和分组默认共用主题底板，仅自定义组色叠加浅色调。折叠组尺寸由 `groupLayout.ts` 计算，标题栏保持单行，类型统计放在数量提示中。`WorkflowNodeToolbar` 根据 React Flow 的选中与拖动状态控制单选操作栏，首排子节点优先下置，下方受阻且上方可用时移至组框上方。`NodeAppendix` 只负责相对节点定位和偏移。正式画布通过 `FlowCanvas` 挂载唯一的多选操作栏 `WorkflowSelectionToolbar`。

后续每轮画布整理都要更新本表，并在回复中列出本轮涉及的层级和待整理项。层级表及相关说明统一使用中文；组件名和文件路径保留代码原名，方便定位。这里的层级表示组件职责，与节点所属分组、界面遮挡顺序是不同概念。“复用”表示演示页直接使用同一个正式组件，不代表整个应用的所有界面都已完成统一。

| 层级 | 部分 | 负责模块／组件 | 当前状态 |
| --- | --- | --- | --- |
| L0 页面层 | 工作室共用组件演示 | `StudioComponentGallery.tsx` | 开发模式中可操作正式表单、搜索、菜单、反馈与工作区弹窗 |
| L0 页面层 | 演示页入口和演示状态 | `CanvasComponentGallery.tsx` | 仅供开发检查；演示画布状态由本页的 React Flow 管理 |
| L1 画布基础层 | 节点、连线、选中状态、拖动和视口 | `ReactFlow` | 复用画布引擎；使用独立演示数据 |
| L1 画布基础层 | 网格和鼠标光效 | `GridDots`、`GridGlow` | 复用正式画布的绘制组件 |
| L1 画布布局层 | 页面标识、工作流库入口、执行按钮 | `Toolbar` | 复用正式组件及其布局位置 |
| L1 画布布局层 | 左侧竖向工具栏和弧光入口 | `FloatingToolbar` | 复用正式组件及其布局位置 |
| L1 画布布局层 | 底部文档标签栏和操作栏 | `StatusBar` | 复用正式组件及其布局位置 |
| L1 画布布局层 | 小地图和缩放控件 | `CanvasNavigation` | 复用正式组件；沿用底部避让间距 |
| L1 画布布局层 | 结果栏与弧光的停靠、浮动及画布避让 | `workflow-flow-area`、`useAgentWindow` | 沿用正式布局；演示的检查工具避让侧栏 |
| L1 开发检查层 | 检查、重置、主题切换工具 | `CanvasGalleryInspector.tsx` | 已独立提取；通过属性和回调操作演示数据，检查面板默认收起 |
| L2 业务组合层 | AI 节点、输入输出节点的卡片及工具栏 | `WorkflowCardPresentation`、`WorkflowCardToolbar` | 卡片与分组共用 `WorkflowNodeToolbar` |
| L2 业务组合层 | 分组底板、折叠标题栏与工具栏 | `WorkflowGroupPresentation.tsx` | 演示画板复用分组展示组件，操作独立演示数据 |
| L2 业务组合层 | 选中节点的编辑面板容器 | `WorkflowStylePanelShell` | 复用底部位置及尺寸调整交互 |
| L2 业务组合层 | 新建节点、端口拖出后的节点选择、画布与节点右键菜单 | `CanvasNodeCatalog`、`CanvasContextMenu`（`flowCanvasCatalog.tsx`） | 正式画布共用菜单项、浮层和键盘状态；演示画板复用新建与右键菜单展示，操作本地节点 |
| L2 业务组合层 | AI 提示词与上游素材引用 | `PromptReferenceEditor`、`NodeInputAttachments` | 共用候选、标签、预览和附件插入逻辑 |
| L2 业务组合层 | 模型选择器和参数弹层 | `ModelTreeSelector`、`StylePanelPopoverButton` | 复用正式控件；模型列表使用演示数据 |
| L2 业务组合层 | 图片画板与图层菜单 | `NodeCanvasEditorModal` | 从演示图片预览进入正式画板。弹窗标题、工具项、笔刷滑杆、颜色、图层菜单与保存按钮使用基础控件，专用布局收在同名样式表 |
| L2 业务组合层 | 图片与文本预览、长文本编辑 | `ImagePreviewModal`、`LongTextEditorModal` | 预览工具使用共用按钮；文本查看与全屏编辑共用 `TextWorkspace`（内含 `MarkdownDocument` 与 `TextComposer`），支持 Markdown 分屏预览、代码块高亮与交互预览，并保留分片和输入法处理 |
| L2 业务组合层 | 当次提示词、参考、参数及操作反馈 | `ResultGenerationDetails.tsx` | 正式结果与演示共用；三段内容分别提供复制、回填、复用 |
| L2 业务流程层 | 参数复用、参考回填 | `generationActions.ts`、`generationReuse.ts` | 使用现有画布操作；检查模型启用及节点锁定，不自动执行 |
| L3 数据契约层 | 当次生成记录及参数白名单 | `src/shared/types/generation.ts` | 前后端共用；不包含渠道凭证 |
| L2 业务组合层 | 结果、执行记录与运行历史 | `ResultsPanelView`、`ResultsList`、`LogsList`、`RunHistoryList` | 正式结果栏与演示共用展示；读取、恢复和回填仍由 `ResultsPanel` 负责 |
| L2 业务组合层 | 弧光标题、空白态、消息、回复、方案和输入区 | `AgentPresentation.tsx`、`AgentMarkdown`、`SkillLibrary` | 正式弧光与演示共用；会话、模型调用和画布修改仍由 `AgentPanel` 负责 |
| L2 演示适配层 | 侧栏场景和本地交互 | `WorkflowGallerySidePanels.tsx` | 提供有内容、空白、处理中、错误四种场景；不访问会话、模型或项目存储 |
| L2 演示适配层 | 演示节点和编辑面板的交互适配 | `WorkflowGalleryNode`、`WorkflowGalleryPanel` | 仅处理演示回调，不承担正式业务逻辑 |
| L3 节点基础组件层 | 节点外壳、标题、连接端口和状态 | `WorkflowNodePrimitives.tsx` | 正式页面与演示页共用 |
| L3 节点基础组件层 | 内容容器、空白态、文本、图片、音视频和附件 | `WorkflowContentPrimitives.tsx` | 正式页面与演示页共用；目前集中在一个源码模块中 |
| L3 通用界面组件层 | 文本编辑器、菜单和表单控件 | `TextComposer`、`MenuPrimitives`、`FormPrimitives` | 共享文本与交互状态，滑杆、复选和选色保留原生行为 |
| L3 通用界面组件层 | 侧栏容器、标题、卡片、空白态和切换按钮 | `PanelPrimitives.tsx` | 统一展示规则；接收领域提供的数据与回调 |
| L3 通用界面组件层 | 悬浮容器、按钮和工具组 | `CanvasPrimitives` | 共用基础组件 |
| L3 通用界面组件层 | 表单、工作区弹窗与基础反馈 | `FormPrimitives`、`ModalSurface`、`FeedbackPrimitives` | 设置与引导复用表单，设置、库和媒体复用弹窗规格，应用外壳复用反馈 |
| L4 样式基础层 | 工作室语义色与玻璃层 | `src/ui/theme.css` | 全局入口加载，示例可通过最近的主题作用域切换 |
| L4 样式基础层 | 通用视觉变量和交互状态 | `src/ui/foundations.css` | 集中维护深色、浅色样式基准；包含侧栏底色、边界、文字、状态色和交互 |
| L4 样式基础层 | 节点配色、内容和附件样式 | `node-foundations.css` | 集中维护节点样式基准 |
| L4 领域排版层 | 结果排版与弧光消息、方案、Markdown 排版 | `workflow/index.css`、`agent-panel.css` | 保留领域布局；卡片、按钮和状态色使用共用基准，无新增组件样式文件 |
| L4 布局样式层 | 画布工具布局和开发检查浮层 | `src/domains/workflow/index.css` | 复用正式画布的位置规则；演示页仅单独定义检查浮层的位置 |

更新日期：2026-11-22（后续整理）。开发检查面板和右上角检查工具已一起移至 `CanvasGalleryInspector.tsx`，归属工作流领域的开发检查层。演示页保留状态和画布组装职责，检查组件仅接收属性并发出回调，不直接读写 React Flow 或项目存储。两者继续共用现有样式基准，没有新增样式文件。

更新日期：2026-11-22（侧栏整理）。结果栏和弧光已纳入同一虚拟画布，左侧入口可切换侧栏；检查面板可选择侧栏及四种展示状态。结果页的记录、历史、错误及视频恢复入口复用正式展示；弧光的消息、Markdown、画布方案、生成方案、模型与技能菜单、输入区、停靠及浮动展示复用正式组件或排版。演示恢复、应用和发送只改变演示状态，不产生真实任务。领域展示模块不读取正式 store，业务容器保留原有请求、持久化和恢复流程。

设置已接入正式弹窗和组件，演示服务在内存中处理连接检测、模型、目录、代理和重启。画板中的流程使用独立的示意数据。模型执行、文件选择和项目保存只影响演示状态。


更新日期：2026-11-22（真实结果生成信息）。执行服务为每次运行建立独立的生成记录映射；AI 各模式在获得结果后按实际请求记录提示词、参考及允许的参数。IO 保存结果时将记录绑定到输出文件，元信息保存在运行时存储解析器给出的 logsDir/output-generation 下，不混入输出文件列表。文件列表读取经校验的记录，清空结果时同步删除记录；同内容跨节点来源不明确时不强行归属。记录不改变节点结果、端口或调度协议，不持久化 API Key、渠道配置和供应商原始响应。

结果详情与动作按上述层级维护，样式仍集中在 workflow/index.css 并使用 foundations.css 的深浅主题变量，未新增组件样式文件。画板示例只注入本地回调；真实 ResultsPanel 注入业务动作。记录覆盖工作流 AI → IO 保存链路；弧光直接生成、独立视频恢复及历史文件暂无可用快照。参考保留当次素材地址，不承诺供应商外链永久有效。


### 画布节点菜单

新增节点入口、空白处双击与从端口拖出后打开的选单共用 `CanvasNodeCatalog`。端口兼容性和自动连线由正式画布负责。画布和节点右键操作共用 `CanvasContextMenu` 和 `MenuItem`，删除操作使用共用危险状态。菜单的宽度、网格、定位与遮罩在工作流样式表维护。菜单打开后将焦点移至首个可操作项，Escape 关闭；焦点仍在菜单内时回到原控件。演示画板的添加按钮、双击以及右键可检查新建、复制、粘贴、锁定、禁用和删除等场景。演示动作使用本地状态。

### 工作室入口与素材浏览层级（2026-11-23）

| 层级 | 中文职责 | 本轮组件／模块 |
| --- | --- | --- |
| 基础层 | 主题、间距、表单、按钮、焦点 | `src/ui/theme.css`、`foundations.css`、`FormPrimitives`；布局沿用 4px 步进与 12px 节奏 |
| 组合层 | 产品标识与素材—模型—作品示意 | `StudioWelcome` 用于引导；`StudioStartup` 用于启动，两者均有组件库预览 |
| 组合层 | 生成信息折叠、提示词／参考／参数及操作反馈 | `ResultGenerationDetails`，供真实结果与资产详情共用；默认关闭 |
| 画布交互层 | 临时多选框、右侧居中总输出与普通连线规划 | `SelectionOutputNode`、`flowBatchConnection`；不进入节点注册表、持久化或执行器 |
| 页面层 | 资产浏览、分组标题、网格／列表与详情 | `AssetLibraryView`；业务操作由正式适配器传入，演示仅操作本地样例 |
| 页面层 | 模块导航与总览初始态 | `SettingsPanel`；工具栏回调隔离点击事件，初始模块值兜底为总览 |
| 页面层 | 启动加载态与首次配置 | `SplashScreen`、`FirstRunOnboarding`；引导保留连接验证与显式导入模型边界 |
| 数据层 | 全库筛选、分组、排序、分页及生成记录 | `asset-library.ts`；查询由 Zod 校验；`asset-order.ts` 共用浏览排序规则；只为当前页读取生成记录 |
| 演示层 | 可操作预览及隔离服务 | `StudioComponentGallery`、`OnboardingGallery`、`CanvasComponentGallery`；不写真实设置或画布 |

资产生成信息读取现有 `output-generation` 旁车记录，运行时路径仍由 storage resolver 管理。上传素材不虚构生成信息。资产元数据更新返回相同生成记录，避免编辑名称／收藏后详情丢失。分组使用全量排序后的分页，服务端返回每项 `groupLabel`，跨页组会重复显示标题。

多选控件只出现在 React Flow 的渲染节点集合；节点 change 事件会过滤控件 ID，拖线提交时展开为真实 source/handle → target/handle。连接规划整体校验选区、锁定、自环与环路，拒绝会覆盖单输入的批量连接，不改变已有工作流格式和快捷键。

多选框按实际选中节点及父分组的绝对位置计算，框选与按键点选共用同一套展示。临时节点显式提供端口几何信息，受控节点更新时不能丢弃拖线起点坐标；点击连接不能替代拖拽连接验收。

总输出拖线到空白处复用正式画布的新建节点菜单，记录拖线开始时的来源 ID 快照，避免创建节点改变选中态后丢失来源。菜单候选与创建后的连线共用批量连接规划器校验。

### 启动主视觉组件（2026-11-23）

| 层级 | 内容 | 实现 |
| --- | --- | --- |
| 样式基础层 | 品牌画面配色与单行居中排版 | `src/ui/foundations.css` 的 `studio-startup` 样式族 |
| 共享展示层 | 主视觉、单行产品名与包版本、屏幕阅读器加载状态 | `src/ui/StudioStartup.tsx`，真实启动与预览共用 |
| 启动生命周期层 | 等待工作室与主视觉就绪、淡出和计时清理 | `src/app/bootstrap/SplashScreen.tsx` |
| 静态资源层 | 专属生成主视觉 | `src/ui/assets/studio-startup.jpg`，由 Vite 打包为本地资源 |

图片通过用户授权的 6789 渠道、`nano-banana-2.1` 的 Gemini generateContent 接口生成。提示词描述蓝色曲面、紫色光学玻璃和银色通道的交汇，无文字。运行时不调用图片生成服务；密钥不进入前端、静态资源或提交文件。首次引导继续使用 `StudioWelcome` 的配置引导版式。


### 2026-11-24：统一产品版本来源

产品版本以根目录 `package.json` 为基准，`npm run version:bump` 同步前后端包清单及锁文件，`npm run check:version` 纳入完整检查。前端状态栏和启动页读取根包版本；后端通过 `backend/src/platform/runtime/version.ts` 读取随包发布的后端清单，健康检查、状态与助手接口共享该值。每次提交前补丁位加一，详见 `AGENTS.md` 与发布流程。

### 2026-12-20：跨平台轻量应用内更新与自动发版流水线

- 桌面主进程新增 `electron/updater.cjs`（CommonJS，保持 `electron/main.cjs` 为薄组装入口），通过 GitHub Releases API 检查最新版本，动态复用后端 `proxy-aware-fetch.ts` 的出站代理策略，仅接受受信任的 GitHub HTTPS 地址，并在 Release 附带 `SHA256SUMS.txt` 时强制校验下载文件 SHA-256。
- 更新安装器按运行形态处理无签名原地替换与失败回滚：macOS 使用 `ditto` 解压 `.zip` 并由脱离父进程的 shell 脚本替换 `.app` 及清理 quarantine 属性；Windows 便携版替换 `PORTABLE_EXECUTABLE_FILE`；Linux 替换 `APPIMAGE`；开发模式或不可写路径自动降级为外链下载。
- IPC 通道全部经 `electron/preload.cjs` 的 `window.electronAPI.updater` 暴露，并在 `electron/main.cjs` 对每个 `ipcMain.handle` 执行 `isTrustedMainFrameEvent` 帧与来源校验；前端共享 Hook 位于 `src/shared/runtime/useAppUpdater.ts`，设置总览卡片位于 `src/features/settings/components/settings-panel/AppUpdateCard.tsx`。
- `.github/workflows/release.yml` 监听 `v*` 标签推送与手动 `workflow_dispatch`，自动跑完 `npm run check` 后并行构建 macOS (`arm64` / `x64`)、Windows (`x64`)、Linux (`x64`) 产物，生成 `SHA256SUMS.txt` 并发布到 GitHub Releases。

### 2026-12-21：质量门禁、滚动表面与发版防回归守卫

- **滚动表面契约**：`<GlassHost>` / `.modal-inset-panel` 的背景与内描边由子元素 `.ui-glass-backdrop`（`position: absolute; inset: 0;`）承担；宿主容器必须保持 `overflow: hidden`，由内部独立滚动画布（如 `.settings-panel__main-inner`、`.asset-library__sidebar-scroll`、`.workflow-library-modal__body`）承担 `overflow: auto`，否则滚动时背景会在初始可视高度处截断。
- **自动化守卫**：`tests/unit/release-and-ui-guardrails.test.ts` 已纳入 `npm run check`，持续校验上述 `<GlassHost>` 非滚动契约、`package.json` 中的 `build.afterSign`（`scripts/adhoc-sign-mac.mjs`）、`build.linux.maintainer`、`sharp`/`@img` 的 `asarUnpack` 配置，以及 `.github/workflows/release.yml` 中 macOS `arm64`/`x64` 单架构隔离与原生 `sharp` 运行时校验步骤。
- **CI E2E 提速与分级验证**：`.github/workflows/ci.yml` 的 `frontend-e2e` 拆分为 2 分片并行执行；`playwright.config.ts` 已补充 `--bypass-lock`，本地开发期改动 UI/交互后提交前须优先运行对应模块的 Playwright E2E（详见 `AGENTS.md`）。

### 2026-12-26：Mac 原生引擎安全握手、数据隔离与 2.1.14 跨端兼容样本（`feat/macos-native`）

- **本地引擎会话凭据与随机端口握手**：新增 `backend/src/app/middleware/session-auth.ts`，配置 `APP_SESSION_TOKEN` 后对全部 `/api/*` 路由（含 SSE、上传、缩略图、`/api/files/*`、`/api/outputs/*`、`/api/runtime/workflows/*`、`/api/health` 与 `/api/status`）强制校验请求头 `Authorization: Bearer <token>` 或 `X-Studio-Session-Token`，并显式拒绝通过 URL Query 传参（`SESSION_TOKEN_IN_URL_FORBIDDEN`）；`request-logger.ts` 对敏感 Query 参数脱敏。`backend/server.ts` 完整支持 `APP_PORT=0` 随机回环端口实际端口解析，并在 `APP_ENGINE_READY_STDOUT=1` 时向标准输出发送不含密钥的 `suelr-engine-ready` 握手帧。
- **双端隔离与兼容样本契约**：`backend/tests/native-engine-security.test.ts` 校验会话鉴权、随机端口握手及双实例独立 `APP_CONFIG_DIR` / `APP_STORAGE_BOOTSTRAP_FILE` / `APP_DISABLE_LEGACY_STORAGE_MIGRATION=1` 共存互不串写。`tests/contracts/macos-workflow-compat.samples.json` 收纳 2.1.14 跨端兼容样本（普通 JSON、双参考图有序附件与提示词引用、旧分组端口、未知扩展字段、缺失本地素材与损坏/越界 ZIP 包），`src/domains/workflow/lib/workflowArchive.ts` 抽出零网络请求的只读解析入口 `inspectWorkflowArchiveBytes`，由前端 `tests/unit/macos-workflow-compat-samples.test.ts` 与后端 `backend/tests/macos-workflow-compat.test.ts` 共同验证。
- **macOS 原生工程骨架（`native/macos/`）**：使用 SwiftPM（macOS 14+，零外部包依赖），拆分为 `StudioCore`（无损 `JSONValue`、2.1.14 工作流模型与旧分组投影、纯 Swift 安全 ZIP 解包器 `ZipArchiveReader`、只读包检视器 `WorkflowArchiveInspector`、隔离存储布局 `MacNativeStorageLayout`、受管子进程 `EngineProcess` 与回环 HTTP/SSE 客户端 `StudioAPIClient`）、`SueLrStudio`（SwiftUI + AppKit 只读画布与深浅色预览窗口）和 `StudioCoreChecks`（在仅安装 Command Line Tools 的 macOS 上也可直接运行 `npm run native:test`）。配套 `scripts/test-native-engine.mjs`（`npm run native:test:engine`）与脱树独立包校验 `scripts/check-native-bundle-manifest.mjs`（`npm run native:test:bundle`，强制验证 `src/shared/types/generation.ts` 与符号链接路径 `realpathSync` 入口启动）。

### Mac 原生客户端 M0 验收更新（2026-12-26）

Swift 包使用 macOS 14+ 与 Swift 6。前台 WorkspaceViewModel 管理请求代次、取消和预览状态。StudioCore 的 WorkflowImport 在后台读取、校验节点唯一性、逐项解包并用 Image I/O 缩小图片。每次成功导入整体替换预览与缩略图，旧请求不会覆盖新结果。视口在首次加载时适配文档，手动平移或缩放后保留用户选择。

只有受管引擎开启 APP_EXIT_ON_STDIN_CLOSE。父进程退出导致管道关闭时，后端停止服务。握手后继续排空日志管道。开发环境可运行 npm run native:build 与 npm run native:test，真实的包内引擎检查需使用 npm run native:pack 生成的应用。独立的 native-macos CI 任务覆盖 Swift 构建、核心检查、引擎联调与脱离源码目录的应用包检查。普通 npm run check 继续面向三平台。

### Mac 原生客户端 M1 副本编辑（2026-12-26）

StudioCore 的 `WorkflowDraft` 持有一次导入的快照。AppKit 只在拖动结束时提交父坐标系内的位置。节点名称用 `data.label`，分组用 `data.title`。历史记录只记录被编辑节点的前后状态。检查锁定状态时沿父链向上查找，父链循环、缺失或包含未知节点时禁止编辑。当前编辑范围保持节点 ID、拓扑和素材引用不变。后续增加附件或提示词编辑时，必须重新校验引用和清单。

另存时在后台对原始 JSON 对象应用名称与坐标变化，保留缺省字段、未知扩展和显式 null。ZIP 使用 `ZipCopyWriter` 按 Store 格式和 CRC-32 写出，复用已校验的清单与素材字节。输出受原解包大小上限约束。在目标目录创建临时文件，关闭后通过 `renamex_np` 的 `RENAME_EXCL` 原子提交。失败时清理临时文件并保留编辑状态。执行 `npm run native:test` 可验证编辑、撤销、保存点和往返。

### Mac 原生客户端 M1 参考图与提示词（2026-12-26）

`WorkflowImages.swift` 读取 Electron 的 `content`、`_fileIds`、`_fileKinds`、`_fileNames` 及 `_fileOrder`，同时兼容样本的 `files`。按 IO 文件顺序和 AI 的 `inputOrder` 解析直接输入。换序同步移动平行数组并保留文件 ID。暂不推断动态输入、间接端口、无稳定 ID 的旧版内容或混合媒体的编号。

`PromptBindings.swift` 使用 UTF-16 偏移量，兼容 `@imageN` 的 `offset/id` 与 `@图N` 的 `start/slotId`。按连线与文件 ID 更新 `promptRefs`、旧 `promptImageRefs` 和 `systemPromptRefs`。换序先计算所有受影响节点，全部成功后才追加一条历史。另存时复查本地素材引用集合，ZIP 清单与素材内容保持不变。核心测试入口迁至 `StudioCoreChecksRunner.swift`，运行命令仍为 `npm run native:test`。

### Mac 原生客户端 M1 模型设置与供应商连接（2026-12-26）

- `SueLrStudio/ModelSettingsView.swift` 负责连接草稿、发现列表、项目模型编辑和节点选择器。仅显式导入或手动添加会创建项目模型。`StudioCore/ModelCatalog.swift` 按连接启用状态、已恢复的密钥、项目模型配置和节点模式过滤。图片模式可选 Midjourney，选中后写入对应运行模式。
- `ModelSettingsService` 通过独立引擎的 `/api/settings/studio` 读写配置，通过 `/api/settings/test-api` 测试列表。原生会话限制列表请求同源、禁止重定向，保留后端的地址安全检查。保存密钥时先写入新的钥匙串项，配置保存后再删除旧项。设置文件仅存随机引用 `nativeKeyId`，钥匙串记录绑定连接 ID、地址和引用。
- `MacNativeStorageLayout` 对托管引擎设置 `APP_NATIVE_SESSION_KEYS=1`。引擎开启会话认证后，`POST /api/settings/session-keys` 校验全部记录再替换内存中的密钥集合。进程重启时由客户端恢复。常规 Electron 和 Web 后端不注册该路由。缺失密钥时保留项目配置并隐藏相应选项。
- `WorkflowDraft.selectModel` 将 `连接ID::模型ID`、运行模式及 `_modeModels` 作为同一步历史记录，保留其他模式的选择。切换到图片上限更低的模型时会检查现有直接输入。未知路由不会自动替换。
- `npm run native:test` 包含 `StudioCoreChecks/ModelSettingsChecks.swift`，使用临时目录、内存密钥存储、真实托管引擎和回环地址模拟供应商。覆盖认证、显式导入、设置与副本无明文密钥、重启恢复、密钥轮换及删除。

### Mac 原生客户端 M1.2–M1.7 完整闭环（2026-12-26）

- **M1.2 IO 输入与内嵌素材管理（`StudioCore/WorkflowIO.swift`、`SueLrStudio/MediaPreviewSheet.swift`）**：`WorkflowDraft` 维护内存资产表 `assetsByURL` 与缩略图缓存，支持文本输入、图片/视频/音频增删替换、排序、类型切换与 `AVKit` / ImageIO 预览。替换参考图保留稳定 `_fileId` 并支持撤销还原原图；删除被下游引用的图片先由 `downstreamReferences` 阻断并提示，确认后原子移除引用并重排后续编号；`ZipCopyWriter.writeArchive` 在素材变动时自动重建符合 Electron 契约的 `assets.json` 与 `assets/`，未变动原包时保持清单字节不变。
- **M1.3 AI 模式与模型能力（`StudioCore/AIParameterCapabilities.swift`、`SueLrStudio/AIParametersSection.swift`）**：对齐 `src/shared/workflow/image-capabilities.ts` 与 `video-capabilities.ts`，覆盖 Nano Banana 3（8K）、Seedream 5.5（2K/4K、10 图）、Seedance 1.0/2.0/2.5、Kling、Wan、Sora、Veo、Vidu、Runway、Hailuo、Luma 等模型能力。支持四模式切换与 `_modeModels` 恢复、不兼容参数检测（`incompatibleAIParameters`）及一键重置。
- **M1.4 画布拓扑编辑（`StudioCore/WorkflowCanvasEditing.swift`、`SueLrStudio/WorkflowCanvasView.swift`）**：`WorkflowDraft` 升级为全图快照历史（`nodes` + `edges` + `name`）且 `editedJSON` 对未改动节点/边与未知扩展字段仍保持无损修补。`CanvasTopologyHelper` 拦截自环、重复、分组端口、非法句柄与 DAG 环路；AppKit 画布支持新建空白流、多选框选、端口拖拽连线、网格吸附、锁定、分组（`⌥G`）、复制粘贴（`⌃C`/`⌃V`）与删除。
- **M1.5–M1.6 执行引擎与结果历史（`StudioCore/WorkflowExecution.swift`、`WorkflowResultsStore.swift`、`SueLrStudio/ResultsInspectorSection.swift`）**：`WorkflowExecutionService` 自动上传子图素材（`/api/files/upload`）、按 Electron 契约合成独立 IO 节点 `_rawContent`、流式解析 `/api/execute/:id` SSE 事件并支持单节点/全流程运行与取消；连接中断或未收到终态时仅做只读 `GET /api/execute/runs/:runId/status` 核对，绝不自动重发计费请求。`WorkflowResultsStore` 按节点维护历史版本与参数快照，支持预览、落盘保存与非破坏性复用为 IO 输入。
- **M1.7 项目持久化与恢复（`StudioCore/NativeProjectStore.swift`）**：在独立 `SueLr-Studio-Mac` 目录下管理项目快照（`workflow.zip`/`json` + `results.json` + `outputs/`）、最近项目清单、自动草稿及未确认任务标记 `ActiveRunMarker`，并支持缺失素材重连（`relinkMissingAsset`）与跨端 ZIP 导出。
- **验证覆盖**：`StudioCoreChecks` 新增 `IOEditingChecks.swift`、`AIParametersChecks.swift`、`CanvasEditingChecks.swift`、`ExecutionChecks.swift` 与 `ResultsAndProjectChecks.swift`，覆盖从双图替换/换序/选模到模拟供应商真实生成、项目重开、跨端 ZIP 回传及中途取消无重发的完整 M1 验收闭环。

### Mac 原生客户端视觉语言与原版工作流交互对齐（2026-12-26）

- **设计令牌（`SueLrStudio/NativeDesignTokens.swift`）**：对齐 Electron 版 `src/ui/theme.css`、`geometry.css` 与 `nodeModality.ts`，提供 `StudioPalette(isDark:)`（AppKit `NSColor` 与 SwiftUI `Color` 双轨映射）及共享原语 `FloatingPillSurface`、`InspectorCard`、`StatusPillBadge`，保持哑光层级（无模糊滤镜）与四模态语义色。
- **全屏画布壳层与原版浮层（`SueLrStudio/MainWorkspaceView.swift`、`CanvasOverlays.swift`、`SueLrStudioApp.swift`）**：采用 `.windowStyle(.hiddenTitleBar)` 全屏铺满画布并移除常驻左右栏，按原版空间结构排布左上角悬浮标题胶囊（内联改名 `WorkflowDraft.renameWorkflow`）+ 圆形工作流库按钮（`WorkflowLibrarySheet`）、右上角悬浮运行/停止胶囊、左侧竖向工具条、底部紧凑状态栏（动态读取 `CFBundleShortVersionString`）、双击空白呼出的居中节点选择器（`NodePickerOverlay`）、节点上方锚定浮条（`SelectedNodeActionBar`）以及默认收起的右侧滑出结果抽屉（`ResultsDrawerView`）。
- **第 1 波工作流高频能力完整收口（`StudioCore/WorkflowDraft.swift`、`StarterWorkflowCatalog.swift`、`WorkflowExecution.swift`、`NativeProjectStore.swift`、`SueLrStudio/BottomNodeStylePanel.swift`、`CanvasOverlays.swift`、`MediaPreviewSheet.swift`）**：对齐原版仅保留 `AI` 与 `IO`（+ `group`）的双节点选单；空白 AI 节点展示四模态卡片选单（`AiBlankModeMenu`），统一 IO 节点按内容自动适配。完整实现拖线空白自动建节点与多选总输出批量连线、外部节点拖入分组/释放/贴合、节点缩放、禁用、分组折叠与 5 色标记、整理布局与 8 项对齐、提示词 `@` 触发与彩色高亮、多上游连线 `inputOrder` 重排、常用词条插入、底部面板脱离为浮动窗、AI 高级图像任务与批量模式、底部多工作流标签页、10 套内置精选模板、本地项目重命名/复制/删除、`⌘K` 全局命令面板、左下角可交互 MiniMap、卡片底部耗时/预检附属条、运行前预检（`preflightValidate`）、DAG 增量缓存指纹复用（`computeNodeFingerprints` + `cachedNodeOutputs`）、三页结果抽屉（结果/日志/历史）与一键复用参数、结果大图缩放平移、滑动对比以及 Markdown 预览与代码块复制。Mac 原生版正式发版前产品版本固定回退并保持在 `2.1.14` 基线。
- **AppKit 画布交互与结果对比（`SueLrStudio/WorkflowCanvasView.swift`、`MediaPreviewSheet.swift`）**：卡片主体直接以原比例/网格呈现参考图与最新生成图像，拖动时隐藏节点浮条并显示 6px 对齐参考线，端口悬停与拖线实时调用 `CanvasTopologyHelper.validateConnection`；`ResultComparisonSheet` 提供多版本胶片条、并排对比与参数差异抽屉。

### Mac 原生快速开发热重载（`npm run native:dev`，2026-12-27）

- 新增 `scripts/dev-native-macos.mjs`（`npm run native:dev`），用于 macOS 原生开发期秒级实时预览（无需每次等待 40 秒重打 `.app` 正式包）：
  - `EngineProcess.resolveLaunchTarget` 保持「完整 `.app` 包内 `Helpers/node` + `Resources/engine/backend/server.ts` 绝对优先」，仅在脱离 `.app` 包的调试可执行文件运行且显式传入 `SUELR_NATIVE_DEV_NODE` + `SUELR_NATIVE_DEV_BACKEND` 时回退到仓库内 Node 与 `backend/server.ts`，继续沿用 `SueLr-Studio-Mac` 独立存储隔离、随机回环端口、会话令牌与父进程管道清理。
  - 监听 `native/macos/Sources/**/*.swift` 与 `Package.swift` 变动后自动触发增量 `swift build`（通常 2–4 秒），编译成功后发送 `SIGTERM` 由 `NativeAppDelegate` 自动保存未落盘草稿、关闭旧受管引擎并立即拉起新窗口；若编译失败则保留当前运行窗口等待下一次保存。监听 `backend/src/**`、`backend/server.ts` 与 `src/shared/workflow/**` 变动时免编译直接秒级重启引擎与窗口。
  - 默认设置 `SUELR_NATIVE_DEV_NO_KEYCHAIN_UI=1`（通过 `LAContext.interactionNotAllowed = true` 静默拒绝会触发系统密码弹窗的钥匙串读取），避免每次热重载弹出系统钥匙串对话框；需要联调真实钥匙串密钥时可运行 `npm run native:dev -- --allow-keychain-ui`。另支持 `--once`（单次启动不监听）与 `--build-only`（仅验证增量编译）。

### Mac 原生客户端 M2 · 图像工作室（2026-12-27）

- `MainWorkspaceView` 在主窗口内叠加 `ImageStudioSession`，用启动 ID 保留当前文档，编辑时隔离工作流快捷键和鼠标事件。`ImageStudioStageNSView` 在适配模式下随窗口变化缩放，扩图时以包含边距的完整画幅居中。
- `WorkflowDraft.addStudioEdit` 在草稿副本中建立底图 IO、AI 节点和连线，并把蒙版注册为独立的本地素材。`ModelCatalog.studioEditOptions` 只从已启用模型中筛选可传递蒙版的接口。通过预检后整组提交一次，执行时通过 `syncDraftAssets` 和 `buildPayload` 同步并重映射底图及蒙版。`StudioCoreChecks/ExecutionChecks.swift` 通过隔离引擎和本地模拟服务验证三种任务的归档重开和实际请求。
- `BottomNodeStylePanel.swift` 在 `workspaceRoot` 坐标系中记录缩略图位置，松手时通过 `handleDroppedMediaItem` 提交一次排序。独立 IO 改附件顺序，AI 和承接上游的 IO 按类型写入 `inputOrder`。解析图片引用时优先匹配槽位 ID，再兼容旧的连线 ID。执行时，后端 `collectInputs` 依据同一顺序排列素材、引用 ID 和来源信息，允许一条连线中的多张图分别排序。
- `ImageStudioView` 将合成 PNG 和目标交给 `WorkflowDraft.saveStudioImage`。写回前核对来源附件及 IO 编辑权限。另存时将新节点和图片放在同一次撤销操作中。保存成功后刷新缩略图、选中目标节点并退出工作室，失败时保留编辑现场。


- **核心文档与编解码层（`StudioCore/ImageStudioDocument.swift`）**：`ImageStudioCodec` 通过 ImageIO 校验并烘焙 `kCGImagePropertyOrientation`（1–8），保留 `premultipliedLast` Alpha 与 Display P3 / sRGB `CGColorSpace`，支持 8K（`7680×4320`）无损导入/裁剪/PNG 导出；`ImageStudioDocument` 维护有界快照撤销栈、15 种 `CGBlendMode` 图层合成、选区 Alpha 遮罩（矩形/椭圆/套索/魔棒 + 布尔运算 + Core Image 高斯羽化）、压感防抖笔刷、RDP 形状识别、`⌘T` 自由变换、局部重绘/消除黑白蒙版导出、自由扩图画布与蒙版合成，以及复用 `ZipCopyWriter`/`ZipArchiveReader` 的非破坏性 `.sstudio` 工程归档（`ImageStudioProjectCodec`）。
- **专业调色引擎（`StudioCore/ImageStudioColorEngine.swift`）**：结合 Core Image GPU 滤镜链（`CIExposureAdjust`、`CITemperatureAndTint`、`CIHighlightShadowAdjust`、`CIColorControls`、`CIVibrance`、`CIUnsharpMask`、`CISharpenLuminance`、`CIBloom`、移轴景深 `CIBlendWithMask`、`CIVignette`、胶片颗粒与 `CIColorCubeWithColorSpace` 3D `.cube` LUT）与精确像素管线（色阶、Fritsch-Carlson 单调三次样条四通道曲线、三色轮、8 色域 HSL、Reinhard Lab 参考图仿色、直方图与溢色警告）；自定义调色预设保存在独立目录 `SueLr-Studio-Mac/config/color-presets.json`。
- **原生界面与工作流联动（`SueLrStudio/ImageStudioCanvasView.swift`、`ImageStudioColorPanel.swift`、`ImageStudioView.swift`）**：AppKit `ImageStudioStageNSView` 承担画布渲染、实时笔触/图形/选区/裁剪/变换/四边扩图手柄拖拽及原图对比视图；工作流画布通过 `NodeQuickActionBar`、`BottomNodeStylePanel`、`NodeImageWorkspaceSheet` 与 `⇧⌘E` 菜单全面打通单图编辑、专业调色、空 IO「绘制草图」、多选「图层融合」以及局部重绘/智能消除/自由扩图自动派生 `IO → AI` 并执行链路。`StudioCoreChecks/ImageStudioChecks.swift` 覆盖 4K/8K EXIF/Alpha/P3、15 混合模式、选区裁剪、3D LUT、Lab 仿色、蒙版坐标对齐与 `.sstudio` 往返校验。

#### M0–M2 复查后的原生兼容和持久化

- `EngineProcess` 仅对包外调试进程启用开发路径回退。`MacNativeStorageLayout` 从 Electron 的启动配置探测旧库位置，并从应用偏好中恢复启用的原生库。原生端通过 `APP_CONFIG_DIR` 为子进程指定同一活动根目录。自定义库通过标记文件识别，目录断开时引擎和原生项目写入都会报告不可用。网页启动时仅当工作区仍处于原有状态才自动打开第一个远程项目。
- `NativeLibraryTransfer` 在目的地旁暂存文件并独占发布目录，检查嵌套路径和符号链接。迁移原生库前先保存草稿并停止引擎。复制 Electron 库时，保留工作流和后端数据，通过素材 URL 还原可读取的上传与生成文件，再写入原生项目。仅在新引擎握手和模型列表读取成功后更新当前存储偏好，原生库副本中的连接使用独立钥匙串条目。包含缺失素材的本地项目快照用 JSON 和单独素材清单保存，便携 ZIP 继续校验完整素材清单。
- `ExecutionPayloadBuilder` 与 `WorkflowUpstreamResolver` 通过同一投影图处理旧分组和禁用节点透传。执行投影保留旧数据，在请求中为统一 IO/AI 节点转换旧端口名，并兼容历史 `proj_` 排序键。指定目标时，诊断与传输限于实际执行的子图。
- 执行状态接口保留已完成节点的输出，运行历史列表省略完整产物内容。界面可在 SSE 中断后轮询、恢复遗漏的节点结果和定位失败。任务标识、缓存、运行记录和恢复草稿按标签管理。`NativeProjectStore` 先写完整暂存目录再替换恢复快照，普通退出保留未另存的生成结果。
- `.sstudio` 格式第 2 版记录 LUT、仿色、选区和其他调色状态，并兼容第 1 版。工作室回填合成图时，在隔离的本机存储中按新附件 URL 关联工程。工作流的 JSON/便携 ZIP 仍使用原有媒体引用。OpenAI 兼容 multipart 路由将黑白不透明蒙版转换为以透明区域表示编辑范围的 PNG，已有透明蒙版保留原有 alpha。
- `NativeAssetLibraryPanel` 使用受管引擎的资产索引与上传接口。拖放只向 AppKit 画布传递当前工作流绑定的一次性标识，素材内容仍由受管引擎读取。画布根据落点决定新建、追加或连线，`WorkflowDraft` 将整批变更写成一次撤销。`WorkflowStoryBible` 将设定卡写入工作流元数据，将选中的上下文写入 AI 节点数据。`StructuredTextPreview` 从同一文本源呈现 JSON 或表格，静态 HTML/SVG 使用禁用脚本与外部资源访问的 `WKWebView`。
