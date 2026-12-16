# Changelog

All notable changes to `yunxi-qqbot` will be documented in this file.

## [3.0.0] - 2026-12-16

### Added
- **Four-Domain Isolated Workspace & Engineering Toolchain**:
  - Initialized public-ready `yunxi-qqbot` workspace (`pnpm-workspace.yaml` with `nodeLinker: hoisted`, `autoInstallPeers: false`) with zero `@deepseek-ai/*` root dependencies to eliminate Dual-Package Hazards.
  - Added portable `.githooks/pre-commit` privacy guard (`scripts/lib/privacy-scan.ps1 -Staged`) combining generic secret/path patterns with dynamic local rules.
  - Added sanitized `machine.example.json` and `.env.example` contracts, cold-architecture `${{VAR}}` templates for the isolated DSH profile and NapCat OneBot 11 / WebUI patch, and managed ComfyUI & MIT `anima-tagger` skill assets (with SHA-256 pinned `t5_tokenizer/tokenizer.json`).
  - Added Windows operational scripts (`deploy.ps1`, `capture.ps1`, `doctor.ps1`, `test-plugins.ps1`, `bootstrap.ps1`, `bootstrap-tagger.ps1`, `backup-state.ps1`, and profile-isolated lifecycle launchers).
- **Dual-Plugin Architecture (`yunxi-qq-core` + `yunxi-qq-media`)**:
  - `plugins/yunxi-qq-core`: Self-hosted OneBot 11 WebSocket channel, per-peer isolated workspaces, persistent session ledger (`state/sessions.json`), persistent schedule engine (`state/schedules.json`) with permanent purge support, proactive messaging, group ring buffer, attachment/forward handling, atomic file persistence, and DSH Settings console UI.
  - `plugins/yunxi-qq-media`: Decoupled Fish Audio / local Qwen3-TTS voice synthesis, ComfyUI image archiver, sticker save/list/send lifecycle, PixAI tagger & Anima prompt validation tools, `<system-reminder>` debounce gate, and DSH Settings console UI.
  - Added full unit and contract test suites for both plugins and the DSH test loader (`scripts/test-plugins.ps1`).

### Changed
- **Windows `.bat` Launchers**: Updated `scripts/deploy.ps1` so all three generated thin-shell launchers automatically close after 5 seconds on exit code `0` (`timeout /t 5 /nobreak >nul`) while keeping `pause` on non-zero errors for diagnostics.

### Fixed
- Resolved real-host DSHTavern integration issues discovered during live cutover, including configuration resolution, permanent schedule purging, and safe non-recursive unbinding of orphaned legacy profile junctions.
