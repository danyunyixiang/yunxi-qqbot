# yunxi-qqbot

Self-hosted DeepSeek Harness (DSH) QQ chat bot workspace featuring two decoupled plugins (`yunxi-qq-core` and `yunxi-qq-media`), `${{VAR}}` cold-architecture templates, managed ComfyUI / `anima-tagger` assets, and Windows engineering scripts.

## Architecture Overview

This repository follows a four-domain physical isolation model:

1. **Main Code Repo (`yunxi-qqbot`, Public-Ready)**:
   - `plugins/yunxi-qq-core`: Self-hosted OneBot 11 channel, per-peer isolated workspaces (`私聊_<uin>` / `群_<gid>`), persistent session ledger (`state/sessions.json`), persistent schedule engine (`state/schedules.json`), and DSH Settings console.
   - `plugins/yunxi-qq-media`: Decoupled Fish Audio / local Qwen3-TTS voice synthesis, ComfyUI image archiver, sticker save/list/send lifecycle, PixAI tagger & Anima prompt validation tools, `<system-reminder>` debounce gate, and DSH Settings console.
   - `templates/`: Cold-architecture `${{VAR}}` templates for the isolated DSH `qq-chat` profile and NapCat OneBot 11 / WebUI config.
   - `assets/`: Managed ComfyUI workflows/skills (`workflows.managed.json`, 3 managed skill bundles, `MODEL_MANIFEST.md`) and MIT `anima-tagger` skill package (including `models/t5_tokenizer/tokenizer.json`, excluding large `pixai-tagger-*` model weights).
   - `scripts/`: Deployment, hot-parameter capture, online SQLite backup (`VACUUM INTO`), health checks (`doctor.ps1`), test runner (`test-plugins.ps1`), bootstrap, and lifecycle launchers.
2. **Private Data Repo (`yunxi-qqbot-private`, Strictly Private)**:
   - Machine variable tables (`machines/<machine>.json`), strictly whitelisted behavioral tuning baselines (`overrides/*.overrides.json.tmpl`), and path-templated persona cards (`personas.json.tmpl`).
   - Referenced locally via gitignored `.robot-local.json` (never committed).
3. **Upstream Memory Plugin Fork (`@modusensus/dsh-mneme`)**:
   - Managed in a separate fork repository and installed via versioned local tarball or pinned npm version.
4. **Pure Runtime & Local Secrets (Never in Git)**:
   - Runtime memory SQLite/Markdown, `state/` (`sessions.json`, `schedules.json`, `*.overrides.json`), chat logs, stickers, caches, `.env.local` (OneBot / NapCat tokens), and `~/.dsh/.credentials.yaml` (LLM & Fish Audio API keys).

## Quick Start

1. Prepare a private data repository containing `machines/<machine>.json` (see `machine.example.json` for the complete schema), `overrides/`, and `personas.json.tmpl`.
2. Create local gitignored pointer and token files in the repo root:
   - `.robot-local.json`:
     ```json
     {
       "privateRepoPath": "<PATH_TO_PRIVATE_REPO>",
       "machine": "main-pc"
     }
     ```
   - Copy `.env.example` to `.env.local` and fill in `ONEBOT_ACCESS_TOKEN` and `NAPCAT_WEBUI_TOKEN`.
3. Configure LLM and Fish Audio API keys in DSH credentials (`~/.dsh/.credentials.yaml`).
4. Enable the pre-commit privacy guard and bootstrap workspace dependencies:
   ```powershell
   git config core.hooksPath .githooks
   pwsh -NoProfile -File scripts/bootstrap.ps1
   ```
5. Validate configuration and preview deployment without modifying runtime files:
   ```powershell
   pwsh -NoProfile -File scripts/doctor.ps1
   pwsh -NoProfile -File scripts/deploy.ps1 -DryRun
   ```

## Daily Workflow

- **Code / Template / Script changes**: `scripts/test-plugins.ps1` -> `scripts/deploy.ps1` -> restart DSH profile -> `git commit && git push`
- **WebUI hot-tuning / Persona edits**: changes persist atomically to runtime `state/*.overrides.json` and `memory/personas.json` -> run `scripts/capture.ps1` -> review `git diff` in private repo -> commit
- **Backup before major changes**: `scripts/backup-state.ps1`

## Security & Privacy

- Root `package.json` intentionally contains **zero** `@deepseek-ai/*` dependencies to avoid Node/Cordis Dual-Package Hazards.
- `.githooks/pre-commit` runs `scripts/lib/privacy-scan.ps1 -Staged` on every commit to block personal UINs, local paths, tokens, and API keys from entering git history.
- Cold-architecture `deploy.ps1` never overwrites existing hot-tuning overrides or personas by default (requires explicit `-DeployOverrides` / `-DeployPersonas`).
