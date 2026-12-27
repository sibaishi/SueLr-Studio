# SueLr Studio User Guide

> Current product baseline: 2026-12-20.

## Overview

SueLr Studio is a local-first multimodal studio centered on the workflow workspace:

- `Workflow`: build node-based automation flows on a canvas and run them locally
- `Settings`: configure provider connections, project models, appearance, network behavior, diagnostics, and storage

The app is split into:

- Frontend: `http://localhost:5173`
- Backend API: `http://127.0.0.1:3001`

Current product status:

- Image, video, chat, and Midjourney generation are routed through enabled project models
- The workflow canvas and workflow library are the primary product surfaces

## 图像与文本拓展功能（双节点全面分型体系）

画布保持 `IO` + `AI` 双节点极简新建入口（加分组 `Group`），同时在节点内部按 **`文本 / 图像 / 视频 / 音频`** 四种类型全面区分视觉形态、控制台与专属工具：

- **节点卡片与分型机制**：
  - **`IO` 节点（首次输入自动定型）**：空白态提供轻量输入区，首次输入文字/导入文档/抓取网页自动定型为「文本」，放入图片/绘制草图自动定型为「图片」（单图全幅画框展示、多图自动切为图集网格），放入视频/音频自动定型为「视频 / 音频」并移除无关文本框；一次拖入混合类型文件时自动按类型分流聚合；旧版混合节点保持兼容并支持一键按类型拆分。
  - **`AI` 节点（主动选型与四模态独立控制台）**：空白新建后在下方控制台通过独立类型菜单选择「文本对话 / 图像生成 / 视频生成 / 语音合成」（Midjourney 归入图像生成），模型列表仅展示当前模态已启用模型，后续可通过控制台或右键随时切换并保留各自模型记忆；节点卡片顶部常驻模态色标、图标与状态徽标。
  - **自动化优先的输出流转**：`AI` 节点多图/批量产出默认全部自动流向下游，保障全图一键运行不断流；在卡片内勾选单张或多张结果时，可临时收窄为仅向后续节点传递已选项，并支持一键恢复「全部」或拆出为独立图片节点。
- **对象快捷栏与大图预览**：选中单个图片节点即可直接在画布快捷栏使用「调色 / 重绘 / 扩图」进入图像工作室，或一键派生「放大 / 抠图」下游节点；双击大图预览同样提供完整增强与切拼·控制图提取工具。多选节点继续提供「拼图 / 图层融合 / 合并文本 / 引用到 AI」，单选文本/音视频提供「展开分镜 / 拆分节点 / 音视频转文字」。
- **专业图像画板工作室**：作为 `局部重绘 / 智能消除 / 自由扩图` 与 `专业调色 / 绘制合成` 的统一主入口，支持「保存并应用」「存为新节点」或直接「派生 AI 节点并执行」；由画板派生的蒙版/扩图节点在画布与控制台保留状态徽章并可一键回到画板重新编辑。
- **文本与联网面板能力**：所有 `AI` 节点均内置 `✨` 提示词工具箱（润色扩写 / 专业英译 / 专业中译 / 镜头感增强 / 精简提炼、提示词变体与词库）；文本对话节点支持全模型 `🌐 联网搜索`、场景预设和 `@` 引用；文本 `IO` 节点专注写作、文档解析（PDF/Word/CSV/TXT/MD）与网页正文抓取。

## 生图等待和断线处理

生图时，工作室会在支持 HTTP/2 的连接上每 20 秒发送一次心跳。心跳不提交生成任务。运行日志中的「生图连接」记录实际协议、请求体发送耗时和等待响应头的时间。发送完成仅代表本机已发出请求。

大图生成和接收分开计时。设置中的「图像响应头超时（毫秒）」控制从发起请求到收到响应头的时间。新连接默认为 1200000 毫秒（20 分钟），已有连接沿用保存的值。收到响应头后，每次收到数据都会重新计算等待时间。连续 5 分钟没有数据时会停止接收，若连接设置更短则使用该值。单次请求总时限为 20 分钟，等待上限设得更长时按更长的值执行。

例如，原来设置为 300000 毫秒的连接，在第 162 秒开始收到图片时，可以继续下载到第 300 秒以后。若上游返回图片链接，原图下载会单独计时，等待响应或连续无数据的上限均为 60 秒。

如果连接中断但已收到完整图片，工作室会尝试校验并保留图片，继续执行后续节点。如果提示「未收到 HTTP 响应」，请先核对渠道的任务和扣费记录。工作室不会因这类断线或普通 502 错误自动重发。同步接口没有返回图片或可查询的任务标识时，本地运行 ID 无法用于向渠道补取图片。

## Seedream 5.5 图片接口

在工作室设置中启用接入 Seedream 5.5 中转的连接，并将 `seedream-5.5` 配置为图片模型。

工作流中，在「比例」选择画面比例，在「格式」选择 1.5K（默认）、2K 或 4K。旧工作流如显示「请重选档位」，请选择上述档位之一。手填宽高只用于换算比例，重新选择比例会清空手填宽高。工作流日志会列出请求档位、比例和实际像素尺寸。尺寸警告仅供核对，系统保留上游原图和原始格式，不会自动放大、裁切或重新提交请求。

使用 `POST /api/images/seedream-5.5`，可用 `configId` 选择连接，省略时使用当前连接。

- 文生图提交 JSON，例如 `{"model":"seedream-5.5","prompt":"海边日落","size":"4K","ratio":"16:9"}`。
- 图生图提交 multipart/form-data。使用相同的模型、提示词和比例字段，并通过 `image` 或 `image[]` 上传 1 至 10 张 PNG、JPEG 或 WebP，每张最多 20 MiB。
- `size` 可选 `1.5K`（默认）、`2K` 或 `4K`。`ratio` 和 `aspect_ratio` 二选一，支持 `auto`、`1:1`、`16:9`、`9:16`、`4:3`、`3:4`、`3:2`、`2:3`。接口省略比例时为 `1:1`。兼容旧写法 `"size":"2048x1152"`，此时仅换算比例，使用默认档位，不能再传比例字段。
- 提示词最多 4000 个字符，每次生成一张图。归档后的访问路径通过 `data.images[0]` 返回。默认还返回 `data.b64_json`，指定 `response_format: "url"` 时返回归档路径。

## Canvas Appearance

2026-12-03 更新。画布上的节点、分组、工具栏、菜单、侧栏和弹窗都使用随深浅主题切换的实色底板。弹窗内层通过不同色阶区分内容。背景模糊、折射和色散全局关闭，圆角、轮廓和状态提示仍可见。执行／停止按钮使用蓝色／红色实底。

Updated 2026-11-22: dark and light themes share the same canvas control geometry and floating-surface layout. The title, workflow-library entry, tool rail, minimap, execution controls, document bar, and results panel use theme-specific surface colors, borders, shadows, and control feedback. Light mode also has a softer mouse glow and minimap mask (as noted in the 2026-12-03 update above, execution controls now use solid blue/red fills).

Canvas layout follows a 4px step, preferring 12px rhythm where practical: 24px outer insets, 36px standard controls, 32px compact controls, and 24px panel radii. Tool and document containers use 8px padding; a 36px control therefore fits a 52px container. Hairline borders, typography, and optical drawing details are exceptions. Selected toggles and pending-save actions have a tinted background; disabled controls have no hover response. Existing workflow commands and shortcuts are unchanged.

Document labels now expose separate keyboard-focusable buttons for switching and closing; Tab moves between them and Enter or Space activates each action. Unsaved and running states are also included in accessible document names.

For development review, `/?view=canvas-components` opens one interactive example canvas. Select and drag AI/IO nodes, edit a containing group, use the minimap and inspect the selected node’s editor. The header switches dark/light themes while retaining the same example state. The optional inspector changes content types and execution/input states. All examples stay local and do not run models or modify project documents.

Node cards now share dark/light shell colours, port styling and status badges while keeping their existing content layouts. Running, success, failure and warning feedback use theme-specific colours. Selection, locking and disabling remain separate from execution results; disabled nodes and reduced-motion settings do not play the running pulse. AI/IO floating titles can also be focused with Tab and activated with Enter or Space to rename.

Corrected 2026-11-22: the development catalogue uses the current AI/IO floating action bar, centred side ports and external status badges, plus the current group title, locking and expand/collapse controls. It does not list the old generic-node structure as a current node. Preview actions use local state and do not run models or modify documents; AI/IO examples show the shared empty content frame; model execution and file operations are demonstrated separately from these isolated previews.

Updated 2026-11-22: AI prompts (including system prompts and speech text) and IO text editing use the same text composer, with 12px padding, 16px corners and the existing neutral focus indication. AI and IO share content frames, empty states, text/image previews and native audio/video controls. Text and image previews can be opened with Enter/Space when focused, as well as double-click. The catalogue includes editable, read-only, disabled and invalid input examples plus content-type previews; its examples do not update project data.

## 工作室组件演示

开发模式下可访问 `/?view=studio-components`，查看通用表单、滑杆、文本编辑与预览、搜索、反馈和弹窗在深浅主题下的效果。输入、搜索与选择只作用于当前示例。可从该页进入画布组件库。双击演示图片的「输出预览」，再点击「画板」，可操作工具和图层菜单。画板保存只更新演示预览。工作流库可搜索、复制和管理示例记录，导入导出显示正式弹窗，操作只影响演示数据。

## Install

### Environment

- Node.js `>= 22.12.0`

### Dependencies

Run these commands in the repository root:

```bash
npm install
npm run install:all
```

What they do:

- `npm install`: installs frontend and repo-level tooling
- `npm run install:all`: installs backend dependencies under `backend/`

If PowerShell blocks `npm.ps1`, use:

```bash
cmd /c npm install
cmd /c npm run install:all
```

## Start The App

Start the app with the one-click launcher:

```bash
npm start
```

On Windows, double-click `start.bat` or run it from Command Prompt. On macOS or Linux, run `./start.sh`.

What the launcher does:

- checks Node.js `>= 22.12.0`
- installs missing root and backend dependencies
- starts backend first, then frontend
- picks the next available port if the default port is already occupied
- writes logs to `.run-logs/`
- opens the frontend in your default browser

