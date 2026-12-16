# Changelog

All notable changes to `yunxi-qqbot` will be documented in this file.

## [Unreleased]

### Phase 1 - Repository Scaffold, Templates, Assets & Engineering Scripts
- Initialized public-ready `yunxi-qqbot` workspace repository with `pnpm-workspace.yaml` (`nodeLinker: hoisted`, `autoInstallPeers: false`) and zero `@deepseek-ai/*` root dependencies.
- Added portable `.githooks/pre-commit` privacy guard invoking `scripts/lib/privacy-scan.ps1 -Staged`.
- Added sanitized `machine.example.json` and `.env.example` contracts for four-domain physical isolation.
- Added `plugins/yunxi-qq-core/package.json` and `plugins/yunxi-qq-media/package.json` plugin package skeletons.
- Added cold-architecture `${{VAR}}` templates for DSH `qq-chat` profile and NapCat OneBot 11 / WebUI patch.
- Packaged managed ComfyUI workflows/skills and MIT `anima-tagger` skill assets (including `t5_tokenizer/tokenizer.json`).
- Added Windows engineering scripts (`config-loader`, `privacy-scan`, `dsh-test-loader`, `deploy`, `capture`, `test-plugins`, `bootstrap`, `bootstrap-tagger`, `backup-state`, `doctor`, and lifecycle launchers).
