param(
    [switch]$DryRun,
    [switch]$DeployOverrides,
    [switch]$DeployPersonas,
    [switch]$FreshSessions,
    [switch]$SkipInstall,
    [switch]$SkipNapCat,
    [switch]$SkipComfyUi,
    [switch]$SkipTagger,
    [string]$OutPreviewDir = '',
    [string]$Machine = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

. (Join-Path (Join-Path $PSScriptRoot 'lib') 'config-loader.ps1')

$ctx = Load-RobotContext -Machine $Machine -RequireEnv
$cfg = $ctx.MachineConfig
$vars = $ctx.Variables
$repoRoot = $ctx.RepoRoot

$previewRoot = ''
if ($OutPreviewDir) {
    $previewRoot = [System.IO.Path]::GetFullPath($OutPreviewDir)
    if (-not (Test-Path -LiteralPath $previewRoot)) {
        [void][System.IO.Directory]::CreateDirectory($previewRoot)
    }
}

function Write-StepLog {
    param([string]$Tag, [string]$Message, [string]$Color = 'White')
    Write-Host ("[{0}] {1}" -f $Tag, $Message) -ForegroundColor $Color
}

function Write-TargetOrPreview {
    param(
        [Parameter(Mandatory = $true)][string]$LivePath,
        [Parameter(Mandatory = $true)][string]$PreviewRelPath,
        [Parameter(Mandatory = $true)][string]$Content,
        [switch]$UseCrLf
    )
    if ($previewRoot) {
        $pPath = Join-Path $previewRoot $PreviewRelPath
        Write-AtomicText -Path $pPath -Content $Content -UseCrLf:$UseCrLf
    }
    if ($DryRun) {
        Write-StepLog -Tag 'DRY-RUN' -Message "Would write -> $LivePath" -Color DarkCyan
    } else {
        Write-AtomicText -Path $LivePath -Content $Content -UseCrLf:$UseCrLf
        Write-StepLog -Tag 'WRITE' -Message $LivePath -Color Green
    }
}

function Assert-ValidJson {
    param([string]$Text, [string]$Label)
    try {
        return ($Text | ConvertFrom-Json)
    } catch {
        throw "Rendered JSON validation failed for ${Label}: $($_.Exception.Message)"
    }
}

function Copy-DirectoryFiltered {
    param(
        [Parameter(Mandatory = $true)][string]$SourceDir,
        [Parameter(Mandatory = $true)][string]$DestDir,
        [string[]]$ExcludeDirNames = @(),
        [string[]]$ExcludeDirPrefixes = @()
    )
    if (-not (Test-Path -LiteralPath $DestDir)) {
        [void][System.IO.Directory]::CreateDirectory($DestDir)
    }
    $items = Get-ChildItem -LiteralPath $SourceDir -Force
    foreach ($item in $items) {
        if ($item.PSIsContainer) {
            if ($ExcludeDirNames -contains $item.Name) { continue }
            $skipPrefix = $false
            foreach ($pref in $ExcludeDirPrefixes) {
                if ($item.Name.StartsWith($pref, [System.StringComparison]::OrdinalIgnoreCase)) {
                    $skipPrefix = $true
                    break
                }
            }
            if ($skipPrefix) { continue }
            Copy-DirectoryFiltered -SourceDir $item.FullName -DestDir (Join-Path $DestDir $item.Name) -ExcludeDirNames $ExcludeDirNames -ExcludeDirPrefixes $ExcludeDirPrefixes
        } else {
            $dstFile = Join-Path $DestDir $item.Name
            Copy-Item -LiteralPath $item.FullName -Destination $dstFile -Force
        }
    }
}

function Ensure-Junction {
    param(
        [Parameter(Mandatory = $true)][string]$LinkPath,
        [Parameter(Mandatory = $true)][string]$TargetPath,
        [switch]$AssumeParentRecreated
    )
    if (-not (Test-Path -LiteralPath $TargetPath)) {
        Write-StepLog -Tag 'SKIP' -Message "Junction target does not exist yet (run bootstrap-tagger.ps1 on fresh machine): $TargetPath" -Color DarkYellow
        return
    }
    if ($AssumeParentRecreated -and $DryRun) {
        Write-StepLog -Tag 'DRY-RUN' -Message "Would create sub-directory Junction after unbinding legacy models junction: $LinkPath -> $TargetPath" -Color DarkCyan
        return
    }
    if (Test-Path -LiteralPath $LinkPath) {
        $existing = Get-Item -LiteralPath $LinkPath -Force
        $isReparse = (($existing.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
        if ($isReparse) {
            $curTarget = @($existing.Target)[0]
            if ($curTarget -and ([System.IO.Path]::GetFullPath($curTarget).TrimEnd('\') -ieq [System.IO.Path]::GetFullPath($TargetPath).TrimEnd('\'))) {
                Write-StepLog -Tag 'OK' -Message "Junction intact: $LinkPath -> $TargetPath" -Color Green
                return
            }
            if ($DryRun) {
                Write-StepLog -Tag 'DRY-RUN' -Message "Would rebind Junction $LinkPath -> $TargetPath" -Color DarkCyan
                return
            }
            [System.IO.Directory]::Delete($LinkPath, $false)
        } else {
            throw "Refusing to replace non-junction directory at ${LinkPath}. Move or remove it manually before creating junction to ${TargetPath}."
        }
    }
    if ($DryRun) {
        Write-StepLog -Tag 'DRY-RUN' -Message "Would create Junction: $LinkPath -> $TargetPath" -Color DarkCyan
    } else {
        $parent = Split-Path -Parent $LinkPath
        if ($parent -and -not (Test-Path -LiteralPath $parent)) {
            [void][System.IO.Directory]::CreateDirectory($parent)
        }
        [void](New-Item -ItemType Junction -Path $LinkPath -Target $TargetPath)
        Write-StepLog -Tag 'LINK' -Message "Created Junction: $LinkPath -> $TargetPath" -Color Green
    }
}

Write-Host '======================================================' -ForegroundColor Cyan
Write-Host ("  yunxi-qqbot Deploy ({0})" -f ($(if ($DryRun) { 'DRY-RUN' } else { 'LIVE' }))) -ForegroundColor Cyan
Write-Host '======================================================' -ForegroundColor Cyan
Write-Host "Machine    : $($ctx.MachineName)"
Write-Host "Profile    : $($cfg.profileName) -> $($cfg.paths.dshProfileDir)"
Write-Host "Runtime    : $($cfg.paths.runtimeRoot)"
if ($previewRoot) {
    Write-Host "PreviewDir : $previewRoot"
}
Write-Host ''

# ── 1. Cold-layer DSH profile rendering ──
Write-StepLog -Tag 'STEP 1' -Message 'Rendering cold-layer DSH profile templates' -Color Cyan
$profileDir = [string]$cfg.paths.dshProfileDir
$tmplProfileDir = Join-Path (Join-Path $repoRoot 'templates') 'profile'

$renderedPkg = Render-TemplateFile -Path (Join-Path $tmplProfileDir 'package.json.tmpl') -Variables $vars
$pkgObj = Assert-ValidJson -Text $renderedPkg -Label 'profile/package.json'
if (-not ($pkgObj.dependencies.PSObject.Properties.Name -contains 'yunxi-qq-core') -or
    -not ($pkgObj.dependencies.PSObject.Properties.Name -contains 'yunxi-qq-media')) {
    throw 'Rendered profile/package.json is missing yunxi-qq-core or yunxi-qq-media dependency.'
}
Write-TargetOrPreview -LivePath (Join-Path $profileDir 'package.json') -PreviewRelPath 'profile\package.json' -Content $renderedPkg

$renderedWs = Render-TemplateFile -Path (Join-Path $tmplProfileDir 'pnpm-workspace.yaml') -Variables $vars
Write-TargetOrPreview -LivePath (Join-Path $profileDir 'pnpm-workspace.yaml') -PreviewRelPath 'profile\pnpm-workspace.yaml' -Content $renderedWs

$renderedCordis = Render-TemplateFile -Path (Join-Path $tmplProfileDir 'cordis.yml') -Variables $vars
Write-TargetOrPreview -LivePath (Join-Path $profileDir 'cordis.yml') -PreviewRelPath 'profile\cordis.yml' -Content $renderedCordis

$renderedPatch = Render-TemplateFile -Path (Join-Path $tmplProfileDir 'cordis.patch.yml.tmpl') -Variables $vars
if ($renderedPatch -match '\bfishApiKey\s*:') {
    throw 'Safety violation: rendered cordis.patch.yml contains plaintext fishApiKey field!'
}
if ($renderedPatch -match 'tool-ask-user' -or $renderedPatch -match 'tool-schedule') {
    throw 'Safety violation: rendered cordis.patch.yml still references tool-ask-user or built-in tool-schedule!'
}
if ($renderedPatch -match 'qq_keep_face|qq_mface') {
    throw 'Safety violation: rendered cordis.patch.yml still references deprecated qq_keep_face/qq_mface!'
}
Write-TargetOrPreview -LivePath (Join-Path $profileDir 'cordis.patch.yml') -PreviewRelPath 'profile\cordis.patch.yml' -Content $renderedPatch

# ── 2. Bundled pnpm install inside C-drive profile directory ──
Write-StepLog -Tag 'STEP 2' -Message 'Installing DSH profile dependencies with bundled pnpm' -Color Cyan
$dshNode = [string]$cfg.paths.dshNodeExe
$dshPnpm = [string]$cfg.paths.dshPnpmCjs
if (-not (Test-Path -LiteralPath $dshNode)) { throw "Bundled Node not found: $dshNode" }
if (-not (Test-Path -LiteralPath $dshPnpm)) { throw "Bundled pnpm.cjs not found: $dshPnpm" }

if ($SkipInstall) {
    Write-StepLog -Tag 'SKIP' -Message 'pnpm install skipped (-SkipInstall).' -Color DarkYellow
} elseif ($DryRun) {
    Write-StepLog -Tag 'DRY-RUN' -Message "Would Push-Location `"$profileDir`" && `"$dshNode`" `"$dshPnpm`" install && Pop-Location" -Color DarkCyan
} else {
    Push-Location -LiteralPath $profileDir
    try {
        & $dshNode $dshPnpm install
        if ($LASTEXITCODE -ne 0) {
            throw "Bundled pnpm install failed in ${profileDir} with exit code $LASTEXITCODE"
        }
        Write-StepLog -Tag 'OK' -Message "pnpm install succeeded in $profileDir" -Color Green
    } finally {
        Pop-Location
    }
}

# Safely unbind orphaned legacy plugin junctions in profile node_modules (NEVER -Recurse so legacy sources stay intact)
$profileNmDir = Join-Path $profileDir 'node_modules'
foreach ($legacyPkg in @('dsh-qq-media', 'dsh-qq-onebot')) {
    $legacyLink = Join-Path $profileNmDir $legacyPkg
    if (Test-Path -LiteralPath $legacyLink) {
        $legacyItem = Get-Item -LiteralPath $legacyLink -Force
        $isLegacyReparse = (($legacyItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
        if ($isLegacyReparse) {
            if ($DryRun) {
                Write-StepLog -Tag 'DRY-RUN' -Message "Would safely unbind orphaned legacy junction: $legacyLink" -Color DarkCyan
            } else {
                [System.IO.Directory]::Delete($legacyLink, $false)
                Write-StepLog -Tag 'UNBIND' -Message "Safely unbound orphaned legacy junction: $legacyLink (source directory preserved)" -Color Yellow
            }
        }
    }
}

# ── 3. ComfyUI incremental workflow upsert & managed skill sync ──
Write-StepLog -Tag 'STEP 3' -Message 'Syncing ComfyUI managed workflows and skills (non-destructive upsert)' -Color Cyan
if ($SkipComfyUi) {
    Write-StepLog -Tag 'SKIP' -Message 'ComfyUI sync skipped (-SkipComfyUi).' -Color DarkYellow
} else {
    $comfyAssetDir = Join-Path (Join-Path $repoRoot 'assets') 'dsh-comfyui'
    $managedWfPath = Join-Path $comfyAssetDir 'workflows.managed.json'
    $liveComfyDir = [string]$cfg.paths.dshComfyUiDataDir
    $liveWfPath = Join-Path $liveComfyDir 'workflows.json'

    $managedWorkflows = @((Read-Utf8Text -Path $managedWfPath) | ConvertFrom-Json)
    $existingWorkflows = @()
    if (Test-Path -LiteralPath $liveWfPath) {
        $existingWorkflows = @((Read-Utf8Text -Path $liveWfPath) | ConvertFrom-Json)
    }

    $managedById = @{}
    $managedOrder = New-Object System.Collections.Generic.List[string]
    foreach ($mw in $managedWorkflows) {
        $id = [string]$mw.id
        if (-not $id) { throw "Managed workflow in $managedWfPath is missing 'id'." }
        $managedById[$id] = $mw
        [void]$managedOrder.Add($id)
    }

    $merged = New-Object System.Collections.Generic.List[object]
    $seenIds = New-Object System.Collections.Generic.HashSet[string]([System.StringComparer]::OrdinalIgnoreCase)
    $preservedCount = 0
    $updatedCount = 0
    $addedCount = 0

    foreach ($ew in $existingWorkflows) {
        $eid = [string](Get-ObjectPropertyValue $ew 'id' '')
        if ($eid -and $managedById.ContainsKey($eid)) {
            [void]$merged.Add($managedById[$eid])
            [void]$seenIds.Add($eid)
            $updatedCount++
        } else {
            [void]$merged.Add($ew)
            $preservedCount++
        }
    }
    foreach ($mid in $managedOrder) {
        if (-not $seenIds.Contains($mid)) {
            [void]$merged.Add($managedById[$mid])
            $addedCount++
        }
    }

    $mergedJson = (ConvertTo-Json -InputObject @($merged.ToArray()) -Depth 30) + "`n"
    [void](Assert-ValidJson -Text $mergedJson -Label 'dsh-comfyui/workflows.json')
    Write-StepLog -Tag 'INFO' -Message "ComfyUI workflows merge: updated=$updatedCount, added=$addedCount, preservedNonManaged=$preservedCount (assets.json/tracked.json/current-image.json untouched)" -Color Gray
    Write-TargetOrPreview -LivePath $liveWfPath -PreviewRelPath 'dsh-comfyui\workflows.json' -Content $mergedJson

    $managedSkillsSrc = Join-Path $comfyAssetDir 'skills'
    $liveSkillsDst = Join-Path $liveComfyDir 'skills'
    $skillDirs = Get-ChildItem -LiteralPath $managedSkillsSrc -Directory | Sort-Object Name
    foreach ($sd in $skillDirs) {
        $targetSkillDir = Join-Path $liveSkillsDst $sd.Name
        if ($DryRun) {
            Write-StepLog -Tag 'DRY-RUN' -Message "Would sync managed ComfyUI skill '$($sd.Name)' -> $targetSkillDir" -Color DarkCyan
        } else {
            Copy-DirectoryFiltered -SourceDir $sd.FullName -DestDir $targetSkillDir
            Write-StepLog -Tag 'SYNC' -Message "Synced ComfyUI skill -> $targetSkillDir" -Color Green
        }
    }
}

# ── 4. anima-tagger safe ReparsePoint unbinding & code/tokenizer sync ──
Write-StepLog -Tag 'STEP 4' -Message 'Syncing anima-tagger skill (safe junction handling)' -Color Cyan
if ($SkipTagger) {
    Write-StepLog -Tag 'SKIP' -Message 'anima-tagger sync skipped (-SkipTagger).' -Color DarkYellow
} else {
    $taggerAssetDir = Join-Path (Join-Path (Join-Path $repoRoot 'assets') 'skills') 'anima-tagger'
    $taggerTargetDir = [string]$cfg.paths.dshTaggerSkillDir
    $taggerEnvRoot = [string]$cfg.paths.animaTaggerEnvRoot
    $modelsPath = Join-Path $taggerTargetDir 'models'

    $legacyModelsReparse = $false
    if (Test-Path -LiteralPath $modelsPath) {
        $modelsItem = Get-Item -LiteralPath $modelsPath -Force
        $isModelsReparse = (($modelsItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
        if ($isModelsReparse) {
            $legacyModelsReparse = $true
            if ($DryRun) {
                Write-StepLog -Tag 'DRY-RUN' -Message "Detected legacy ReparsePoint junction at $modelsPath; would safely unbind via [System.IO.Directory]::Delete(..., `$false) without touching weights" -Color DarkCyan
            } else {
                # CRITICAL: NEVER use Remove-Item -Recurse on a junction! Unbind shell only.
                [System.IO.Directory]::Delete($modelsPath, $false)
                Write-StepLog -Tag 'UNBIND' -Message "Safely unbound legacy models junction at $modelsPath (weights preserved)" -Color Yellow
            }
        }
    }

    if ($DryRun) {
        Write-StepLog -Tag 'DRY-RUN' -Message "Would sync anima-tagger code + models/t5_tokenizer/tokenizer.json -> $taggerTargetDir" -Color DarkCyan
    } else {
        Copy-DirectoryFiltered -SourceDir $taggerAssetDir -DestDir $taggerTargetDir -ExcludeDirNames @('__pycache__', '.git') -ExcludeDirPrefixes @('.venv', 'pixai-tagger-')
        Write-StepLog -Tag 'SYNC' -Message "Synced anima-tagger package + t5_tokenizer -> $taggerTargetDir" -Color Green
    }

    if ($taggerEnvRoot) {
        Ensure-Junction -LinkPath (Join-Path $modelsPath 'pixai-tagger-v1.0-original') -TargetPath (Join-Path (Join-Path $taggerEnvRoot 'models') 'pixai-tagger-v1.0-original') -AssumeParentRecreated:$legacyModelsReparse
        $onnxEnvDir = Join-Path (Join-Path $taggerEnvRoot 'models') 'pixai-tagger-v1.0-onnx'
        if (Test-Path -LiteralPath $onnxEnvDir) {
            Ensure-Junction -LinkPath (Join-Path $modelsPath 'pixai-tagger-v1.0-onnx') -TargetPath $onnxEnvDir -AssumeParentRecreated:$legacyModelsReparse
        }
        Ensure-Junction -LinkPath (Join-Path $taggerTargetDir '.venv-pixai-gpu') -TargetPath (Join-Path $taggerEnvRoot '.venv-pixai-gpu')
    }
}

# ── 5. NapCat config render & 4-key webui.json local patch ──
Write-StepLog -Tag 'STEP 5' -Message 'Rendering NapCat onebot11 config and 4-key webui.json patch' -Color Cyan
if ($SkipNapCat) {
    Write-StepLog -Tag 'SKIP' -Message 'NapCat config sync skipped (-SkipNapCat).' -Color DarkYellow
} else {
    $napcatTmplDir = Join-Path (Join-Path $repoRoot 'templates') 'napcat'
    $napcatConfigDir = [string]$cfg.paths.napcatConfigDir
    $botUin = [string]$cfg.qq.botUin

    $renderedOnebot = Render-TemplateFile -Path (Join-Path $napcatTmplDir 'onebot11.json.tmpl') -Variables $vars
    $obObj = Assert-ValidJson -Text $renderedOnebot -Label "napcat/onebot11_${botUin}.json"
    $wsSrv = @($obObj.network.websocketServers)[0]
    if ($null -eq $wsSrv -or $wsSrv.reportSelfMessage -ne $false -or $wsSrv.messagePostFormat -ne 'array' -or $wsSrv.enableForcePushEvent -ne $true) {
        throw 'Rendered onebot11 JSON failed required invariants (reportSelfMessage=false, messagePostFormat="array", enableForcePushEvent=true).'
    }
    $onebotOutFile = "onebot11_${botUin}.json"
    Write-TargetOrPreview -LivePath (Join-Path $napcatConfigDir $onebotOutFile) -PreviewRelPath "napcat\$onebotOutFile" -Content $renderedOnebot

    $renderedWebUiPatch = Render-TemplateFile -Path (Join-Path $napcatTmplDir 'webui.patch.json.tmpl') -Variables $vars
    $patchObj = Assert-ValidJson -Text $renderedWebUiPatch -Label 'napcat/webui.patch.json'
    $liveWebUiPath = Join-Path $napcatConfigDir 'webui.json'

    if (Test-Path -LiteralPath $liveWebUiPath) {
        $webUiObj = (Read-Utf8Text -Path $liveWebUiPath) | ConvertFrom-Json
        foreach ($patchKey in @('host', 'port', 'token', 'autoLoginAccount')) {
            $val = Get-ObjectPropertyValue $patchObj $patchKey $null
            if ($null -ne $webUiObj.PSObject.Properties[$patchKey]) {
                $webUiObj.$patchKey = $val
            } else {
                $webUiObj | Add-Member -NotePropertyName $patchKey -NotePropertyValue $val
            }
        }
        $patchedWebUiJson = ($webUiObj | ConvertTo-Json -Depth 20) + "`n"
        [void](Assert-ValidJson -Text $patchedWebUiJson -Label 'napcat/webui.json(patched)')
        Write-StepLog -Tag 'INFO' -Message "webui.json 4-key local patch prepared (host=$($patchObj.host), port=$($patchObj.port); unrelated keys preserved; NapCat not restarted)" -Color Gray
        Write-TargetOrPreview -LivePath $liveWebUiPath -PreviewRelPath 'napcat\webui.json' -Content $patchedWebUiJson
    } else {
        Write-StepLog -Tag 'WARN' -Message "Live NapCat webui.json not found at $liveWebUiPath; skipping 4-key patch (previewing patch template only)." -Color DarkYellow
        if ($previewRoot) {
            Write-AtomicText -Path (Join-Path $previewRoot 'napcat\webui.patch.json') -Content $renderedWebUiPatch
        }
    }
}

# ── 6. Hot-layer initialization & protection (overrides + personas) ──
Write-StepLog -Tag 'STEP 6' -Message 'Validating hot-layer templates (non-destructive by default)' -Color Cyan
$stateDir = [string]$cfg.paths.stateDir
$hotTargets = @(
    @{
        Name       = 'qq-core.overrides.json'
        SourcePath = Join-Path (Join-Path $ctx.PrivateRepoPath 'overrides') 'qq-core.overrides.json.tmpl'
        LivePath   = Join-Path $stateDir 'qq-core.overrides.json'
        PreviewRel = 'state\qq-core.overrides.json'
        ForceWrite = [bool]$DeployOverrides
    },
    @{
        Name       = 'qq-media.overrides.json'
        SourcePath = Join-Path (Join-Path $ctx.PrivateRepoPath 'overrides') 'qq-media.overrides.json.tmpl'
        LivePath   = Join-Path $stateDir 'qq-media.overrides.json'
        PreviewRel = 'state\qq-media.overrides.json'
        ForceWrite = [bool]$DeployOverrides
    },
    @{
        Name       = 'personas.json'
        SourcePath = Join-Path $ctx.PrivateRepoPath 'personas.json.tmpl'
        LivePath   = [string]$cfg.paths.personasPath
        PreviewRel = 'memory\personas.json'
        ForceWrite = [bool]$DeployPersonas
    }
)

foreach ($ht in $hotTargets) {
    $renderedHot = Render-TemplateFile -Path $ht.SourcePath -Variables $vars
    [void](Assert-ValidJson -Text $renderedHot -Label $ht.Name)
    if ($previewRoot) {
        Write-AtomicText -Path (Join-Path $previewRoot $ht.PreviewRel) -Content $renderedHot
    }
    $existsLive = Test-Path -LiteralPath $ht.LivePath
    if ($existsLive -and -not $ht.ForceWrite) {
        Write-StepLog -Tag 'KEEP' -Message "Preserving existing live hot file (pass -DeployOverrides / -DeployPersonas to overwrite): $($ht.LivePath)" -Color DarkGray
    } elseif ($DryRun) {
        $reason = if ($existsLive) { 'overwrite requested' } else { 'initialize missing file' }
        Write-StepLog -Tag 'DRY-RUN' -Message "Would write hot file ($reason) -> $($ht.LivePath)" -Color DarkCyan
    } else {
        Write-AtomicText -Path $ht.LivePath -Content $renderedHot
        Write-StepLog -Tag 'WRITE' -Message "Wrote hot file -> $($ht.LivePath)" -Color Green
    }
}

# ── 7. Legacy session-state migration into state/sessions.json ──
Write-StepLog -Tag 'STEP 7' -Message 'Checking state/sessions.json migration' -Color Cyan
$sessionsPath = Join-Path $stateDir 'sessions.json'
$legacyDir = [string]$cfg.paths.legacyDshQqDir
$legacySessionPath = Join-Path $legacyDir ("session-state-{0}.json" -f $cfg.qq.botUin)

if (Test-Path -LiteralPath $sessionsPath) {
    Write-StepLog -Tag 'KEEP' -Message "Existing state/sessions.json preserved: $sessionsPath" -Color DarkGray
} elseif ($FreshSessions) {
    $freshObj = [ordered]@{
        version      = 1
        botUin       = [string]$cfg.qq.botUin
        migratedFrom = $null
        migratedAt   = $null
        gens         = @{}
        sessions     = @{}
        turns        = @{}
    }
    $freshJson = ($freshObj | ConvertTo-Json -Depth 10) + "`n"
    Write-StepLog -Tag 'INFO' -Message 'Fresh session ledger selected (-FreshSessions); skipping legacy import.' -Color Yellow
    Write-TargetOrPreview -LivePath $sessionsPath -PreviewRelPath 'state\sessions.json' -Content $freshJson
} elseif (Test-Path -LiteralPath $legacySessionPath) {
    $legacyObj = (Read-Utf8Text -Path $legacySessionPath) | ConvertFrom-Json
    $migratedObj = [ordered]@{
        version      = 1
        botUin       = [string]$cfg.qq.botUin
        migratedFrom = $legacySessionPath
        migratedAt   = (Get-Date).ToString('o')
        gens         = Get-ObjectPropertyValue $legacyObj 'gens' @{}
        sessions     = Get-ObjectPropertyValue $legacyObj 'sessions' @{}
        turns        = Get-ObjectPropertyValue $legacyObj 'turns' @{}
    }
    $migratedJson = ($migratedObj | ConvertTo-Json -Depth 10) + "`n"
    [void](Assert-ValidJson -Text $migratedJson -Label 'state/sessions.json')
    Write-StepLog -Tag 'INFO' -Message "Importing legacy session ledger from $legacySessionPath -> $sessionsPath" -Color Gray
    Write-TargetOrPreview -LivePath $sessionsPath -PreviewRelPath 'state\sessions.json' -Content $migratedJson
} else {
    Write-StepLog -Tag 'INFO' -Message 'No legacy session-state file found; yunxi-qq-core will initialize state/sessions.json on first run.' -Color DarkGray
}

# ── 8. Thin-shell .bat launchers in runtimeRoot ──
Write-StepLog -Tag 'STEP 8' -Message 'Generating thin-shell .bat launchers in runtimeRoot' -Color Cyan
$runtimeRoot = [string]$cfg.paths.runtimeRoot
$mainRepoRoot = [string]$cfg.paths.mainRepoRoot

$launchers = @(
    @{ FileName = '启动QQ机器人.bat'; Script = 'start-qq-bot.ps1' },
    @{ FileName = '停止QQ机器人.bat'; Script = 'stop-qq-bot.ps1' },
    @{ FileName = '重启DSH(不断QQ).bat'; Script = 'restart-dsh-only.ps1' }
)

foreach ($ln in $launchers) {
    $scriptPath = Join-Path (Join-Path $mainRepoRoot 'scripts') $ln.Script
    $batContent = @(
        '@echo off'
        'chcp 65001 >nul'
        'setlocal'
        'where pwsh >nul 2>nul'
        'if %errorlevel%==0 ('
        "  pwsh -NoProfile -ExecutionPolicy Bypass -File `"$scriptPath`" %*"
        ') else ('
        "  powershell -NoProfile -ExecutionPolicy Bypass -File `"$scriptPath`" %*"
        ')'
        'set "EXIT_CODE=%errorlevel%"'
        'if not "%EXIT_CODE%"=="0" ('
        '  echo.'
        '  echo [ERROR] Script exited with code %EXIT_CODE%. Inspect the output above.'
        '  pause'
        '  exit /b %EXIT_CODE%'
        ')'
        'echo.'
        'echo [OK] Done. Window will close in 5 seconds...'
        'timeout /t 5 /nobreak >nul'
        'exit /b 0'
        ''
    ) -join "`n"
    Write-TargetOrPreview -LivePath (Join-Path $runtimeRoot $ln.FileName) -PreviewRelPath ("launchers\{0}" -f $ln.FileName) -Content $batContent -UseCrLf
}

Write-Host ''
if ($DryRun) {
    Write-Host '[DEPLOY DRY-RUN OK] All templates rendered and validated with 0 unresolved placeholders; 0 live files modified.' -ForegroundColor Green
} else {
    Write-Host '[DEPLOY OK] Deployment completed cleanly.' -ForegroundColor Green
}
exit 0