For manual development, start both frontend and backend together:

```bash
npm run dev
```

Start only the frontend:

```bash
npm run dev:frontend
```

If you start only the frontend, make sure the Vite `/api` proxy still points to the backend you actually have running. When the backend is not on the default `http://localhost:3001`, set `VITE_DEV_PROXY_TARGET` before starting the frontend.

Start only the backend:

```bash
npm run dev:backend
```

Local-web variant:

```bash
npm.cmd run dev:local-web
```

- starts backend in `local-web` runtime mode
- starts Vite for browser-based local development
- opens the app in your default browser

Build local-web assets:

```bash
npm.cmd run build:local-web
```

Run the production-style local-web launcher:

```bash
npm.cmd run start:local-web
```

- builds frontend assets if needed
- serves `dist/` through the backend using `APP_FRONTEND_DIST`
- opens the browser against the backend-hosted app
- uses the same config-dir storage resolver as the desktop variant

Desktop variant:

```bash
npm run electron:dist
```

- builds the portable desktop package
- the desktop app is single-window by design
- launching the packaged app a second time should focus the existing window instead of opening a second main window

关闭最后一个窗口会退出桌面应用。

桌面版会尝试发送工作流完成或失败的系统通知，点击通知可聚焦窗口。macOS 版需要已签名的应用及系统通知权限；未签名的本地构建可能无法显示通知。通知不可用不影响工作流结果，可在画布运行记录中查看。

Default local addresses:

- Frontend: `http://localhost:5173`
- Backend health check: `http://127.0.0.1:3001/api/health`

## Main User Flows

### 1. First-time setup

On first launch, the onboarding page only saves connection info and discovers remote models. It does not auto-enable those models for Workflow use.

After onboarding, open `Settings` and complete this order:

1. `Connection`
   - Fill in `Base URL`
   - Fill in `API Key`
   - Adjust provider auth mode only if your upstream requires it
   - Under `Provider 适配`, set the video endpoint when the upstream is Ark-compatible (`/contents/generations/tasks`) or uses a custom asynchronous task path; the default `/v1/video/generations` covers OpenAI-style video endpoints
   - Run connection test and model discovery
   - Multiple connection configurations may be enabled at the same time
2. `Models`
   - Open `待导入` to browse discoveries by channel and type, select models across types, and import them into the project model library
   - Browse by channel and type, then select a model to open its type and endpoint settings
   - Mark each model with the right capability type: `chat`, `image`, `video`, or `midjourney`
   - Use batch management to select models across types and enable, disable, remove, or configure the selection
   - In batch configuration, choose which model type and endpoint fields to update. Fields set to keep their current value retain each model’s configuration where applicable.
   - Use the connection selector to switch which connection you are managing
3. `Defaults`
   - Choose light, dark, or system theme. The browser tab icon and the running desktop app icon follow the resolved theme.
   - Optionally set an external data path
   - If you changed the external data path, click `Restart Backend` after saving

Important rule:

- discovered models are not the same as enabled project models
- product model pickers only show models that you explicitly imported and enabled in `Settings -> Models`

### 2. Use Workflow

`Workflow` is the canvas-based automation studio.

Main areas:

- top toolbar: workflow identity and document actions
- floating toolbar: add nodes, open settings, adjust theme
- center canvas: nodes and edges
- right results panel: outputs, logs, preflight issues
- bottom node parameter panel: shown when exactly one `AI` or `IO` node is selected
- bottom status bar: graph and execution summary
- workflow library: card grid with workflow covers and management actions

首次打开空工作流库时，会预置 10 个面向电商设计师、短剧导演与艺术家的实用工作流模板。打开模板后，替换左侧 IO 的示例素材（或上传参考图），并在每个 AI 节点选用已启用的项目模型。运行后，可从右侧 IO 和「结果与经过」查看产物。

| 适用角色 | 工作流 | 输入与产物 | 所需模型 |
| --- | --- | --- | --- |
| 电商设计师 | 电商主图双版出图 | 填写商品与投放简报，提炼统一视觉方向，并行生成 1:1 店铺主图、9:16 社媒封面和卖点标题文案。 | 对话模型、文生图模型 |
| 电商设计师 | 商品棚拍精修验收 | 上传商品原图并填写棚拍与保留要求，完成商业棚拍精修，并对照原图输出上架验收报告。 | 支持参考图的图像模型、能读取图片的对话模型 |
| 电商设计师 | 模特换装与多视角 | 上传模特原图与服装单品图，生成自然虚拟换装上身主图，并自动衍生正/侧/背四视角穿搭展示图。 | 支持多参考图的图像模型 |
| 电商设计师 | 详情页抠图与分层 | 上传商品原图，并行输出透明底免抠商品图、3 层可编辑 RGBA 分层素材与 2x 忠实超清大图。 | 支持参考图的图像模型 |
| 短剧导演 | 短剧分镜脚本拆解 | 输入单集剧情梗概，并行拆解角色场景设定与爽点节奏，汇编成带标准 `shots` JSON 的 6 镜竖屏分镜脚本（支持画布一键展开）。 | 对话模型 |
| 短剧导演 | 短剧主角定妆试镜 | 输入角色小传，生成电影级主角定妆照，并行产出角色三视图设定与 2×2 多机位电影试镜图。 | 对话模型、图像模型 |
| 短剧导演 | 短剧首尾帧与配音 | 输入单镜剧情、运镜与台词，生成首帧与连贯尾帧关键图，通过首尾帧模式合成动态镜头，并同步输出台词配音试听。 | 对话模型、图像模型、视频模型、语音合成模型 |
| 艺术家 | 风格反推系列创作 | 上传风格参考图并填写新创作主题，先反推笔触与色彩基因，再扩写 4 幅系列提示词并通过批量矩阵并发出图。 | 能读取图片的对话模型、文生图模型 |
| 艺术家 | 电影布光情绪探索 | 上传原画或摄影底图，同构图并行生成伦勃朗戏剧光、黄金时刻暖逆光与双色霓虹三种光影情绪方案。 | 支持参考图的图像模型 |
| 艺术家 | 概念原画精修评图 | 输入世界观构思，生成 16:9 概念原画初稿，并行完成 2x 创意细节放大与主美评图及修订版提示词。 | 对话模型（建议支持看图）、图像模型 |

已有库中的旧模板（含早期 `aiV3` 与后续 `ai` 版本）只在内容与原始内置版本完全一致时自动更新。修改过的旧模板、删除记录和用户自定义工作流会完整保留。

Typical flow:

1. Open `Workflow`
2. Add nodes from the floating toolbar, or double-click blank canvas space to open the centered node picker
3. Connect them on the canvas
4. Edit node parameters
5. Save the workflow
6. Click `Execute`
7. Read outputs and logs in the results panel

The node parameter panel docks at the bottom center. Drag its top edge to change the docked height. The **脱离为浮动窗口** button is on the right of the panel's top row, alongside any attachment controls. Each undock opens the panel in the center of the visible canvas and enlarges it where space allows. Drag the top strip to move the floating window or drag any edge or corner to resize it. Click **停靠到画布底部** in the same row to dock it again. The floating window stays usable together with the results panel. Deselecting the node hides the panel; reselecting a node in the same floating session brings the panel back at its current position and size. Reloading the page returns the panel to the docked state.

To use a hand-drawn reference, click **绘制草图** on an empty IO node with no incoming connection. Choose a canvas ratio preset or enter a custom width and height (64–2048 px per side), then click **应用尺寸**. Resizing keeps the drawing centered and scales it down proportionally if needed. You can undo or redo a size change. Pressure-sensitive pens vary the brush width as you draw when the device supplies pressure to the app. Draw on the white canvas and click **保存到 IO 节点** to upload the PNG at the applied size. Connect that IO node and a prompt to an image generation node with a model that accepts reference images.

AI 和 IO 节点中的图片会按原比例完整显示，长宽比不同时会留边。双击图片可打开大图。大图预览支持滚轮和顶部 **放大预览**、**缩小预览** 按钮。放大后可拖动图片查看局部，点击缩放百分比可恢复适应窗口。百分比以适应窗口时的显示大小为基准。

从 IO 或 AI 节点打开大图后，在底部选择 **调色**、**修图**、**AI 增强** 或 **切拼·提取**。单图操作使用当前显示的图片，图层融合与多图拼图使用预览中的多张图片。选择 AI 增强项目会打开设置，可选择模型、填写提示词并调整对应参数。点击 **开始执行** 后才会创建并运行 AI 节点，取消可返回大图。画布多选的虚拟换装与人物换脸也在确认设置后执行。Mac 原生版同样支持在画布上直接双击 AI/IO 节点卡片（或点击节点上方快捷条的「全屏工作区」按钮）打开对应的大图工作室（含 8× 缩放平移、滑动/并排对比、AI 增强与 2×2/3×3 切图、拼图、五类控制图提取）或全屏文本/Markdown 工作区（含编辑/分屏/预览、目录大纲、`⌘F` 查找与 AI 优化提示词），IO 文本节点也支持一键「抓取网页」正文。

有两张或更多图片时，点击 **对比** 会打开当前图和下一张图。用 **选 A** 或 **选 B** 指定要替换的一侧，再点击缩略图；选择另一侧正在使用的图片会交换 A/B。可以切换 **滑动** 和 **并排**，两张图同步缩放和平移。滑动模式放大后，拖动分割线调整显示范围，拖动画面平移。聚焦分割线后，也可用方向键移动，按 Home 或 End 查看单侧。点击 **退出对比** 或按 Esc 返回单图预览。

打开 IO 节点图片预览中的 **画板**，右侧 **画布属性** 的 **画布大小** 可设置宽高、比例和九宫格锚点。扩大画布会露出透明区域，缩小画布只裁掉显示范围，图层原像素可通过重新调整画布找回。图片画板的尺寸设置范围为每边 64–8192 px，总像素上限为 3200 万。图片超出限制时，可以展开「尺寸限制」查看原图尺寸和上限。草图为白底，默认使用居中锚点。

图片尺寸在画板中调整。**图像大小** 会重采样整份图像，并按新尺寸缩放所有图层的位置和像素。**图层大小** 按实际像素范围缩放当前图层，保留该范围的左上位置和整张画布尺寸。两项都默认保持宽高比例，可以解除比例锁定，也都可以撤销。

