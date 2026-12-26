# MANDATORY RULES - CHECK BEFORE EVERY CODE CHANGE

> Current repository contract reviewed: 2026-12-21.

BEFORE writing any code, read and apply every rule below. These are hard constraints, not suggestions.

## Project Identity

SueLr-Studio: Electron 42 + React 19 + TypeScript 5.9 + Vite 8 + Tailwind CSS 4.3 + Zustand 5 + Express 5.

- Chinese-first UI
- All Chinese text must remain UTF-8
- Current trunk in this repository is `main`

## 提交前版本约束（2026-11-24 起强制执行）

- 本次版本统一为 `2.0.0`。此后每次提交前，无论功能、修复还是文档修改，均须递增一次补丁版本：`2.0.0 → 2.0.1 → 2.0.2`（“+0.0.01”按标准三段版本号的末位加一执行）。
- 提交前执行 `npm run version:bump`，同步根目录与 `backend/` 的 `package.json`、`package-lock.json`（含根包条目）；同一批待提交改动只递增一次，修正检查失败不重复递增。
- 界面、启动页、Electron 安装包和后端接口必须读取包版本，不再写死产品版本号。依赖版本、数据结构版本和历史记录不属于产品版本，不得批量替换。
- 执行 `npm run check`，将版本修改与业务修改一起提交；不得遗漏锁文件。`check:version` 会阻止包版本不一致。
- 大版本或次版本升级按用户明确指示执行；未经明确要求不自动创建版本标签或发布安装包。

## Repository Layout

| Directory | Purpose |
| --- | --- |
| `src/app/` | Application shell, bootstrap, theme, and error boundary |
| `src/domains/workflow/` | Workflow canvas, nodes, parameter panels, library, store, and execution |
| `src/domains/image-studio/` | Full-screen canvas editor, layers, color grading, inpaint/outpaint, and image tools |
| `src/domains/agent/` | Arc ("弧光") canvas assistant, attachments, skills, and IndexedDB sessions |
| `src/features/` | Cross-domain features only. Current durable home: `src/features/settings/` |
| `src/ui/` | Shared base UI primitives, theme/geometry tokens, and modal/dialog surfaces |
| `src/shared/ui/` | Shared workflow-facing edge and appendix UI helpers |
| `src/shared/workflow/node-definitions/` | React Flow nodes: `group/index.js -> node/index.js -> node.js` |
| `src/providers/` | React contexts/providers |
| `src/shared/providers/` | Shared provider adapters and model routing |
| `src/shared/runtime/` | Shared browser/runtime helpers |
| `src/shared/types/` | Shared frontend contracts and common types |
| `backend/` | Express 5 server (Node 22 native TS), port 3001 |
| `electron/` | Desktop shell (`main.cjs`, `preload.cjs`, and helper `.cjs` modules — CommonJS only) |

Critical ownership rules:

- If a component belongs to a domain, put it in `src/domains/<domain>/`
- Truly shared UI primitives belong in `src/ui/` (or `src/shared/ui/`); do not recreate `src/components/` or `src/domains/chat/`
- Cross-domain settings and orchestration code may stay in `src/features/settings/`
- `src/lib/` has been removed. Do not recreate it or add new `@/lib/*` imports

## Electron

- `electron/main.cjs` is CommonJS. Do not convert it to ESM
- IPC path is renderer -> preload -> main; validate sender frame & origin on every IPC handler
- Never call `ipcRenderer` directly from renderer code
- New native dependencies must update `asarUnpack`
- Single `BrowserWindow` only unless explicitly requested
- Desktop-shell-only concerns should stay encapsulated under `electron/` helper modules so `main.cjs` remains a thin assembly entrypoint
- Current desktop shell split:
  - `electron/main.cjs`: assembly only
  - `electron/preload.cjs`: minimal `contextBridge` API surface
  - `electron/single-instance.cjs`: single-instance coordination
  - `electron/window-lifecycle.cjs`: BrowserWindow lifecycle, `will-navigate`/webview guards, session permission filtering, and IPC frame validation
  - `electron/embedded-backend.cjs`: in-process embedded Express backend boot (with bind retry & readiness await) and graceful shutdown
  - `electron/updater.cjs`: cross-platform in-app GitHub Releases updater (proxy-aware fetch, SHA-256 verification, atomic self-replace & rollback)
  - `electron/menu.cjs`, `electron/app-icon.cjs`, `electron/relaunch.cjs`, `electron/runtime-paths.cjs`: menu, dock/window icon sync, relaunch options, and data/logs directory openers
- Packaging & signing guardrails:
  - Unsigned macOS CI/local builds rely on `build.afterSign` (`scripts/adhoc-sign-mac.mjs`) to apply and verify (`codesign --verify --deep --strict`) an intact ad-hoc signature before `.dmg`/`.zip` creation
  - Linux `.deb` builds require `build.linux.maintainer` with an email address
  - `.github/workflows/release.yml` must build and upload macOS `arm64` and `x64` separately (`--mac dmg zip --arm64` / `--mac dmg zip --x64`, arch-scoped artifact globs) and verify matching native `sharp` binaries under `app.asar.unpacked`

## First-Run Model Setup

- First-run onboarding may validate connectivity and discover remote models
- First-run onboarding must not auto-enable discovered models as project models
- A model is considered usable in product surfaces only after the user explicitly imports or enables it through settings
- Do not silently prefill starter workflows with discovered models during onboarding

## React Flow

