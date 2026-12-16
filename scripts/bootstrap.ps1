param(
    [switch]$WithTagger,
    [switch]$SkipPnpm,
    [switch]$DryRun,
    [string]$Machine = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

. (Join-Path (Join-Path $PSScriptRoot 'lib') 'config-loader.ps1')

$repoRoot = Get-RobotRepoRoot
$ptrPath = Join-Path $repoRoot '.robot-local.json'
$envPath = Join-Path $repoRoot '.env.local'

Write-Host '======================================================' -ForegroundColor Cyan
Write-Host ("  yunxi-qqbot Machine Bootstrap ({0})" -f ($(if ($DryRun) { 'DRY-RUN' } else { 'LIVE' }))) -ForegroundColor Cyan
Write-Host '======================================================' -ForegroundColor Cyan

# 1. Validate local pointer & secrets files exist
if (-not (Test-Path -LiteralPath $ptrPath)) {
    Write-Host "[ERROR] Missing local pointer file: $ptrPath" -ForegroundColor Red
    Write-Host 'Create .robot-local.json (gitignored) with:' -ForegroundColor Yellow
    Write-Host '  {' -ForegroundColor Yellow
    Write-Host '    "privateRepoPath": "<ABSOLUTE_PATH_TO_PRIVATE_REPO>",' -ForegroundColor Yellow
    Write-Host '    "machine": "<machine-id>"' -ForegroundColor Yellow
    Write-Host '  }' -ForegroundColor Yellow
    exit 1
}

if (-not (Test-Path -LiteralPath $envPath)) {
    Write-Host "[ERROR] Missing local secrets file: $envPath" -ForegroundColor Red
    Write-Host 'Copy .env.example to .env.local and fill in ONEBOT_ACCESS_TOKEN and NAPCAT_WEBUI_TOKEN.' -ForegroundColor Yellow
    exit 1
}

$ctx = Load-RobotContext -RepoRoot $repoRoot -Machine $Machine -RequireEnv
$cfg = $ctx.MachineConfig
Write-Host "[OK] Loaded machine config: $($ctx.MachineName) ($($ctx.MachineConfigPath))" -ForegroundColor Green
Write-Host "[OK] Validated local secrets: $envPath" -ForegroundColor Green

# 2. Verify root package.json contains ZERO @deepseek-ai/* dependencies (Dual-Package Hazard guard)
$rootPkgPath = Join-Path $repoRoot 'package.json'
$rootPkg = (Read-Utf8Text -Path $rootPkgPath) | ConvertFrom-Json
foreach ($section in @('dependencies', 'devDependencies', 'optionalDependencies')) {
    $secObj = Get-ObjectPropertyValue $rootPkg $section $null
    if ($null -ne $secObj) {
        foreach ($depProp in $secObj.PSObject.Properties) {
            if ($depProp.Name -like '@deepseek-ai/*') {
                throw "Dual-Package Hazard violation: root package.json $section contains $($depProp.Name)!"
            }
        }
    }
}
Write-Host '[OK] Root package.json has 0 @deepseek-ai/* dependencies.' -ForegroundColor Green

# 3. Verify git core.hooksPath is configured to .githooks
$currentHooks = (& git -C $repoRoot config --get core.hooksPath 2>$null | Out-String).Trim()
if ($currentHooks -ne '.githooks') {
    if ($DryRun) {
        Write-Host "[DRY-RUN] Would run: git -C `"$repoRoot`" config core.hooksPath .githooks" -ForegroundColor DarkCyan
    } else {
        & git -C $repoRoot config core.hooksPath .githooks
        if ($LASTEXITCODE -ne 0) { throw 'Failed to set git core.hooksPath .githooks' }
        Write-Host '[OK] Configured git core.hooksPath = .githooks' -ForegroundColor Green
    }
} else {
    Write-Host '[OK] git core.hooksPath is already .githooks' -ForegroundColor Green
}

# 4. Install main repo workspace dependencies (ws for yunxi-qq-core) via DSHTavern bundled pnpm
$dshNode = [string]$cfg.paths.dshNodeExe
$dshPnpm = [string]$cfg.paths.dshPnpmCjs
if (-not $SkipPnpm) {
    if (-not (Test-Path -LiteralPath $dshNode)) { throw "Bundled Node not found: $dshNode" }
    if (-not (Test-Path -LiteralPath $dshPnpm)) { throw "Bundled pnpm.cjs not found: $dshPnpm" }
    if ($DryRun) {
        Write-Host "[DRY-RUN] Would Push-Location `"$repoRoot`" && `"$dshNode`" `"$dshPnpm`" install && Pop-Location" -ForegroundColor DarkCyan
    } else {
        Push-Location -LiteralPath $repoRoot
        try {
            & $dshNode $dshPnpm install
            if ($LASTEXITCODE -ne 0) {
                throw "Bundled pnpm install in main repo failed with exit code $LASTEXITCODE"
            }
            Write-Host '[OK] Installed main workspace dependencies via bundled pnpm.' -ForegroundColor Green
        } finally {
            Pop-Location
        }
    }
} else {
    Write-Host '[SKIP] Workspace pnpm install skipped (-SkipPnpm).' -ForegroundColor DarkYellow
}

# 5. Optional anima-tagger bootstrap
if ($WithTagger) {
    $taggerScript = Join-Path $PSScriptRoot 'bootstrap-tagger.ps1'
    Write-Host '[STEP] Running bootstrap-tagger.ps1...' -ForegroundColor Cyan
    & $taggerScript -Machine $ctx.MachineName -DryRun:$DryRun
    if ($LASTEXITCODE -ne 0) {
        throw "bootstrap-tagger.ps1 failed with exit code $LASTEXITCODE"
    }
}

Write-Host ''
Write-Host '[BOOTSTRAP OK] Machine bootstrap checks complete. Next steps:' -ForegroundColor Green
Write-Host '  1. pwsh -NoProfile -File scripts/doctor.ps1'
Write-Host '  2. pwsh -NoProfile -File scripts/deploy.ps1 -DryRun'
Write-Host '  3. pwsh -NoProfile -File scripts/deploy.ps1'
exit 0