右侧 **图层** 面板从上到下显示合成顺序。点击名称或缩略图选中图层，双击名称或按 `F2` 重命名；拖动图层行可以排序。眼睛和锁图标分别控制显隐和锁定。面板底部可新建、导入和删除图层，右上角菜单提供复制、清空、排序和自由变换。可为每层设置不透明度和混合模式。

选中可见且未锁定的图层后，按 **Ctrl / ⌘ + T** 或点击左侧 **自由变换**。拖框内移动，拖边或角点缩放，拖框上方的圆点旋转；按住 Shift 拖角点保持比例，旋转时按住 Shift 按 15° 吸附。顶部也可输入位置、宽高和角度。按 Enter 应用，Esc 取消；应用后可撤销。

用 **矩形选区**（M）或 **椭圆选区**（Shift + M）拖出范围。按住 Shift 拖出正方形或正圆，拖动选区内部可移动边界。画笔、橡皮和清除像素都受选区限制；也可把选区复制为新图层，或按选区外框裁切画布。Ctrl / ⌘ + A 全选，Ctrl / ⌘ + D 或 Esc 取消选区。按住空格拖动可临时平移，滚轮可缩放。笔刷、橡皮、选区和平移都可以从画布周围的工作区起手。

用 **套索选区**（L）沿任意轮廓拖画，松开鼠标后自动闭合。套索可以限制画笔、橡皮和清除像素的范围，也可以复制为新图层或按外框裁切画布。

矩形、椭圆和套索共用顶部的 **选区模式**。选择「添加」「减去」或「相交」，再拖出一个选区，就能与现有选区合并。**羽化** 以像素为单位，应用到下一次绘制的选区。绘制、擦除、填充、清除和复制都会保留羽化边缘的透明过渡。

画笔和橡皮的 **防抖** 滑杆默认设为 25，可在 0–100 间调整。调高会减少手抖造成的细碎变化，笔尖跟随会更慢。设为 0 可关闭防抖，数位笔仍可使用压感。

用 **形状** 工具拖出直线、箭头、矩形、圆角矩形、椭圆或正多边形。按住 Shift 可约束比例或方向。松手后可拖动预览框及控制点，也可输入位置、尺寸、角度和描边等参数。**手绘识形** 独立使用，松手后尝试规整线条或轮廓。识别不确定时可保留手绘，也可切换成规则形状。按 Enter 应用，Esc 取消。应用后的像素遵循选区与羽化，可撤销。

用 **纯色填充**（Shift + G）选择颜色，再点击工作区或顶部的填充按钮。用 **渐变填充**（G）设置起始、结束颜色，拖出一条线来控制线性渐变的方向和长度，松开应用。填充写入当前可见且未锁定的图层，有选区时只填充选区内的画布部分，否则填充整个画布。两种操作都可撤销。

选中图层后，在图层菜单中点 **导出图层到当前 IO 节点**。它会把该层作为透明 PNG 追加到当前节点，保留画布尺寸、图层位置和不透明度。选择 **导出图层到当前 IO 节点（裁紧）** 可去掉图层四周完全透明的留白，包含画布边界外的图层像素。两种方式都只导出当前图层，画板会继续打开。

打开画板、大图或文本弹窗时，键盘、点击和滚动都由最上层弹窗处理，背景画布的发光效果也不会跟随鼠标。按 Tab 在弹窗内切换焦点，关闭后可继续使用工作流快捷键。

保存输出合成 PNG，同时画板会自动将图层工程非破坏性地保存到当前浏览器的 IndexedDB；再次打开同一素材编辑时可恢复原有独立图层。画板新增支持：

- **吸管工具（`I`）**：在画布上实时采样像素颜色并应用到当前画笔/填充颜色。
- **文字工具（`T`）**：在画布上直接放置并编辑文字图层。
- **画笔不透明度与快捷调径**：顶部选项栏支持独立调节画笔不透明度，按 `[` / `]` 可快速缩小或放大画笔/橡皮尺寸。
- **蒙版导出**：可将当前选区或绘制内容导出为局部重绘蒙版（`inpainting-mask.png`），直接用于图生图蒙版编辑。

提示词通过工作流中的 **AI** 节点填写。

Workflow management:

- `New` starts a local draft. Save it before relying on it as a reusable workflow.
- `Save` writes the current workflow to the backend workflow store. The toolbar shows whether the canvas is still a local draft, has unsaved changes, is saving, or was saved recently.
- `Duplicate` creates a copy of the current workflow and opens the copy.
- `Delete` asks for confirmation and explains whether the current item is a saved workflow or only a local draft.
- `Import` reports migrations, warnings, ignored fields, and ID conflicts. Conflict handling can generate a new ID, preserve the imported ID, or overwrite the existing workflow when that mode is selected.

Execution behavior:

- `Execute` starts a backend workflow run and streams progress to the canvas.
- **DAG 增量缓存**：重复执行或仅执行下游节点时，引擎会复用未改动上游节点的有效缓存输出（`cachedNodeOutputs`），跳过重复计费与耗时计算。
- **AI 节点直接执行与多图／版本管理**：点击 AI 节点上的执行按钮可直接运行至该节点；单节点多次生成或多图产出时，可直接在节点卡片内浏览多图网格，并通过右上角版本胶囊（`v1` / `v2` …，自动上限保留最近 5 个版本）回看并切换当前生效版本，支持删除当前版本或一键清除其他历史版本（仅保留当前生效版本）。AI 节点生成的媒体文件均持久化保存，在后续重复运行、撤销/重做及刷新页面后仍可稳定回看；若底层文件被手动移除，节点会显示缺失提示并支持一键移除该失效版本。
- `Stop` is the explicit way to cancel a running workflow.
- Closing the browser tab, refreshing the page, or losing the streaming connection does not by itself cancel the backend run. The app can recover run status by polling after reconnecting.
- If a run finishes while the stream is disconnected, the latest terminal status is still available from the run-status endpoint for recovery.

The former `文本拆分`, `图像拆分`, `文本逐项`, and `图像逐项` node types are no longer supported. Workflows containing those historical node types are reported as incompatible instead of being silently converted.

The node picker lists `IO` and `AI` directly. IO accepts text, images, files, and upstream values. Canvas groups use a translucent frame when expanded and a compact card when collapsed. Connect directly to nodes inside expanded groups. Cross-group connections reach the card boundary when collapsed and reconnect visually to their nodes when expanded. Opening an older workflow converts connected group ports into direct node connections.

Old workflows open with retired prompt-helper and material-processing nodes removed, along with their connected edges. Reconnect the remaining nodes as needed. Saved files are updated when the workflow is saved.

`AI` behavior:

Workflows saved with the older `aiV3` type still open and run. Saving them again writes the current `ai` type.

- chat models return text
- image models return normalized local image outputs. The compact toolbar at the lower right of the image prompt shows the current model, aspect ratio, dimensions, and format. Choose an API channel, then a model type in the next column to see its enabled models. Search filters the same menu. Click an aspect ratio or file format to apply it, or leave either dimension blank for automatic sizing.
- video models may submit and poll asynchronous generation tasks
- Midjourney models use the dedicated asynchronous service path
- remote image URLs are downloaded and materialized before final workflow output where required

Workflow node organization notes:

- image generation and video generation are both standard AI nodes in the workflow canvas
- each workflow node is maintained as an isolated definition internally, which helps future fixes land without changing the canvas behavior you already see
- this internal organization does not change existing workflow JSON shape, node types, or normal editor usage

Workflow groups:

- group selected nodes when a canvas area becomes too crowded
- collapse a group to keep the canvas readable while preserving the internal nodes
- connect directly to nodes inside expanded groups; collapsed groups display cross-group edges at the card boundary and reconnect visually when expanded (older workflows with group ports are migrated automatically)
- ungroup when you need to return the child nodes to the main canvas

Canvas interaction notes:

- double-click blank canvas space to open the centered `New Node` panel
- right-click blank canvas space to open the lightweight action menu, including `新建 IO 节点`, `新建 AI 节点`, `粘贴节点`, `自动整理布局`, and `适应视图`
- right-click selected nodes to open node or multi-node actions
- use `Alt+G` to create a group from the current node selection
- use `Ctrl+Shift+Enter` to start workflow execution from the keyboard
- use `Ctrl+C` to copy selected nodes or groups
- use `Ctrl+V` to paste near the current mouse position on the canvas
- use `Ctrl+S` to save
- use `Ctrl+W` to close the active workflow tab
- use `Ctrl+Shift+T` to reopen the most recently closed tab
- use `Ctrl+Tab` / `Ctrl+Shift+Tab` to cycle workflow tabs
- use `Ctrl+B` / `Cmd+B` to disable or enable selected nodes（禁用/启用选中节点）
- use `Ctrl+P` / `Cmd+P` to toggle the right workspace drawer（打开/收起右侧「结果与资产」双标签抽屉）
- use `Ctrl+K` / `Cmd+K` to open the Spotlight command palette（全局命令面板，支持搜索新建节点、整理画布、切换面板或快速打开已保存工作流）
- use `Ctrl+J` / `Cmd+J` to open the inline Arc command bar（弧光画布快捷指令栏，配合 Ghost Diff 预览确认画布变更方案）
- press `?` to open the keyboard shortcut & gesture cheat sheet（快捷键与画布手势速查）

Connection appearance (Bézier vs. smooth-step) and **触控板平移模式（Trackpad Pan Mode）** can be switched in `Settings -> Defaults`; preferences are persisted locally so laptop trackpad users can pan smoothly with two-finger scrolling and pinch to zoom.

### 3. Persist Outputs with IO Nodes

Outputs produced by upstream `AI` nodes are automatically materialized and saved into the local generated outputs directory when connected to a downstream `IO` node (the former standalone `Save File` node has been retired and replaced by `IO`).

### 4. External data path

By default, runtime data does not need to live inside the repo itself.

Default app data root:

- Windows: `%APPDATA%\\SueLr-Studio`
- macOS: `~/Library/Application Support/SueLr-Studio`
- Linux: `${XDG_CONFIG_HOME:-~/.config}/SueLr-Studio`