- Node definitions must be accessed via `group/index.js -> node/index.js -> node.js`
- Never import `node.js` directly
- React Flow owns viewport, transient drag/pointer rendering, and interaction primitives; workflow document state is composed through modular slices under `src/domains/workflow/lib/store/`
- Required shortcuts must not change:
  - `Alt+G` group selected nodes
  - `Ctrl+Shift+Enter` run workflow
  - `Ctrl+C` / `Ctrl+V` copy and paste nodes on canvas

## Unified Workflow Node Catalog

- `src/shared/workflow/node-registry.js` is the base source of truth for workflow node definitions used by the editor, persistence normalization, and runtime contracts
- When adding a workflow node, update every applicable chain:
  - isolated node definition and category export under `src/shared/workflow/node-definitions/`
  - backend executor and `backend/src/engine/nodes/index.ts`
  - dedicated renderer only when generic rendering is insufficient
  - `backend/src/engine/executor.ts` only for special scheduling semantics
- Preserve existing node types, ports, defaults, shortcuts, saved workflow JSON, and runtime semantics during catalog refactors

## Zustand

- Prefer small domain-focused stores and narrow selectors to avoid unnecessary re-renders
- Never create one app-wide global store
- Forbidden in Zustand:
  - DOM nodes
  - Transient pointer/viewport animation state (keep in refs or isolated canvas backdrop state)
  - Form draft state (keep in local component state)

## Backend

- Backend port is `3001`
- Vite dev proxy stays `5173 -> 3001`
- Validate all API inputs with Zod at the boundary
- Error responses must use the unified envelope `{ success: false, error: { code, message, details? } }`
- Never leak stack traces
- `/api/outputs/...`, `/api/files/...`, and `/api/assistant/files/...` must resolve through runtime storage with `safeResolveWithin`
- Backend runtime is TypeScript-first: `backend/server.ts`, `backend/src/**/*.ts`, and `backend/tests/**/*.test.ts` run through Node 22 `--experimental-strip-types`
- Do not recreate `backend/server.js`, `backend/src/**/*.js` facades, or `backend/tests/**/*.js`
- Backend runtime code should import backend modules through `.ts` paths; frontend shared workflow `.js` modules remain out of scope

## Runtime Paths

Never hardcode app-data paths. Use the config-dir resolver:

- Windows: `%APPDATA%\\SueLr-Studio`
- macOS: `~/Library/Application Support/SueLr-Studio`
- Linux: `~/.config/SueLr-Studio`

## UTF-8 Checks

```bash
npm run check:encoding
npm run fix:encoding
npm run check
```

- Shared UI (`src/ui/`, `src/shared/ui/`) and settings-facing copy (`src/features/settings/components/`) must remain readable Chinese UTF-8
- Keep structure guard scripts, docs, and tests aligned with canonical paths under `src/domains/workflow/`

## UI & GlassHost Surface Constraints

- `<GlassHost>` and `.modal-inset-panel` render their matte fill and hairline edge via `.ui-glass-backdrop` (`position: absolute; inset: 0;`). **Never set `overflow: auto` / `overflow-y: auto` directly on a `<GlassHost>` container** — keep `overflow: hidden` on the host and place scrolling on a dedicated inner wrapper (`flex: 1 1 auto; min-height: 0; overflow: auto`).
- Keep `backdrop-filter: none` on panels, modals, menus, and nodes.

## 提交前分级验证与防 CI 红灯约束（2026-12-21 起强制执行）

- 每次提交前必须执行 `npm run check`（已内置 `release-and-ui-guardrails.test.ts` 守卫打包配置与 `<GlassHost>` 滚动契约）。
- **只要改动涉及界面交互、按钮/输入框文案、画布、节点、图像工作室、弹窗、设置、资产库或弧光**：提交前必须本地跑通受影响的 Playwright E2E 用例（例如 `npx playwright test tests/e2e/<spec>.spec.ts`；`playwright.config.ts` 已加 `--bypass-lock`，开着本地开发服也可直接运行）。大范围 UI 重构或发版前运行全量 `npm run test:e2e`。
- 测试编写防脆性原则：
  - 核心交互入口优先使用稳定 `data-testid` 或限定在对应 `dialog`/面板作用域内，减少对易变中文文案和边缘像素坐标的硬耦合；
  - 读取 `<img decoding="async">` 像素前先执行 `await element.decode()`；
  - 跨平台单测凡涉及文件路径比较，统一规范化 `\` → `/`（或用 `path.posix`），避免 `windows-latest` CI 失败。
- **红灯止损**：若最近一次 `main` 的 CI 失败，先查明并修复红灯，不在红灯基础上继续叠加新功能。

## Documentation Synchronization

- User-visible behavior changes update `docs/user-guide.md`
- Ownership, module, runtime, or extension-contract changes update `docs/developer-guide.md`
- Packaging and release-flow changes update `docs/release-sop.md`
- Historical migration records stay historical and receive dated status notes instead of being rewritten as current architecture

## Refuse These Requests

| Request | Reason |
| --- | --- |
| Put a domain component in `src/ui/` or recreate `src/components/` | Domain components belong in `src/domains/<domain>/` |
| Call `ipcRenderer` in renderer | Must go through preload bridge |
| Convert `main.cjs` to ESM | Electron main stays CommonJS |
| Hardcode runtime paths | Must use config-dir resolver |
| Change workflow shortcuts | Required shortcuts are fixed |
| Bypass SSRF or path traversal guards | Local-first backend must still block metadata IPs and symlink escapes |
