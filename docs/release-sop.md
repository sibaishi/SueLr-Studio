# Release SOP

This document defines the standard release workflow for SueLr Studio. The active delivery variants are `desktop` and `local-web`; remote server deployment is no longer part of the supported release surface.

> Current release baseline: 2026-12-21.

## Branching

- `main` is the shared long-lived source branch in this repository.
- `release/local-web` and `release/desktop` are long-lived release branches for variant-specific work.
- Shared behavior must land on `main` before it is promoted into a release branch unless the change is a release-only hotfix.
- GitHub Releases remains the official distribution channel for packaged desktop builds unless a variant-specific distribution process is defined later.
- Packaged artifacts such as `.exe`, `dist/`, and `release/` outputs must not be committed to git.

## Standard Release Flow

1. Finish shared feature work and fixes on `main`.
2. Merge or cherry-pick any required variant-specific release work into the target `release/*` branch.
3. Pull the latest source for the branch you are releasing:

   ```powershell
   git pull origin main
   ```

   Or, for a variant release branch:

   ```powershell
   git pull origin release/desktop
   ```

4. Validate clean installs and the quality gate on Linux, macOS, and Windows. Run browser smoke tests before promoting either release variant:

   ```powershell
   npm.cmd run check
   npm.cmd run test:e2e
   ```

   `npm run check` includes version sync, workflow-store structure, documentation, runtime baseline, test-surface, repository hygiene, dead-code (Knip), encoding, Biome lint, typecheck, frontend unit tests, frontend build, and backend tests. Run the individual scripts only while diagnosing a failed gate.

5. Build the target release artifact.

   For desktop:

   ```powershell
   npm run electron:dist
   ```

   Desktop targets are Windows portable x64, macOS dmg/zip x64+arm64, and Linux AppImage/deb x64. Build macOS artifacts on macOS; Windows release hosts should produce Windows and Linux artifacts only. The desktop package excludes Playwright runtime data under `backend/.playwright/`.

   2026-12-02：Electron 基线为 42（最低 `42.11.18`）。`npm ci` 仅安装 npm 包，`electron:pack` 与 `electron:dist` 通过前置脚本执行 `npm run electron:install`，提前下载本机 Electron 二进制。离线构建前先在联网环境执行该命令；指定下载目标时使用 `ELECTRON_INSTALL_PLATFORM` / `ELECTRON_INSTALL_ARCH`，不再依赖 `ELECTRON_SKIP_BINARY_DOWNLOAD`。跨平台打包的目标二进制仍由 electron-builder 管理。

   macOS 正式包应在具备发布签名身份的环境构建，沿用 electron-builder 的 `CSC_LINK` / `CSC_KEY_PASSWORD` 或本机钥匙串身份配置。未配置正式签名证书时，`build.afterSign`（`scripts/adhoc-sign-mac.mjs`）会自动对 `.app` 补做完整的 ad-hoc 重签并通过 `codesign --verify --deep --strict`，避免因打包改写 `Info.plist`/资源导致 Apple Silicon 报「已损坏」。Electron 42 的系统通知要求应用签名；发布验收须在已签名的安装包上允许通知，验证工作流完成、失败通知及点击聚焦。未签名本地构建只能验证通知失败不影响执行结果，不能视为通知验收通过。

   For local-web:

   ```powershell
   npm run build:local-web
   npm run start:local-web
   ```

6. Verify the packaged or locally served app manually.

   Recommended checks:

   - The app launches successfully.
   - First-run onboarding works as expected.
   - First-run onboarding only saves connection info and discovered models; it must not auto-enable project models.
   - Saving configuration applies correctly.
   - A second desktop launch focuses the existing instance instead of opening a second main window.
   - Restart behavior works after settings changes.
   - Core workflows can run successfully.
   - `io -> ai -> io` executes with at least one configured project model.
   - Enabled provider configurations remain independently selectable and their project models do not overwrite each other.
   - Workflow library covers create, save, duplicate, cover assignment, import, export, and delete.
   - Verify the Local-Web homepage and `/api/health` at the address printed by the launcher.

7. Commit and push source changes:

   ```powershell
   git status
   git add .
   git commit -m "Describe the release changes"
   git push origin main
   ```

8. Create and push a version tag:

   ```powershell
   git tag -a v2.0.0 -m "SueLr Studio v2.0.0"
   git push origin v2.0.0
   ```