You can override that from `Settings -> Defaults`.

Runtime-specific behavior:

- in `desktop` and `local-web`, the settings modal can offer local path selection and backend restart when the runtime exposes those capabilities

What gets stored there:

- workflows
- uploaded files
- generated files
- logs
- memories
- runtime settings

Generated media is organized under the app data root:

- `files/generated/images/`: raw image-generation outputs from workflow image generation
- `files/generated/videos/`: raw synchronous or downloaded video-generation outputs from tool/workflow execution
- `files/generated/assistant-images/`: legacy assistant gallery compatibility assets
- `files/generated/assistant-videos/`: legacy assistant video gallery compatibility assets

All generated files are still served through `/api/outputs/...` or `/api/assistant/files/...`, so display and reuse flows keep using local URLs rather than absolute filesystem paths.



If `APP_CONFIG_DIR` is set in the environment, it overrides the in-app storage path setting.

### 5. Restart backend from Settings

`Settings -> Defaults` includes a `Restart Backend` button.

This is mainly used after changing storage-root-related settings.

In `local-web`, this button is still valid because the backend is running on the same local machine as the browser UI.


Safety rule:

- if the project is currently busy with chat, image generation, workflow execution, or other running tasks, restart is blocked and the UI asks you to try again later

## Troubleshooting

### Frontend does not load

Check:

- the terminal running `npm start`, `start.bat`, or `start.sh` is still open
- the frontend URL printed by the launcher
- the backend health URL printed by the launcher
- the latest `.run-logs/frontend-local-web-dev-*.log` and `.run-logs/backend-local-web-dev-*.log`

### Settings saved but external path did not take effect

That is expected until backend restart.

Do this:

1. save the path in `Settings -> Defaults`
2. click `Restart Backend`
3. wait for backend to come back

### API connects but models do not show up where you need them

Discovery alone is not enough.

You must:

1. discover models in `Settings -> Connection`
2. import them in `Settings -> Models`
3. mark capability type correctly

### Chinese text or file names look garbled

The project now includes an explicit encoding check for common regressions.

If you are validating a local build or reviewing a text-handling change, run:

```bash
npm run check:encoding
```

## 在提示词里引用上游素材

将上游节点连到 AI 节点，在系统提示词、生成提示词或合成文本里输入 `@` 或 `＠`。可以按节点名、文件名或类型搜索，用方向键选择，按 Enter 或 Tab 插入，按 Esc 关闭。也可以直接点击输入框上方带编号的附件，或粘贴包含引用标记的文字。

| 输入位置 | 可引用的素材 | 示例 |
| --- | --- | --- |
| 文本模式的系统提示词 | 文本、图片 | 按 @text1 的要求检查 @image1 中的包装文案 |
| 图像提示词 | 文本、图片。Midjourney 仅支持文本引用 | 给 @image1 的人物换上 @image2 的服装，场景按 @text1 描述 |
| 视频提示词 | 文本和当前模型支持的图片、视频、音频 | 按 @text1 的分镜展示 @image1 的产品，参考 @video1 的运镜和 @audio1 的节奏 |
| 语音合成文本 | 文本 | 欢迎收听，今天的内容是 @text1 |

多选文本节点后点击「引用到 AI」，新建的 AI 节点会在系统提示词中按从上到下的顺序插入文本标签。

每类素材分别从 1 编号。同一项可以多次引用。悬停查看文本、图片或播放音视频，点击标签可更换素材，在标签后按退格键整枚删除。拖动附件组或调整文件顺序后，标签跟随原素材更新编号。删除来源、断开连线或切换到不支持该素材的模型后，失效标签会变红，需要替换或删除才能运行。

运行时，文本标签会展开为上游实际内容。系统提示词中已引用的文本不会再自动追加一次，其余上游文本仍作为用户输入。生成提示词或合成文本中一旦显式引用了文本，只会按你写的内容拼接。旧的 `{{1}}`、`{{节点名}}` 写法仍可使用，系统提示词也支持。

媒体标签会按实际发送顺序转成参考图、视频或音频编号。单图视频和首尾帧模式沿用首帧、尾帧名称。连接上游 AI 的多项输出时，标签指向该输出口本次选中的第一项。其他已连接媒体仍按模型规则发送。

## 本地访问与工作流恢复

Local-Web 的 API 仅在本机回环地址监听。工作流库遇到损坏的 JSON 文件时仍会列出其他工作流，原文件会保留在工作流目录，可从备份恢复。

AI 能力节点的文本、图像、视频和 Midjourney 模式使用统一的参数菜单。菜单贴着触发按钮展开，优先向下，空间不足时使用较宽裕的一侧，长菜单可在画布内滚动。视频菜单提供模型、时长、画面比例和分辨率，取值按所选模型收敛（依据方舟「创建视频生成任务」文档）：Seedance 2.5 提供 4–30 秒或自动时长、480P/720P/1080P/4K，参考图最多 30 张、参考视频 10 个、参考音频 10 段；2.5-flash 只提供 480P/720P，参考图 10 张、参考视频 5 个、参考音频 5 段。Seedance 2.0 提供 4–15 秒或自动时长、480P/720P/1080P/4K，参考图最多 9 张、参考视频 3 个、参考音频 3 段；2.0-fast 与 2.0-mini 只提供 480P/720P。Seedance 1.0 只提供 5/10 秒，其中 lite 为 480P/720P、pro 为 720P/1080P、pro-fast 为 720P，且没有首尾帧、参考音频和生成音频。方舟接口没有随机种子和镜头固定参数，因此「更多」中只提供首尾帧、水印和生成音频。切换模型时，当前不支持的时长、比例、分辨率和首尾帧会自动恢复为默认值。

首帧、首尾帧与全模态参考是三种互斥场景：连接单张图片时默认作为首帧；开启首尾帧需要连接至少 2 张图片，前两张分别作为首帧和尾帧，此时不能再同时连接参考图、参考视频或参考音频；连接多张图片时按全模态参考发送。Seedance 2.5 的首帧/首尾帧任务固定使用自适应比例，此时比例选项不会生效。方舟兼容接口会自动识别，也可以在连接的「Provider 适配 → 视频接口」中填写自定义任务路径。图像输出档位在图像模式的「格式」菜单设置，大多数模型最高 4K；Nano Banana 3 额外提供 8K 档位（Gemini generateContent 的 `imageConfig.imageSize` 会写为 `8K`），切换模型时会自动回落到该模型支持的档位。旧工作流保存的有效图像档位仍可读取。图片结果上的深色标签显示原图的像素宽高。

首尾帧模式的生成记录会按发送顺序保留首帧和尾帧。图片读取失败或首尾帧不足两张时，工作流会在提交前停止。请检查图片是否已上传，或在「更多」中关闭首尾帧后再执行单图或纯文字任务。

视频节点会区分任务提交、查询和结果下载。供应商返回相对文件地址时，工作流会下载视频后再交给 IO 节点播放和保存；下载会直接写入生成目录，不再经过 base64 中转。视频与音频输入按连接顺序取用，数量上限由所选模型决定。Seedance 2.5 系列要求参考音频单段 2–30 秒、合计不超过 30 秒；Seedance 2.0 系列要求单段 2–15 秒、合计不超过 15 秒；Seedance 1.0 不接受参考音频。异步任务最长等待 20 分钟，轮询期间节点保留供应商上次返回的百分比。在工作流中手动停止时，仍在排队的异步视频任务会尽力请求供应商取消；供应商不支持取消时任务可能继续运行。文件链接失效或响应内容无效时，节点会报告结果阶段的错误。结果卡显示时长、比例和分辨率，右上角可直接下载。

### 文字转语音

在「设置 → 项目模型」中导入或添加支持语音合成的模型，类型选「音频」，接口选「语音合成」或填写兼容接口的自定义路径，再启用模型。在 AI 能力节点打开「模型 → 渠道 → 音频」选择该模型。有可用音频模型的渠道才会显示「音频」分类。从上游传入文本或在面板输入合成文本。音色留空时使用 `alloy`，也可填写供应商支持的音色标识。连接下游 IO 节点可播放并保存 MP3。

图生图默认在发送前优化内联参考图。PNG、JPEG 和 WebP 静态图会等比例缩放，长边最多 2048 像素，编码前单张最多 6 MiB，合计最多 12 MiB。需要进一步减小时会压缩发送副本，透明区域会保留。原素材、画布引用和出图档位保持原样。超过上限且无法优化时，节点会在提交前提示。运行记录包含发生优化的图片编号、尺寸和体积。普通连线和 `@image` 使用同一规则。

可在「设置 → 连接 → Provider 适配」关闭当前连接的「参考图自动优化」，发送原始参考图。带蒙版的编辑、视频输入和由供应商读取的外部图片链接沿用原有处理。

## 资产库

点击画布左侧工具栏的侧栏按钮（或按 `Ctrl+P` / `Cmd+P`）打开右侧「结果与资产」统一抽屉，切换到「资产」标签即可浏览最近资产并直接拖放到画布（拖到空白处新建 IO，拖到 IO 追加，拖到 AI 自动连线）；点击抽屉顶部的「打开资产库」按钮（或通过 `Ctrl+K` 命令面板）可展开全屏资产库。上传素材和历史生成结果会自动汇总，生成结果不受当前会话限制。支持：

- 点击“导入素材”或把图片、视频、音频拖到资产库。导入成功后会重置筛选，回到最近更新的第一页。已有选材清单会保留，清单为空时选中最后成功导入的素材。
- 搜索名称、原始名称、分类、标签，按类型、来源、分类或收藏筛选。点击“重置筛选”恢复默认排序和分组。
- 选择卡片后预览图片、视频和音频；修改显示名称、自定义分类和逗号分隔的标签（最多 20 个，每个最多 40 字符）。
- 点击星标收藏。切换素材或筛选时，正在编辑的名称、分类和标签会暂存在本次打开的资产库中。点击“保存整理信息”保存，或点击“撤销编辑”还原。关闭时如有未保存的整理信息，系统会提醒你。整理信息保存在本机数据目录，重启后保留。
- 「新建节点」在当前视口创建 IO 节点，直接引用已有媒体文件，不重复上传。文本和 JSON 生成结果可读入文本输入（最大 2 MB）；其他文件可下载。
- 资产按文件修改时间倒序排列，每页 48 个。运行完成后自动刷新，也可手动刷新。

