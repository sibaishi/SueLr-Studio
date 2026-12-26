# SueLr Studio

SueLr Studio 是一个本地优先的多模态 AI 工作台：以工作流画布为操作中心，把对话、图像、视频和音频生成组织成可复用的节点流程，并提供资产库、工作流库、模型连接管理，以及可以参与画布编辑的助手「弧光」。

- 数据与文件留在本机，后端只监听回环地址。
- 工作流画布是主工作区；设置、工作流库和资产库都从画布进入。
- 一套共享 `main` 主干同时交付 `local-web`（本地 Web）与 `desktop`（Electron 桌面）两个形态。

> 文档基线：2026-12-21。产品版本以 [package.json](package.json) 为准，根目录与 `backend/` 保持同一版本。

## 目录

- [产品能力](#产品能力)
- [技术栈](#技术栈)
- [架构一览](#架构一览)
- [快速开始](#快速开始)
- [运行形态](#运行形态)
- [首次模型配置](#首次模型配置)
- [配置与运行时数据](#配置与运行时数据)
- [命令速查](#命令速查)
- [质量门禁与验证](#质量门禁与验证)
- [文档入口](#文档入口)
- [本地生成物](#本地生成物)
- [贡献说明](#贡献说明)

## 产品能力

### 工作流画布

- 当前注册的节点只有三种：通用 `IO`、按模型能力切换的 `AI`、用于画布组织的 `group`。历史版本中的提示词助手、文本拆分、图像拆分等节点已退役，加载和导入工作流时会自动移除。
- `AI` 节点按所选项目模型的能力执行对话、图像、视频、音频或 Midjourney 任务；画布参数面板与后端执行共用同一套模型能力和档位定义。
- 支持分组、锁定、禁用、复制/粘贴、撤销/重做、拖放素材、画板编辑与智能对齐、缩略图拖拽换序、批量连线。
- 执行通过 SSE 推送节点状态、进度、结果与日志；支持单节点执行、取消、刷新后恢复执行状态，以及运行历史查看。
- 支持在提示词里按位置引用输入图片，支持图生图参考图自动优化；工作流产出的媒体以本地文件引用持久化。
- 工作流库支持封面、复制、导入、导出和卡片式浏览。
- 固定快捷键：`Alt+G` 分组、`Ctrl+Shift+Enter` 运行工作流、`Ctrl+C` / `Ctrl+V` 复制粘贴节点。

### 弧光（Arc）

- 画布右侧的对话助手，可停靠或脱离为浮动窗口；会话、附件和 Skills 保存在当前浏览器。
- 支持 Markdown 回复、多附件（每条最多 4 个，图片和视频按视觉附件处理）以及导入 / 保存的本地 Skills（每条消息最多启用 12 个）。
- 可读取当前画布结构与运行摘要，提出画布修改方案（增删节点、改名、改文本、连接、运行、清空）并由你确认应用到画布；也可以直接生成图像或视频。
- 回复支持代码块、Markdown 文档块的预览 / 原文切换与复制下载。

### 资产库

- 统一管理上传素材和历史生成结果，支持搜索、类型 / 来源筛选、自定义分类、标签、收藏与多选。
- 可把素材回填到画布，按顺序添加到 IO 节点或弧光对话；资产库同时提供预览、重命名、删除和来源信息。

### 模型与设置

- 支持多个模型连接同时启用，项目模型按连接隔离；每个模型声明 `chat`、`image`、`video`、`audio`、`midjourney` 能力分类。
- 每个连接可配置上游地址、API Key、鉴权方式、自定义请求路径与代理，并提供连接测试与模型发现。
- **模型必须由用户显式导入或启用**：首次运行引导只保存连接和发现的模型，不会自动启用；发现模型只代表「可用」，仍需在「设置 → 模型库」中按连接手动导入 / 启用并声明能力分类。只有已启用的项目模型才出现在画布、弧光和参数面板中。
- 设置面板覆盖连接、模型库、默认项与诊断日志；首次引导、主题切换和运行时能力门控也在这里管理。

### 生图与视频链路

- 支持对话、图像、视频、音频与 Midjourney；工作流对话可按模型开关启用原生联网搜索。
- 专门的 Seedream 5.5 图片入口；Seedance 视频能力表覆盖 1.0 / 2.0 / 2.5 变体；Nano Banana 3 额外支持 8K。
- 图片请求有长连接保活、等待响应头与空闲 / 总超时控制；只有建连超时可重试，手动取消不会回退重发。
- 支持首帧 / 尾帧 / 多图参考素材角色，视频任务支持轮询、取消与失败恢复。

更细的交互行为与参数说明见[用户指南](docs/user-guide.md)。

## 技术栈

| 层 | 技术 |
| --- | --- |
| 前端 | React 19 · TypeScript 5.9 · Vite 8 · Tailwind CSS 4 · Zustand 5 · React Flow 12 |
| 后端 | Node.js 22（`--experimental-strip-types` 直接运行 TS）· Express 5 · Zod 4 · Undici · sharp |
| 桌面端 | Electron 42（CommonJS 主进程 + preload） |
| 测试与质量 | Vitest · `node:test` · Playwright · Biome · Knip |

运行时要求 Node.js `>=22.12.0` 与 npm。

## 架构一览

```text
浏览器 / Electron 渲染进程（Vite + React 19）
        │  /api（开发时 Vite 代理 5173 → 3001）
        ▼
Express 后端 127.0.0.1:3001
  ├─ modules    HTTP 功能模块（Zod 边界校验、统一错误信封）
  ├─ engine     executor 拓扑排序 → ai / io 节点执行
  └─ platform   storage · AI 服务 · HTTP 代理 · 日志 · 系统能力
        ▼
系统配置目录（settings / workflows / files / runtime / logs）
```

| 路径 | 职责 |
| --- | --- |
| `src/app/` | 应用壳、启动引导、主题与错误边界 |
| `src/domains/workflow/` | 画布、节点、参数面板、工作流库、执行状态、持久化、导入导出 |
| `src/domains/image-studio/` | 图像工作室全屏画板、图层、专业调色、局部重绘与自由扩图 |
| `src/domains/agent/` | 弧光对话、附件、Skills、画布方案 |
| `src/features/settings/` | 连接与模型设置、首次引导、诊断 |
| `src/ui/` | 共享主题、表单、弹窗、菜单与反馈基元 |
| `src/shared/` | 共享 API、模型适配与路由、运行时助手、节点注册表 |
| `backend/src/modules/` | HTTP 功能模块与边界 Schema |
| `backend/src/engine/` | 工作流执行器、节点执行与生成助手 |
| `backend/src/platform/` | 存储、AI 服务、代理感知 HTTP、媒体、日志与系统能力 |
| `electron/` | 主进程、preload、嵌入式后端、窗口生命周期、菜单与应用内更新器 |
| `tests/` · `backend/tests/` | 前端单测 / E2E 与后端测试 |
| `docs/` | 公开用户、开发与发布文档 |
| `scripts/` | 启动、构建与质量守卫脚本 |
| `workflows/` | 受控的工作流样例约定 |
| `.private-docs/` | 本地私有计划与验收记录（不跟踪） |

节点与能力的跨端所有权约束（共享节点注册表、后端执行器、持久化归一化）见[开发者指南](docs/developer-guide.md)。

## 快速开始

### 安装

```bash
npm install
npm run install:all
```

### 启动

```bash
npm start
```

`npm start` 会做依赖自检、端口选择、后端健康检查、Vite 代理与浏览器打开，并写入启动日志。默认地址：

- 前端：`http://localhost:5173`
- 后端：`http://127.0.0.1:3001`

端口被占用时，以启动器打印的地址为准。

如果 Windows PowerShell 拦截 `npm.ps1`，可以改用：

```bash
cmd /c npm start
```

也可以直接使用根目录启动器：`start.bat`、`start.sh`。

需要自己管理两个进程时，使用原始开发流：

```bash
npm run dev            # 同时启动 Vite 与后端 watcher
npm run dev:frontend   # 只启动前端
npm run dev:backend    # 只启动后端
```

## 运行形态

### local-web

```bash
npm run dev:local-web    # 本地 Web 开发启动
npm run build:local-web  # 构建本地 Web 产物
npm run start:local-web  # 用构建产物启动本地 Web
```

### desktop

```bash
npm run electron:dev     # 以 Electron 开发运行
npm run electron:pack    # 解包目录，便于检查
npm run electron:dist    # 生成安装包
```

`electron:pack` / `electron:dist` 的前置脚本会执行 `npm run electron:install` 下载本机 Electron 二进制。打包目标：Windows portable x64、macOS dmg/zip x64+arm64、Linux AppImage/deb x64；macOS 产物应在 macOS 上构建，未配置正式签名证书时由 `scripts/adhoc-sign-mac.mjs` 自动补齐 ad-hoc 重签。桌面端内置应用内一键更新（设置 → 总览 / 顶部菜单「检查更新...」），正式发版由 `.github/workflows/release.yml` 自动打包并发布到 GitHub Releases。

## 首次模型配置

1. 首次启动进入引导页，填写连接的 Base URL 与 API Key，执行连接测试。
2. 发现模型只代表「可用」，仍需在「设置 → 模型库」中按连接手动导入 / 启用，并声明能力分类。
3. 只有已启用的项目模型才会出现在画布、弧光和参数面板中；不同连接的模型互不覆盖。

## 配置与运行时数据

运行时数据默认存放在系统配置目录，并且必须通过运行时配置解析器访问，不能在代码里硬编码应用数据路径。

- Windows：`%APPDATA%\SueLr-Studio`
- macOS：`~/Library/Application Support/SueLr-Studio`
- Linux：`~/.config/SueLr-Studio`

可用 `APP_CONFIG_DIR`（绝对路径）把配置、密钥、上传、生成文件和日志整体改到别处；旧变量 `APP_STORAGE_DIR` 仍兼容但优先级更低。其他常用环境变量（`APP_PORT`、`APP_HOST`、`APP_ALLOWED_ORIGINS`、`VITE_API_BASE` 等）见 [.env.example](.env.example)。

数据目录的主要分区：

- `config/`：设置与密钥
- `workflows/`：工作流文档
- `assistant/`：弧光会话、资产索引与生成记录
- `files/uploads/`、`files/generated/`：上传与生成文件
- `runtime/workflows/`：本次运行的临时媒体
- `logs/workflow-runs/`：工作流运行日志

后端只监听回环地址；网络访问经过代理感知的 fetch、重定向校验与大小限制。

## 命令速查

| 目的 | 命令 |
| --- | --- |
| 完整质量门禁 | `npm run check` |
| 类型检查 | `npm run typecheck` |
| 前端单测 | `npm run test:unit`（监听模式 `npm run test:unit:watch`） |
| 后端测试 | `npm run test:backend` |
| 前端构建 | `npm run build` |
| E2E（首次先装浏览器） | `npm run test:e2e:install`，然后 `npm run test:e2e` |
| Biome | `npm run lint` / `npm run lint:fix` / `npm run format:check` |
| 文档与编码守卫 | `npm run check:docs` / `npm run check:encoding`（修复 `npm run fix:encoding`） |
| 版本一致性 | `npm run check:version`；提交前按 `AGENTS.md` 执行 `npm run version:bump` |
| 死代码 | `npm run check:dead-code` |

## 质量门禁与验证

`npm run check` 依次包含：`check:version`、`check:workflow-store`、`check:docs`、`check:runtime-baseline`、`check:test-surface`、`check:repo-hygiene`、`check:dead-code`、`check:encoding`、`lint`、`typecheck`、`test:unit`、`build`、`test:backend`。CI 在 Ubuntu / macOS / Windows 上运行该门禁，并在 Ubuntu 上以 2 分片并行追加前端 E2E。改动涉及前端 UI/交互时，提交前也需本地运行受影响的 Playwright E2E 用例。

提交前请先阅读 [AGENTS.md](AGENTS.md)：同一批改动只递增一次补丁版本，将版本修改与业务修改一起提交，并运行 `npm run check`；不要手动创建版本标签或发布安装包。

## 文档入口

- [用户指南](docs/user-guide.md)：界面、操作与常见问题
- [开发者指南](docs/developer-guide.md)：所有权、模块、运行时契约与测试策略
- [发布 SOP](docs/release-sop.md)：分支、版本与发布流程
- [工作流样例约定](workflows/README.md)
- [贡献指南](CONTRIBUTING.md)
- [仓库规则](AGENTS.md)
- [图片生成历史变更](docs/imageGenV2-changes.md) / [工作流节点迁移记录](docs/workflow-node-redesign.md)（历史文档）

## 本地生成物

以下目录是构建、测试或运行时产物，不属于受控项目结构，可随时删除并由命令重新生成：

- `.run-logs/`
- `dist/`
- `release/`
- `playwright-report/`
- `test-results/`
- `backend/.playwright/`

`build/` 下的图标、`storage/.gitkeep` 和 `workflows/` 示例文件是受控文件，不按生成物清理。

## 贡献说明

提交前建议先阅读：

- [CONTRIBUTING.md](CONTRIBUTING.md)
- [AGENTS.md](AGENTS.md)

贡献规则、分支模型与验证要求以这两份文档为准。