9. Create a GitHub Release based on the new tag and upload the appropriate variant artifact.

   - Automated CI Release (recommended): pushing a `v<version>` tag (matching `package.json`) or triggering `.github/workflows/release.yml` manually (`workflow_dispatch`, e.g. `gh workflow run release.yml --ref main`) runs `npm run check`, builds each desktop target in isolation (`mac-arm64` via `--mac dmg zip --arm64`, `mac-x64` via `--mac dmg zip --x64` with `--os=darwin --cpu=x64` backend native deps, `win-x64` portable `.exe`, and `linux-x64` `.AppImage`/`.deb` with `build.linux.maintainer`), verifies the expected `sharp-<platform>-<arch>` native runtime inside `app.asar.unpacked`, applies `scripts/adhoc-sign-mac.mjs` when unsigned, generates `SHA256SUMS.txt`, and publishes or updates the GitHub Release.
   - Windows: `release/SueLr-Studio.exe`
   - macOS: `release/SueLr-Studio-<version>-<arch>.dmg` and `.zip` (`x64` / `arm64`) — CI uploads arch-scoped globs (`release/*-arm64.*`, `release/*-x64.*`) so `x64` and `arm64` archives never overwrite each other
   - Linux: `release/SueLr-Studio-<version>-<arch>.AppImage` and `.deb` (`x64`, `electron-builder` expands `${arch}` to `x86_64` / `amd64`)
   - Checksums: `SHA256SUMS.txt` (used by the desktop in-app updater to verify integrity before replacing the app bundle/binary)

## Versioning Guidance

- 2026-11-24：当前产品版本统一为 `2.0.0`。此后每次提交前执行 `npm run version:bump`，补丁位加一，例如 `2.0.0 → 2.0.1`；同一批提交只递增一次，检查失败后的修正不重复递增。
- 该命令同步前后端包清单及锁文件中的产品版本；界面、启动页、Electron 和后端接口读取包版本。不要修改依赖版本、数据格式版本或历史记录。
- 递增后运行 `npm run check`，版本文件与业务修改一起提交。`npm run check:version` 校验前后端及锁文件一致；该检查不会自动修改版本，也未安装 Git 钩子。
- 大版本或次版本升级须按用户明确指示执行。标签示例应替换为本次实际版本，仅在正式发布时创建。
- Use changelog notes or release descriptions to call out variant-specific differences.
- Prefer tagging only after validation has passed on the branch being released.

## Failure Handling

- If validation fails, fix the issue and rerun the failed checks before continuing.
- If a release candidate fails manual verification, fix the issue on `main` first unless it is truly release-branch-specific.
- If a release-only fix is required on a `release/*` branch, merge the shared portion back to `main` as soon as practical.

## Notes

- `local-web` release validation should explicitly cover both `build:local-web` and `start:local-web`.
- Variant-specific launchers and packaging steps must stay documented in this SOP and the user/developer guides.
- Server deployment, Docker image publishing, and independent admin-console release flows have been retired from this repository.


2026-11-22：后端执行器与前端共用 `src/shared/types/generation.ts` 中的生成记录契约和参数白名单。Electron 打包 files 清单须包含该文件，避免安装包内后端运行时缺少导入模块。生成元信息通过运行时存储解析器持久化，不写入安装目录。

2026-12-03 更新（2026-12-18 核对）：桌面界面仅使用 Glisse 的静态样式，运行时已关闭折射与背景模糊；原 `scripts/patches/glisse+1.0.2.patch` 折射补丁已不再参与运行时效果（仅在依赖安装阶段保持兼容，后续升级或移除 Glisse 时可一并清理）。打包验收检查画布、设置、弹窗和菜单的背景滤镜均关闭。

2026-12-26 更新（`feat/macos-native`）：macOS 原生客户端工程位于 `native/macos/`（仅 macOS 构建，其他平台无需安装 Swift）。过渡期随包 Node 引擎的运行时清单包含 `backend/package.json`、`backend/server.ts`、`backend/src/`、`src/shared/workflow/` 与 `src/shared/types/generation.ts`，可通过 `npm run native:build`、`npm run native:test`、`npm run native:test:engine` 与 `npm run native:test:bundle` 在脱树临时目录中独立验收，避免开发目录掩盖缺失依赖或符号链接入口启动失败。

#### Mac 原生应用本地验证（2026-12-26）

安装同架构的官方 Node 22.12+（22.x，保留发行版 LICENSE），执行 `npm ci --prefix backend`。使用 Homebrew 时可通过 `SUELR_NODE_BINARY` 指定官方发行版的 node 路径。默认先检查当前解释器，再查本机 nvm 的 22.x。构建拒绝依赖开发机动态库的解释器。

`npm run native:pack` 在新临时目录中构建本地 .app。脚本复制 Swift Release 程序、Node、许可证、后端生产依赖、Sharp 和共享模块，按根包生成版本，逐项临时签名，再执行深度严格校验。运行 `npm run native:test:bundle` 可在临时包内验证无符号链接、图片处理、会话鉴权、包版本以及父进程管道关闭后的退出。验证完清理临时包。开发用临时签名仅供本机验证，公开分发仍需正式签名和公证。