修改显示名称不会重命名原文件或改变现有工作流引用。资产库展示的是本机现存文件；从数据目录手动删除文件后，对应资产及工作流引用将不可用。

资产库顶部可搜索、按类型筛选、排序和分组。左侧可组合筛选收藏、来源与自定义分类，点击已选条件可取消。搜索使用当前位置和类型筛选，点击「搜索全部素材」可扩大范围。清空关键词回到搜索前的位置。「后退」和「前进」恢复该次浏览的筛选、排序、页码及滚动位置。右侧显示预览和整理表单，两侧均可用顶栏按钮收起或展开。窄窗默认收起详情或侧边栏。

- 网格底部的滑杆调整缩略图大小。网格／列表和缩略图大小会记住。图片加载失败时可点重试图标。列表可点击名称、修改时间、大小列头排序。修改时间支持切换升序和降序。
- 单击选择一项。按住 ⌘（Windows 和 Linux 用 Ctrl）点击可逐项增减，Shift 点击可连续选择和缩短区间。也可点「多选」进入逐项勾选模式。从素材区空白、两侧留白或未选中的素材上拖动可框选，按住 Shift、⌘ 或 Ctrl 可追加到已有选择。点击空白处取消本页选择。素材按钮上按 ⌘/Ctrl+A 全选本页，入口剩余名额不足时保留原选择。管理资产时，翻页或改变筛选、排序、分组会清除选择。
- 在素材上按方向键移动。多选时方向键只移动焦点。按空格快速查看，左右键比较本页素材，选中多项时可从已选项按选择顺序比较。再按空格或 Esc 返回。音视频控件获得焦点后使用播放器自身按键。文本和 JSON 超过 2 MB 时请下载查看。
- 管理资产时双击图片或点击详情中的图片打开大图。右键或点击「更多操作」可以快速查看、新建节点、显示详情或下载。右键已选项保留整组，右键其他项改为只选该项。点击「从资产库移除」并确认只从库中移除条目，保留原文件和已有画布引用。

卡片上的数字表示选取顺序。点击「回填到同一个新 IO」可将所选素材一次加入一个新节点，媒体按选取顺序排列，文本按选取顺序分行合并；画布当前已选中可编辑 IO 节点时，还可点击「回填到当前 IO」将所选素材一次性追加到该节点。管理资产时，把本页选中的卡片拖到侧栏已有分类，可将这批资产归入该分类，同时保留原文件、名称和标签。

- 单击选中素材后，按 Return／Enter 可直接编辑显示名称。也可在素材卡片或列表行上按 F2，或右键选择「重命名」。按 Return／Enter 或点击勾号保存，按 Esc 取消。
- 多选后在右侧勾选「修改标签」，可选择「追加标签」或「替换标签」。追加会保留已有标签并去重。任意一项追加后超过 20 个标签时，整批修改保持原样，可调整后重试。替换时留空会清除标签。
- 筛选或排序后点「保存当前搜索」并命名。以后从侧栏的「常用搜索」重新应用关键词、筛选、排序和分组，从第一页开始浏览。常用搜索保存在当前浏览器或桌面客户端，侧栏可移除。

工作流库与设置弹窗共用遮罩、固定尺寸外壳和面板材质，标题、搜索和工作流浏览区分别显示为独立面板。搜索结果和空状态不会改变弹窗尺寸；卡片仍支持打开、重命名、复制和删除。

画布左上角和工作流库卡片中的长名称会以省略号截断。将鼠标悬停在名称上可查看全名，卡片上的「当前」和「已打开」标签保持单行显示。

设置、资产库和工作流库的标题区采用“小标识、主标题、说明”的统一层级。设置标题旁的装饰图标已移除；侧栏模块图标保留。设置说明在桌面宽度下完整显示为一行，空间不足时自然换行，当前配置及状态位于右侧。

## 模型原生联网

在「设置 → 模型库 → 已入库」中打开对话模型的配置，开启「原生联网」。聊天可使用配置渠道的 Responses API 搜索能力，并在回答中显示 API 返回的来源。工作流还需要在对话节点开启「联网搜索」。节点关闭时会执行普通对话；节点开启但模型关闭时，运行会报错并提示到模型库开启。开启前请确认渠道和模型支持 `web_search`。现有模型默认关闭，可逐个开启。

## 首次运行、运行历史和迁移

- 点击「执行」后，画布会先检查 AI 节点的连接、模型配置以及内置模板中需要上传参考图的起始 IO 节点（如「商品棚拍精修验收」「模特换装与多视角」「详情页抠图与分层」「风格反推系列创作」「电影布光情绪探索」）。展开结果栏中的校验提示，可选择对应节点，或直接打开「连接」「模型」设置。发现的模型仍需手动导入并启用。连接成功但服务未返回模型列表时，可手动添加模型。设置的「已填写连接信息」表示连接字段已填写，可在「连接」中测试供应商。
- 运行时，节点在进度条上方左侧显示当前阶段，右侧显示已用时间。有真实进度时，百分比或批量项数会居中显示在进度条下方。「结果与经过」会显示当前运行的节点和已完成的步数。部分节点失败时，面板会列出成功、失败和未完成的步数。
- 「结果与经过 → 历史」按当前工作流显示最近 30 次运行。新记录会保存到本地数据目录，包含状态、耗时、节点错误、起始 IO 的文本摘要和文件链接，以及已保存的产物。后端重启后，正在运行的记录会标记为中断。临时素材随原有清理规则过期。
- 视频结果下载遇到可重试错误时，应用会重试取回。视频结果右上角的下载按钮可保存当前产物。对于可查询的异步任务，如果自动取回仍失败，可在运行历史中点击「取回视频」，使用原连接查询原任务，视频成功保存后可从该记录下载。供应商必须仍保留任务结果。原工作流的下游节点不会自动重新运行。
- 导出含本地素材的工作流时，会列出依赖文件，可选择「连同素材导出（ZIP）」或「仅导出工作流（JSON）」。如果工作流还引用临时结果或不支持打包的文件，导出面板会列出原因。导入 ZIP 会复制媒体到当前数据目录并更新引用。工作流包支持上传接口可接受的图片、视频和音频，压缩包体积上限为 500 MB。普通 JSON 仍可导入，缺失的本地引用会列在导入提示中。
- 资产库多选后可将本页选中的文件下载为 ZIP。先在画布选中一个未锁定、没有上游输入的 IO，资产详情会提供「替换所选节点内容」。确认替换会清除该节点原有的文字和附件。要保留原内容，请从 IO 的「添加文件」入口追加。

## 弧光

点击画布左侧胶囊工具栏上方的弧线图标，在右侧打开弧光。切换结果栏时保留对话和草稿。发送后，消息和附件立即进入对话，处理状态显示在消息下方。停止或失败后可以把原消息恢复到输入框。使用已配置的对话模型进行创意讨论，发送时携带最多最近十轮对话，较大的附件会缩短随请求发送的历史范围。标题栏的「对话列表」可以切换历史会话，点击「新会话」会另开一段对话。会话和附件保存在当前浏览器，刷新后可以继续。切换会话时会停止正在生成的回复。对话列表每行右侧的删除按钮可移除该会话的消息、附件记录和草稿。删除当前会话后会切换到另一段会话，删除最后一段会打开空白会话。

弧光回复中的 Markdown 标题、列表、表格和引用会直接排版。代码块默认软换行，可关闭换行后横向滚动。「复制代码」保留原有缩进和换行。Markdown 文档块可切换预览和原文，并单独复制或下载。以 Markdown 标题开头的回复也可以整条复制原文或下载为 .md。

每条消息可添加最多四个附件。纯文本提供文件开头，图片以缩放后的图像发送，视频提供三个带时间标记的静帧。图片和视频分析需要所选对话模型支持图像输入。图像和视频模型菜单用于直接发起文生图与文生视频方案（见下方生成说明）。

技能可以从内置列表启用、从 Markdown 导入，或从弧光回复中保存。导入和保存的技能存放在当前浏览器。「技能」面板支持查看、编辑、删除或导出为 SKILL.md。启用的技能正文随对话请求发送给所选模型，每条消息最多启用 12 项。

需要复盘时，直接发送问题。弧光会收到当前流程结构、可用的运行状态与日志摘要，以及最近一次匹配运行的记录。可读取的本地产物可附带图像或视频静帧供评审。开启画布引用时，每次发送都会重新读取当前画布。关闭画布关联或切换画布后，弧光仍会延续当前会话的问答。历史画布快照与自动附带的产物会从后续请求中移除。消息下方显示引用的画布名称，完整运行 ID 可以在结果栏的「历史」中展开对应记录并复制。

可以请弧光添加 IO 或 AI 节点、修改节点名称与文本，或连接这些节点。除了右侧对话栏，也可以在画布上按 `Ctrl+J` / `Cmd+J` 唤出**弧光画布快捷指令栏**直接下达修改或创作意图。弧光回复支持流式逐字输出与阶段状态提示；提出画布修改方案时，画布底部会展示 **Ghost Diff** 变更摘要浮层（列出新增/修改/删除节点与连线数量），先检查方案再点「应用到画布」或「确认并运行」。新 AI 节点使用弧光菜单中选定的对应模型。方案应用到提出时的画布，可用画布撤销操作回退。完成后可在画布上检查，也可让弧光提出运行方案。

弧光默认随每条消息读取发送时的当前画布，可用输入区的画布图标关闭。开关按会话保存，聊天历史只在同一会话内使用。它也可以提出移动、删除、启用或禁用节点、断开连线，以及运行工作流的方案。在结果栏点击「让弧光诊断」会把错误填入输入框，检查后再发送。包含运行的方案需要点击「应用并运行」，会使用画布现有的执行入口。清空画布和删除节点的影响会显示在确认按钮旁。

弧光也可以配置现有 AI 节点，包括模型与模式、提示词、画面比例、尺寸、生成数量、图像格式、视频时长、语音及对话联网开关。模型必须已在工作室启用。应用前可在方案中展开查看具体参数。

弧光支持清空画布。确认清空后会移除全部节点和连线，删除分组会同时删除组内节点。方案遇到锁定节点时会整批拒绝。

在弧光的模型菜单选好图像或视频模型后，可以说「直接生成一张 16:9 的咖啡广告图」。弧光会在对话里展示生成方案。点「确认生成」后，结果直接显示在该条消息下方。当前支持文生图和文生视频。「停止等待生成」会取消本地请求；视频任务在供应商支持时会同时尝试取消远端任务，不支持时供应商已接收的任务可能继续运行。

双击弧光对话中的附件或生成结果可以打开大窗预览，也可使用「查看」按钮。图片支持缩放，文本窗口显示完整正文，浏览器支持的视频、音频与 PDF 可在预览窗口查看。其他格式提供下载入口。音频、PDF 和其他未解析的附件仅在本地查看，对话模型只收到文件名。

空白 IO 节点中的「添加文件」与「绘制草图」并排。IO、弧光附件和画板图层的添加入口可选择从资产库或本地添加。在资产库单击可选中，空格预览。单选时双击或在卡片上按 Enter 可直接添加。从 IO 和弧光选材时，可跨页、跨筛选累计所选素材，在「已选素材」中预览、上移、下移或移除。点击「追加到当前 IO」或「添加到弧光」按清单顺序添加。若所选素材已从库中移除或源文件已不存在，清单会标出不可用的条目，移除后可重试。IO 每次最多选择 48 项，弧光每条消息最多 4 个附件。画板一次只能添加一张图片。

在画布上直接拖动 IO 节点里的图片缩略图，放到同一节点的另一张图上即可调整顺序。悬停图片或用 Tab 聚焦时，可点右上角的 × 移除图片。把缩略图拖到画布空白处，会在松手位置新建一个 IO 节点：本节点的图片会移入新节点，上游传入的图片会作为独立引用加入新节点。

也可以把图片拖到另一个可编辑的 IO 节点。放在目标缩略图上会插到它前面，放在节点空白处会追加到末尾。上游传入的图片仍以独立引用加入目标节点，保留原连线。

画板默认开启「智能对齐」。自由变换时移动或缩放图层、创建或移动矩形与椭圆选区、绘制和调整形状，都可使用智能参考线。靠近画板或可见图层的边缘与中心时会自动吸附。拖动时按住 Alt（macOS 上为 Option）可临时跳过吸附，也可在工具栏关闭「智能对齐」。

弧光 Skills 支持导入单个 Markdown 或 ZIP 技能包。可查看包内参考资料、模板和脚本，或导出完整 ZIP。默认启用「按任务自动选用」，也可以手动勾选。弧光先看技能名称和描述，再按需读取正文与文本参考资料。回复会标出本轮使用的技能。包内脚本可查看和导出，暂未接入执行。

弧光、IO 节点和 AI 能力节点共用输入区样式，编辑时以中性色边框提示焦点。多行文字在输入框内滚动。

弧光的独立圆形按钮位于画布左侧胶囊工具栏上方。默认停靠在右侧，与结果栏互斥。点标题栏的「脱离为浮动窗口」后，可拖动标题栏移动，拖动任一边或角改变宽高，并可与结果栏同时使用。点击画布不会关闭浮窗，可用右上角关闭按钮收起，或点「停靠到右侧」恢复。


### 画布共用菜单与参数控件

新建节点、从端口拖出后选择节点、画布空白处与节点上的右键菜单使用同一套深浅主题、悬停、禁用和键盘焦点样式。菜单可用 Tab 切换选项，按 Enter 或空格确认，按 Escape 关闭。

模型菜单、参数选项和文件来源选项使用统一的菜单控件，深浅主题均提供选中、禁用和键盘焦点提示。参数触发按钮为 28px，选项和输入框最小高度为 32px，布局使用 4px 步进。模型仍按「渠道 → 类型 → 模型」选择，也可搜索；只有在设置中启用的模型才会出现。参数浮层可按 Escape 关闭并回到原按钮。

开发模式的 `/?view=canvas-components` 新增「共用菜单与参数控件」，可在两种主题下操作演示模型、搜索、参数和文件来源选项，也可模拟没有已启用模型。演示不调用模型、不打开文件选择器，也不修改工作流或模型设置。


组件展示页按「节点」与「分组」组织。节点模块先显示 AI / IO 完整实例和状态开关，展开「组成部分」后可检查输入、内容预览及菜单参数；分组在独立模块中检查标题、选中、锁定和折叠。深浅主题使用相同层级，演示数据彼此独立。

节点「组成部分」中增加共用附件示例，可拖动两个文本分组验证排序，检查图片和音视频占位以及附件移除、恢复。AI 和 IO 的上游附件统一使用同一套外观；上传文件保留完整文件名供悬停查看，移除按钮支持键盘操作。演示操作不会修改工作流数据。

更新于 2026-11-22（替代上文分区展示说明）：组件库现在是一张完整的虚拟画布，不再分别排列节点、分组及组成部分。点击 AI / IO 节点后，下方显示对应的附件、文本编辑和参数面板；右侧「检查组件」可切换空白、文本、图片、音视频控件及执行状态。分组支持拖动、改名、锁定和折叠，节点和小地图共用真实视口；双击图片或文本可打开预览。顶部切换深浅模式会保留当前示例状态，也可收起检查面板或重置示例。执行、保存、文件来源和模型菜单均为本地演示，不会请求模型、读取用户文件或保存项目。


更新于 2026-11-22：演示画板现在沿用真实画布布局：左上角标题、顶部中央工作流库入口、左侧居中的竖向工具栏、左下角小地图、底部文档与操作栏、底部中央节点编辑面板、右下角执行按钮组。顶部右侧的「组件库」工具仅用于切换主题、检查与重置；检查面板默认收起，展开后浮在画布上，不会压缩或重排画布。未接入的工作流库、资产和设置入口只显示演示反馈，可在检查面板查看；它们不会打开实际业务页面或读取项目数据。

更新于 2026-11-23：工作流库已接入正式组件，使用独立的示例记录。导入导出也打开正式弹窗。资产库使用同一个正式界面和本地示例素材，可筛选、收藏、预览并回填演示画布。设置入口也会打开正式界面，连接测试、模型导入、目录和主题操作只影响演示。


更新于 2026-11-22（结果栏与弧光）：两者统一使用侧栏容器、卡片、按钮、空白态和深浅主题状态色，布局沿用 4px 步进及 12px 间距基准。结果栏保留结果、记录、历史，以及复制、预览、视频取回和文本回填操作；弧光保留原有模型、技能、附件、会话及停靠／浮动操作。

演示画板的左侧入口现在可以打开结果栏与弧光；在「检查组件」中切换侧栏和有内容、空白、处理中、错误状态。结果栏可查看演示记录和历史，弧光可检查消息、Markdown、方案、输入区及浮动布局。演示操作不会发送消息、调用模型、恢复视频、修改真实画布或保存会话。设置、资产库、工作流库及其他弹窗将在后续统一。


更新于 2026-11-22（结果的生成信息）：工作流 AI 节点生成并经 IO 保存的新结果，会在同一张结果卡片内显示「使用提示词」「使用参考」「使用参数」。提示词复制当次实际发送的正文；参数以中文名称展示，点击「复用参数」应用到唯一选中的 AI 节点，没有选中 AI 时新建节点，不修改提示词和参考，不自动执行。模型必须已在设置中启用；多个 AI 被选中或目标锁定时会提示处理。参考以缩略图或媒体控件显示，点击「添加到画布」将当次参考加入新的 IO 节点；原始素材需仍可访问。参数复用与参考回填是两个独立操作，不自动连线。

生成记录随结果保存在本地，修改原节点不会改写旧结果的信息。没有生成记录的旧文件会显示「此结果未记录生成信息」，不会用当前画布信息补齐；弧光直接生成及视频失败后的恢复文件目前也不补造记录。演示画板共用正式结果详情组件，复用与回填按钮只显示演示反馈，不修改实际画布。

更新于 2026-12-12（工作流媒体）：运行中的大图预览从本地文件加载。生成记录和参考回填保存原图的文件地址，打开旧结果时会自动整理曾经嵌在记录里的素材。已有相同原图时复用原文件，回填的顺序和蒙版用途会保留。

### 多选连线与生成信息（2026-11-23）

- 框选或按住 Shift / Command / Ctrl 选中两个及以上未锁定节点后，统一显示带留白的选中框，框右侧垂直居中显示圆形总输出端口。拖动该端口到目标输入，可将选中的节点一起连接到目标；已有连线保留，相同连线不会重复添加。分组外壳不作为输出来源，自连、成环、锁定节点及不兼容目标不可连接。拖到画布空白处会弹出兼容的新建节点菜单，选择后创建节点并连接全部来源。总输出是临时控件，不会保存为工作流节点。
- 结果面板的“生成信息”默认折叠，展开后可以复制使用提示词、复用参数和回填参考素材。收起后仅保留结果与展开入口。
- 资产库中的生成结果也会显示相同的生成信息和操作；旧结果没有记录时会明确提示。记录来自当次生成，不会从当前节点配置推测补写。
- 资产库支持网格／列表，以及按类型、来源、分类、日期分组；支持最近更新、最早更新、名称顺序、文件从大到小排序。分组后在组内排序，并在全库筛选、排序后分页，每页最多 48 个资产；分组可能跨页延续。
- 普通设置入口默认打开“总览”；结果诊断中的连接／模型快捷入口仍打开对应模块。
- 启动页采用专属主视觉与产品字标；首次引导使用工作室标识、素材—模型—作品流程和深浅主题。首次引导只发现模型，需要在设置中主动导入、启用后才可用于创作。
- `?view=studio-components` 可预览启动页和首次引导；`?view=canvas-components` 可检查多选端口、结果信息和资产库，演示使用隔离数据。

### 启动页主视觉（2026-11-23）

启动页采用蓝色曲面交汇的专属主视觉，画面中央仅展示一行产品名称和实际版本号。工作室就绪后自动退出。深浅主题保持同一品牌画面。工作室组件库中的“预览启动页”复用真实启动组件，按 Escape 关闭。


### 2026-11-24：2.0.0 版本

启动页、画布状态栏和后端状态接口的产品版本统一为 `2.0.0`，后续随产品版本同步更新。


### 界面尺度与连续曲率圆角（2026-12-02）

工作流、节点、弧光、设置与资源面板统一采用 4px 基础步进，12、24、36、48px 为主要间距层级，4、8px 用于细节留白。按钮、卡片、浮层和弹窗按用途使用统一圆角；支持的桌面与浏览器环境展示连续曲率轮廓，玻璃底板、高光与内容裁切跟随同一轮廓。圆形按钮、胶囊控件保留原有形状；旧浏览器显示普通圆角。此调整不改变工作流快捷键、连线与绘图内容。

### 画布整理与多选对齐（2026-12-20）

- 点击左侧悬浮工具栏的「整理布局」可打开轻量浮层，按需选择 **标准流程**、**紧凑流程** 或 **规整网格**，并记住上次使用的布局偏好与「整理后居中视图」开关。
- 仅选中单个普通节点或未选中节点时，整理布局默认作用于整张画布；多选两个及以上节点时，可在浮层或节点右键菜单中切换整理所选节点／全部画布，并使用 8 项快捷对齐与等距分布操作。
- 流程排版会自动将辅助输入节点贴靠到其下游消费列、对多对一／一对多链路做上下游垂直重心居中、读取真实渲染尺寸避让重叠，并将未连线的孤立节点按模态自动收拢至主流程下方的紧凑网格区。

### 节点组升级（2026-12-20）

- 支持在空白画布右键「新建节点组」直接创建空白分区框，也继续支持 `Alt+G` 框选建组。
- 将外部节点直接拖到未折叠、未锁定的节点组内，边框会高亮提示「松手加入此组」，松手自动归入该组（支持 `Ctrl+Z` 撤回）；组内子节点移动始终限制在组安全区以内，不会意外撑大组框，需要移出时可通过右键「从组释放」操作。
- 单击普通节点或节点组显示操作栏。悬停不会切换操作栏，拖动时暂时隐藏，点击空白处收起。多选时只显示一条批量操作栏，可统一禁用、锁定或复制。
- 选中靠近组标题的子节点时，操作栏优先显示在节点下方。下方被参数面板遮挡或超出画布时，空间允许就移到组框上方，方便操作组标题和折叠按钮。
- 节点组默认与普通节点使用相同的深浅主题底色。点击操作栏的色点可选用五种标记色，或选择「默认」恢复主题底色。选中展开的节点组还可以整理组内节点、贴合内容尺寸。
- 点击组标题右侧的箭头折叠或展开。折叠后只保留一行，显示组名、节点数量和当前运行或锁定状态。将鼠标移到节点数量上可查看各类节点的数量。

### 文本大屏查看与编辑升级（2026-12-20）

- IO 文本节点、AI 回复、结果面板文本文件以及长文本/附件的全屏弹窗已统一升级为支持 **Markdown（GFM）** 的文本工作区。
- **查看端**支持在「预览 / 原文」之间一键切换：预览态自动渲染标题层级、表格（支持一键复制表格）、任务列表、GitHub 风格提示块（`[!NOTE]` / `[!TIP]` / `[!WARNING]` 等）、安全外链与图片；代码块支持多语言语法高亮、行号/自动换行切换、一键复制与按扩展名下载，且 `HTML`、`SVG`、`JSON`（可折叠树形视图）、`CSV/TSV`（表格视图）和嵌套 `Markdown` 代码块支持直接切换「预览 / 源码」。当 AI 直接返回完整 JSON / HTML / SVG 原文时也会自动识别并提供对应预览。
- **编辑端**支持「编辑 / 分屏 / 预览」三种视图（宽屏默认分屏实时预览，并带滚动联动），配备 Markdown 快捷格式工具栏与常用快捷键（`Ctrl/Cmd+B` 加粗、`Ctrl/Cmd+I` 斜体、`Ctrl/Cmd+K` 链接、`Ctrl/Cmd+F` 文本内查找）。
- 顶部与底栏同时提供目录大纲跳转、居中/宽屏阅读切换、字号缩放、一键复制、按检测格式导出文件（`.md` / `.json` / `.html` / `.svg` / `.txt`）以及字符/行数/段落/代码块与阅读时长统计。

### 桌面客户端应用内一键更新（2026-12-20）

- 桌面客户端启动后会自动在后台静默检查 GitHub Releases 最新版本；也可随时通过顶部菜单「检查更新…」或「设置 → 总览 → 应用更新」手动检查。
- 发现新版本时，画布底部版本号胶囊会高亮显示新版本提示，点击可直达更新卡片查看更新说明与进度。
- 点击「更新并重启」后，客户端会复用当前工作室的出站代理配置下载适配本机平台与 CPU 架构的安装包，并在存在 `SHA256SUMS.txt` 时完成 SHA-256 完整性校验，随后自动优雅停止本地服务、替换程序并重新启动：
  - **macOS**：支持位于「应用程序」等可写目录下的 `.app` 自动解压替换（不依赖付费签名证书）；若直接从挂载的 `.dmg` 或系统隔离路径运行，会提示先拖入「应用程序」或前往 Release 页面手动更新。
  - **Windows**：支持单文件便携版（`SueLr-Studio.exe`）自动原地替换并重启。
  - **Linux**：支持 `AppImage` 自动原地替换并重启；`.deb` 安装形态可点击「前往下载」获取新安装包覆盖升级。

### Mac 原生客户端（开发预览）

在 Mac 原生窗口按 ⌘O 打开 JSON 或便携 ZIP。首次显示会把节点缩放到画布内。双指平移或捏合，单击节点可查看附件顺序与提示词引用。解压时可取消，失败或取消会保留上一次成功打开的内容。重新打开同一项目会刷新缩略图。若提示节点 ID 重复，请先在来源项目修复再导入。

导入预览会读取所选工作流和素材。用 `⌘S` 可以将副本存入原生工作流库。首次启动或打开工作流库时，如果发现 Electron 项目目录，可点「导入旧工作流…」选择文件。原生端会尝试读取原来的自定义工作目录。应用包中的「检查引擎连接」会启动使用独立数据目录的本地服务。

打开的工作流是内存副本。拖动节点或分组可以调整布局，右侧「重命名」可更改名称。锁定的节点、锁定分组内的节点和未支持的节点仅可查看。按 ⌘Z 撤销，按 ⇧⌘Z 重做。一次连续拖动算一步。

按 `⇧⌘S` 另存为新文件。JSON 包含工作流结构和引用，便携 ZIP 可携带已引用且能读取的素材。节点的其他历史版本和图像工作室分层工程存于本机。跨设备需要携带某个历史结果时，先将它用作 IO 输入再导出。要携带图层时，单独保存 `.sstudio` 文件。原生端按标签页保存恢复草稿，关闭或退出前会检查该标签或所有标签的未保存修改。

#### Mac 版调整参考图和提示词

1. 选中提供图片的 IO 节点，在右侧「附件顺序」中用上下箭头换序。画布上的缩略图和下游提示词会一起更新。例如将第一张图移到第二位，原先指向它的 `@image1` 会变为 `@image2`。左侧「原包素材清单」保留导入时的打包顺序。
2. 选中 AI 节点，点提示词旁的「编辑」。可以修改多行文字，点击图片在光标处插入引用，或替换选中的文字。点「应用」提交整次修改，点「取消」放弃。按 ⌘Z 可以撤销一次完整换序或编辑。
3. 按 ⇧⌘S 另存 ZIP，回到 Electron 导入副本，即可核对参考图与提示词。

本轮支持有稳定文件标识、直接连到图片生成或对话节点的纯图片输入。分组中转、混合媒体、动态输出和超出模型图片数量限制的输入暂不能安全排序。锁定关联节点或引用失效时，换序不会生效。对失效引用，可先删除标签并应用，再重新插入需要的图片。

#### Mac 版连接供应商和选择模型

1. 在工具栏点「模型设置」或按 ⌘,。编辑默认连接或点「添加连接」，填写名称、服务地址和 API 密钥。若服务需要 X-API-Key、自定义请求头或其他模型列表路径，展开「认证与模型列表接口」。接口路径以单个 `/` 开头。
2. 点「测试连接并获取模型」。这一步只读取兼容 OpenAI 格式的模型列表，不会启用模型，也不验证生成权限。在「发现模型」中按 ID 搜索，点「导入并启用」。供应商没有列表接口时，可以直接在「项目模型」中填写模型 ID、选择类型，再点「添加并启用」。
3. 在「项目模型」核对类型和接口。需要时可更改接口类别或指定相对路径。点「保存连接」或按 ⌘S 保存当前连接，再点「完成」。连接和模型都已启用且密钥可读取时，该模型才会出现在选择器里。
4. 选中 AI 节点，在右侧选择符合当前模式的模型。模型名称旁会标出供应商。按 ⌘Z 撤销选模，按 ⇧⌘S 另存工作流副本。遇到原模型未匹配的提示时，可保留原标识，也可以手动改选。另一台设备或 Electron 中的连接标识可能不同，导入后请重新核对。

对话模型可以在「项目模型」打开「使用模型原生联网」。运行时还需开启对话节点的「联网」选项。开启前请确认该渠道支持 Responses API 搜索。

原生版单独管理连接，密钥保存在本机钥匙串。修改服务地址后需重新输入或移除原密钥。停用连接会保留密钥，删除连接时会一并移除。钥匙串不可用时，请确认访问权限后点「重新加载」。

#### Mac 版完整 M1 能力（IO 输入、AI 参数、画布编辑、执行、结果与项目恢复）

- **IO 输入（M1.2）**：选中未连上游的 IO 节点，可切换「文本 / 图片 / 视频 / 音频」类型；支持直接编辑文本、拖入文件、点击添加文件或粘贴剪贴板图片，对素材执行预览、替换、上下换序与删除。替换参考图可撤销恢复原图；删除被下游 AI 提示词引用的图片时会明确提示关联节点，确认后同步清理引用并支持一键撤销。
- **AI 模式与能力参数（M1.3）**：支持在对话、图片、视频和音频模式间切换，自动记忆各模式已选模型（`_modeModels`）；按所选模型能力动态展示比例、分辨率、生成数量、输出格式、视频时长、首尾帧、水印、原生音频或音色选项；切换模型后若有不兼容参数会明确提示并支持一键重置。
- **画布拓扑编辑（M1.4）**：按 ⌘N 新建空白流程，使用工具栏添加 IO/AI 节点，拖拽右侧端口连接下游节点，拦截自环、重复、分组直连与循环依赖。支持框选、网格吸附、节点锁定、⌥G 分组/解组、⌃C / ⌃V 复制粘贴、Delete 删除及完整拓扑撤销重做。
- **工作流执行与结果（M1.5 & M1.6）**：按 ⌃⇧⏎ 运行全流程或在检查器中「运行至此」执行单节点子图，实时显示进度、流式输出与失败节点定位；运行中可取消，断网或结果未确认时保留任务标识并禁止自动重发，支持手动「核对任务状态」与「手动重试」。节点完成后可在检查器预览文本/图片/视频/音频、查看本次参数、切换历史版本、保存到本地，或将任意历史版本「用作输入」且保留原版本可查。
- **项目保存、自动草稿与跨端导出（M1.7）**：按 ⌘S 保存为本地独立项目（持久化工作流、素材与生成产物），左侧提供最近项目列表；编辑和运行过程自动保存草稿与任务标记，异常退出重启后可恢复草稿并核对中断任务状态；缺失素材支持点击「重新关联素材…」补齐；通过「导出 → 导出便携 ZIP 给 Electron…」可无损保留素材、连线、引用与未知字段交回 Electron。
- **回收运行结果**。执行断线后，结果抽屉可核对任务并接回已完成的产物。引擎重启后仍无法确认的任务，需要明确核对或确认结束后才能再次运行。「历史」按工作流显示记录，服务端有可恢复的视频任务时可点「取回视频」。
- **画布操作**。组内节点拖动时会停在分组边缘，移出请用「从节点组释放」。按住 `Option` 拖过连线可切断连线，按住空格拖动可平移画布。窄窗打开结果抽屉时，底部操作台会缩到可用区域，快捷操作条可横向滚动。
- **素材库和设定卡**。工具栏的「素材库」在画布右侧打开。支持导入、收藏、重命名、批量分类和追加标签，可按来源筛选、排序和分组，也可保存常用搜索。按顺序勾选多个素材后，拖动其中一张缩略图即可拖入整批。拖到空白处按类型新建 IO，拖到同类型的可编辑 IO 上可追加，拖到 AI 上会新建上游 IO 并连线。选中单个 IO 后也可以用「追加到当前 IO」。一次拖放可用 ⌘Z 撤销。「从素材库移除」隐藏所选条目，已有工作流仍可读取原文件。在 AI 节点操作台选择「故事圣经」，可填写角色、世界观或品牌设定并勾选当前节点使用的卡片。
- **文本工作区**。预览格式可设为自动、Markdown、JSON、表格或 HTML/SVG。窄窗的编辑和预览上下排列；HTML/SVG 使用静态预览，脚本和外部资源不会加载。

#### Mac 版存储目录与 Electron 整库迁移

- 在「工作室设置 → 工作区 → 本地独立存储与引擎管理」查看当前目录。点「更改存储目录」，在选定位置填写一个新的目录名。程序会保存打开标签的草稿、复制原生库并重连引擎，保留当前标签、已保存项目、素材、历史、调色预设和图像工作室工程。完成后可以用「打开已有原生库」切回以前的目录，也可以点「切回默认目录」。外置磁盘不可用时，重新连接该磁盘或切换到另一个库。
- 点「迁移 Electron 整库」，选择原版设置里显示的存储根目录，再填写新的原生库目录。程序会复制工作流、上传和生成的文件、素材分类及收藏、运行记录和磁盘上的助手数据，并把可读的工作流列入新库。旧 Electron 库和当前原生库都可继续使用。迁移前请等原版运行和上传结束并退出原版。
- 新库中的 `electron-import-report.json` 记录读不到的工作流和缺失素材。原文件会随整库副本保留；已导入的工作流可以逐项重连缺失素材。连接配置和密钥需在新库的设置中单独配置，浏览器本地缓存不在迁移范围内。

#### Mac 版节点操作台与图像工作室

- **拖动排序**。在底部操作台按住一张缩略图，拖到目标缩略图上，看到高亮后松手。一次拖动只调整一次顺序，按 `⌘Z` 可撤销。单击仍可预览图片，单击 AI 输入卡片可插入引用。在 AI 或承接上游的 IO 上，只能调整同类型输入的顺序，来源节点的附件顺序不变。
- **调整工作室大小**。图像工作室跟随 Mac 主窗口，可拖动窗口边缘或进入系统全屏。窄窗中顶部工具栏会分为两行，工具选项可横向滚动。手动放大或平移后，点击缩放百分比可恢复自动适配。
- **局部重绘和智能消除**。打开「局部重绘」，在画布上方选择「局部重绘」或「智能消除」。涂抹要修改的区域，红色表示已选中。重绘时可以写明想换成什么，消除时可留空。
- **自由扩图**。拖动画面四边的蓝色手柄，或在右侧选择目标比例、填写边距。至少一条边需要向外扩展。单边超过上限时，按面板提示缩小边距。
- **执行 AI 编辑**。在右下角选择支持蒙版的图片模型，点击「执行」按钮。若提示连接引擎或打开模型设置，按提示完成配置后可继续编辑。执行时会新建底图 IO 和已连线的 AI 节点，结果显示在 AI 节点中，来源图片保持不变。保存工作流时会一并保存底图和蒙版。
- **保存到当前 IO**。从可编辑的图片 IO 进入工作室，多图时在右侧选择要编辑的图片。点击「保存到当前 IO」后，合并 PNG 会替换选中的图，保留附件编号和下游引用，空 IO 的草图则成为第一张。再次打开同一张已保存的图片可以继续编辑图层。返回画布后按 `⌘Z` 可撤销回填。
- **另存和续编**。可以「另存为新 IO」，也能从文件夹菜单将选定图层按完整画布或裁紧后追加到当前 IO。可用 `.sstudio` 跨设备保留图层、选区、调色和仿色设置。离开工作室或切换缩略图时，未保存的编辑会提示确认。从独立工程打开的画布可以另存到新 IO。
- **多图、调色与精确调整**。大图预览可将同节点的图片一次打开为独立图层。在工作室可拖动图层换序，按住调色区的眼睛图标查看原图，把调色应用到当前图层或合并画布，并单独控制高光与暗部警告。自由变换支持四边和四角拖拽、数值位置和角度及 `Shift` 等比或角度吸附。画完形状后可拖动控制点，再点击「应用图形」。调整画布尺寸时可选九个内容锚点。

#### Mac 版原生视觉与交互（2026-12-26）

- **全屏无边框画布与原版空间布局**：启动即进入 100% 全屏铺满的工作流画布（无常驻左右栏）；左上角为悬浮工作流标题胶囊（点击可原地改名）与圆形「工作流库」入口按钮（`⇧⌘L` 弹窗含「我的项目」与原版 **10 套精选工作流模板**，支持按电商/短剧/艺术筛选一键新标签打开），右上角为悬浮「运行 / 停止」主按钮，左侧为竖向哑光悬浮工具条（`+` 添加节点、结果抽屉 `⌘P`、网格吸附、整理布局、适配画布 `⌘0`、命令面板 `⌘K`、设置 `⌘,`、深浅主题 `⇧⌘T`），底边为紧凑状态条（**多工作流标签页**、引擎状态、撤销/重做、导入/导出、新建/保存、缩放、快捷键速查 `?` 与当前包版本）。
- **原版双节点哲学（AI / IO + 节点组）与底部居中悬浮面板**：回归原版核心逻辑，画布不再把节点拆分成 9 种预设，而是只保留 **AI 节点**、**IO 节点**（及可选**节点组**）。新建空白 AI 节点后，选中时在画布底部浮出四模态卡片选单（文本对话 / 图像生成 / 视频生成 / 音频合成，实时标注可用模型数量），选定后原地切换为内联提示词与紧凑参数条，支持**键入 `@` 弹出上游参考图候选菜单**、**`@imageN` / `@图N` 彩色引用高亮**、AI 高级图像任务（透明抠图/超清放大/图层拆分/重打光）与批量拆分开关、拖顶边调高面板以及**脱离为浮动窗口 / 停靠回底部**；新建统一 IO 节点后，直接打字或拖入/粘贴任意图/视/音频即自动适配，接入上游则自动成为输出展示节点。
- **原版画布直接交互与高质感节点**：双击空白画布或**从节点输出端口拖线至空白处松手**均弹出精简双节点选单（拖线新建会自动连线）；**框选多个节点时右侧浮出圆形总输出端口**，拖动即可批量连接到目标节点或拖至空白处自动建节点并连接全部来源；拖动外部节点覆盖到未折叠分组时高亮提示「松手加入此组」自动归组，支持右键/浮条「从节点组释放」与「贴合组内尺寸」；选中单个未锁定节点可拖动右下角自由缩放尺寸。
- **右侧滑出结果抽屉与滑动/并排对比预览器**：右侧「结果与经过」抽屉默认收起，执行或按 `⌘P` 时平滑滑出，顶部显示运行状态与耗时/进度卡片，内含**「结果」「日志」「历史」**三分页；支持运行前预检提醒（一键定位节点或直达模型设置）、**DAG 增量缓存复用**（未改动上游跳过重复计费，亦支持「强制重跑」）、一键「复用参数」回填节点、删除当前版本或清理其他历史版本；多版本结果对比弹窗支持**单版本**、**并排对比**与**滑动对比**、**大图缩放与拖动平移**，文本产物内置 **Markdown 预览 / 原文切换**与全文/代码块一键复制；画布左下角提供可交互的**小地图（MiniMap）**，卡片底部显示运行状态/耗时/预检附属徽标，工作流库支持重命名、复制与删除本地项目，AI 面板支持多上游连线顺序重排与常用提示词词条一键插入。
