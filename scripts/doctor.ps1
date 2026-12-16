param(
    [switch]$Deep,
    [switch]$SkipPrivacyScan,
    [string]$Machine = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

. (Join-Path (Join-Path $PSScriptRoot 'lib') 'config-loader.ps1')

$sw = [System.Diagnostics.Stopwatch]::StartNew()
$repoRoot = Get-RobotRepoRoot

$passCount = 0
$warnCount = 0
$failCount = 0

function Add-CheckPass {
    param([string]$Name, [string]$Detail)
    $script:passCount++
    Write-Host ("[PASS] {0}: {1}" -f $Name, $Detail) -ForegroundColor Green
}

function Add-CheckWarn {
    param([string]$Name, [string]$Detail)
    $script:warnCount++
    Write-Host ("[WARN] {0}: {1}" -f $Name, $Detail) -ForegroundColor DarkYellow
}

function Add-CheckFail {
    param([string]$Name, [string]$Detail)
    $script:failCount++
    Write-Host ("[FAIL] {0}: {1}" -f $Name, $Detail) -ForegroundColor Red
}

function Get-FileSha256Hex {
    param([string]$Path)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $fs = [System.IO.File]::OpenRead($Path)
    try {
        $hash = $sha.ComputeHash($fs)
        return ([System.BitConverter]::ToString($hash)).Replace('-', '').ToLowerInvariant()
    } finally {
        $fs.Dispose()
        $sha.Dispose()
    }
}

Write-Host '======================================================' -ForegroundColor Cyan
Write-Host ("  yunxi-qqbot Doctor ({0})" -f ($(if ($Deep) { 'DEEP MODE' } else { 'FAST MODE' }))) -ForegroundColor Cyan
Write-Host '======================================================' -ForegroundColor Cyan

# 1. Privacy scan on main repo
if ($SkipPrivacyScan) {
    Add-CheckWarn 'Privacy Scan' 'Skipped via -SkipPrivacyScan'
} else {
    $scanScript = Join-Path (Join-Path $PSScriptRoot 'lib') 'privacy-scan.ps1'
    & $scanScript -RepoRoot $repoRoot -Quiet
    if ($LASTEXITCODE -eq 0) {
        Add-CheckPass 'Privacy Scan' '0 leaks detected across repo files (dynamic local + generic rules)'
    } else {
        Add-CheckFail 'Privacy Scan' 'Privacy scan detected potential leak(s); run scripts/lib/privacy-scan.ps1 for details'
    }
}

# 2. Local config (.robot-local.json, machines/<machine>.json, .env.local) & gitignore safety
$ctx = $null
try {
    $ctx = Load-RobotContext -RepoRoot $repoRoot -Machine $Machine -RequireEnv
    Add-CheckPass 'Local Config & Secrets' "machine=$($ctx.MachineName), privateRepo=$($ctx.PrivateRepoPath), .env.local valid"
} catch {
    Add-CheckFail 'Local Config & Secrets' $_.Exception.Message
}

# Verify sensitive local files are NOT tracked by git
$trackedSecrets = @(& git -C $repoRoot ls-files '.robot-local.json' '.env.local' 2>$null | Where-Object { $_ })
if ($trackedSecrets.Count -eq 0) {
    Add-CheckPass 'Gitignore Secret Guard' '.robot-local.json and .env.local are untracked/ignored'
} else {
    Add-CheckFail 'Gitignore Secret Guard' ("Tracked sensitive local file(s) found: {0}" -f ($trackedSecrets -join ', '))
}

# 3. core.hooksPath & Dual-Package Hazard check
$hooksPath = (& git -C $repoRoot config --get core.hooksPath 2>$null | Out-String).Trim()
if ($hooksPath -eq '.githooks') {
    Add-CheckPass 'Git Hooks' 'core.hooksPath = .githooks'
} else {
    Add-CheckFail 'Git Hooks' "core.hooksPath is '$hooksPath' (expected '.githooks')"
}

$pkgFilesToCheck = @(Join-Path $repoRoot 'package.json')
$pluginsDir = Join-Path $repoRoot 'plugins'
if (Test-Path -LiteralPath $pluginsDir) {
    Get-ChildItem -LiteralPath $pluginsDir -Directory -ErrorAction SilentlyContinue | ForEach-Object {
        $pJson = Join-Path $_.FullName 'package.json'
        if (Test-Path -LiteralPath $pJson) { $pkgFilesToCheck += $pJson }
    }
}
$dshDepViolations = New-Object System.Collections.Generic.List[string]
foreach ($pf in $pkgFilesToCheck) {
    $pObj = (Read-Utf8Text -Path $pf) | ConvertFrom-Json
    foreach ($sec in @('dependencies', 'devDependencies', 'optionalDependencies')) {
        $secObj = Get-ObjectPropertyValue $pObj $sec $null
        if ($null -ne $secObj) {
            foreach ($prop in $secObj.PSObject.Properties) {
                if ($prop.Name -like '@deepseek-ai/*') {
                    [void]$dshDepViolations.Add("$pf ($sec): $($prop.Name)")
                }
            }
        }
    }
}
if ($dshDepViolations.Count -eq 0) {
    Add-CheckPass 'Dual-Package Guard' "0 @deepseek-ai/* deps across $($pkgFilesToCheck.Count) package.json file(s)"
} else {
    Add-CheckFail 'Dual-Package Guard' ("Forbidden @deepseek-ai/* dependency found: {0}" -f ($dshDepViolations -join '; '))
}

if ($null -ne $ctx) {
    $cfg = $ctx.MachineConfig

    # 4. Bundled DSHTavern toolchain check
    $missingTool = New-Object System.Collections.Generic.List[string]
    foreach ($tk in @('dshNodeExe', 'dshPnpmCjs', 'dshCmd')) {
        $tp = [string](Get-ObjectPropertyValue $cfg.paths $tk '')
        if (-not $tp -or -not (Test-Path -LiteralPath $tp)) {
            [void]$missingTool.Add("${tk}=$tp")
        }
    }
    if ($missingTool.Count -eq 0) {
        Add-CheckPass 'DSH Bundled Toolchain' 'dshNodeExe, dshPnpmCjs, and dshCmd verified present'
    } else {
        Add-CheckFail 'DSH Bundled Toolchain' ("Missing: {0}" -f ($missingTool -join ', '))
    }

    # 5. dsh-mneme tarball & version check
    $mneme = $cfg.mneme
    $mnemeSource = [string](Get-ObjectPropertyValue $mneme 'source' 'npm')
    $mnemeVer = [string](Get-ObjectPropertyValue $mneme 'version' '')
    if ($mnemeSource -eq 'local-tarball') {
        $tgz = [string](Get-ObjectPropertyValue $mneme 'tarballPath' '')
        if (-not $tgz -or -not (Test-Path -LiteralPath $tgz)) {
            Add-CheckFail 'dsh-mneme Tarball' "Configured local tarball missing: $tgz"
        } elseif ($mnemeVer -and ([System.IO.Path]::GetFileName($tgz) -notlike "*$mnemeVer*")) {
            Add-CheckFail 'dsh-mneme Tarball' "Tarball filename '$([System.IO.Path]::GetFileName($tgz))' does not match configured version '$mnemeVer'"
        } else {
            $tgzSize = (Get-Item -LiteralPath $tgz).Length
            Add-CheckPass 'dsh-mneme Tarball' "Found $([System.IO.Path]::GetFileName($tgz)) ($tgzSize bytes, version=$mnemeVer)"
        }
    } else {
        Add-CheckPass 'dsh-mneme Spec' "source=$mnemeSource, version=$mnemeVer"
    }

    # 6. Whitelist <-> dsh-mneme scopeHardWallWorkspaces consistency
    $expectedHardWall = @($ctx.ScopeHardWallWorkspaces)
    $consistencyNotes = New-Object System.Collections.Generic.List[string]
    $hasDrift = $false

    # Check runtime qq-core.overrides.json if present for drift vs machine config
    $liveCoreOverride = Join-Path ([string]$cfg.paths.stateDir) 'qq-core.overrides.json'
    if (Test-Path -LiteralPath $liveCoreOverride) {
        $ov = (Read-Utf8Text -Path $liveCoreOverride) | ConvertFrom-Json
        $ovPriv = @(Get-ObjectPropertyValue $ov 'privateAllow' @())
        $ovGrp = @(Get-ObjectPropertyValue $ov 'groupAllow' @())
        $cfgPriv = @(Get-ObjectPropertyValue $cfg.qq 'privateAllow' @())
        $cfgGrp = @(Get-ObjectPropertyValue $cfg.qq 'groupAllow' @())
        if ((($ovPriv | Sort-Object) -join ',') -ne (($cfgPriv | Sort-Object) -join ',') -or
            (($ovGrp | Sort-Object) -join ',') -ne (($cfgGrp | Sort-Object) -join ',')) {
            $hasDrift = $true
            [void]$consistencyNotes.Add('runtime qq-core.overrides.json allowlist differs from machine config (run capture.ps1 + deploy.ps1)')
        }
    }

    # Check live profile cordis.patch.yml scopeHardWallWorkspaces if present
    $livePatchPath = Join-Path ([string]$cfg.paths.dshProfileDir) 'cordis.patch.yml'
    if (Test-Path -LiteralPath $livePatchPath) {
        $patchLines = (Read-Utf8Text -Path $livePatchPath) -split "`r?`n"
        $liveHardWall = New-Object System.Collections.Generic.List[string]
        $inBlock = $false
        foreach ($line in $patchLines) {
            if ($line -match '^\s*scopeHardWallWorkspaces\s*:\s*$') {
                $inBlock = $true
                continue
            }
            if ($inBlock) {
                if ($line -match '^\s+-\s*[''"]?(.+?)[''"]?\s*$') {
                    [void]$liveHardWall.Add($Matches[1].Trim())
                } elseif ($line -match '^\s*\S') {
                    $inBlock = $false
                }
            }
        }
        $expectedSet = ($expectedHardWall | Sort-Object) -join '|'
        $liveSet = ($liveHardWall.ToArray() | Sort-Object) -join '|'
        if ($expectedSet -ne $liveSet) {
            $hasDrift = $true
            [void]$consistencyNotes.Add("live cordis.patch.yml scopeHardWallWorkspaces ($($liveHardWall.Count) items) differs from derived allowlist ($($expectedHardWall.Count) items)")
        }
    }

    if ($hasDrift) {
        Add-CheckWarn 'Scope Hard-Wall Consistency' ($consistencyNotes -join '; ')
    } else {
        Add-CheckPass 'Scope Hard-Wall Consistency' "$($expectedHardWall.Count) workspace(s) match privateAllow/groupAllow and live dsh-mneme"
    }

    # 7. anima-tagger assets, models layout & Python 3.11/3.12 check
    $repoTokenizer = Join-Path $repoRoot 'assets\skills\anima-tagger\models\t5_tokenizer\tokenizer.json'
    $expectedTokSha = '2432e8aa83414a69884a5cbd54a68f528c042d1f30780affbefcbb85091f022e'
    $trackedWeights = @(& git -C $repoRoot ls-files 'assets/skills/anima-tagger/models/pixai-tagger-*' 2>$null | Where-Object { $_ })
    if ($trackedWeights.Count -gt 0) {
        Add-CheckFail 'anima-tagger Repo Assets' "Large pixai-tagger-* weights must not be tracked in git!"
    } elseif (-not (Test-Path -LiteralPath $repoTokenizer)) {
        Add-CheckFail 'anima-tagger Repo Assets' "Missing tracked tokenizer: $repoTokenizer"
    } else {
        $tokSha = Get-FileSha256Hex -Path $repoTokenizer
        if ($tokSha -eq $expectedTokSha) {
            Add-CheckPass 'anima-tagger Repo Assets' 't5_tokenizer/tokenizer.json SHA-256 verified; pixai-tagger-* excluded'
        } else {
            Add-CheckWarn 'anima-tagger Repo Assets' "t5_tokenizer/tokenizer.json SHA-256 changed ($tokSha)"
        }
    }

    $liveTaggerDir = [string]$cfg.paths.dshTaggerSkillDir
    $liveModelsDir = Join-Path $liveTaggerDir 'models'
    $origWeightFile = Join-Path $liveModelsDir 'pixai-tagger-v1.0-original\model.safetensors'
    $expectedWeightBytes = 1945425796
    $expectedWeightSha = 'f29e475205cbcbc25b52a075840c7809d6215be15f45375113ba09c49bf90292'
    if (Test-Path -LiteralPath $liveModelsDir) {
        $mItem = Get-Item -LiteralPath $liveModelsDir -Force
        $isLegacyFullJunction = (($mItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
        $layoutNote = if ($isLegacyFullJunction) { 'legacy full-dir models Junction (deploy.ps1 will safely migrate to sub-dir Junction)' } else { 'v3.1 real models/ + sub-dir Junction' }
        if (Test-Path -LiteralPath $origWeightFile) {
            $wSize = (Get-Item -LiteralPath $origWeightFile).Length
            if ($wSize -ne $expectedWeightBytes) {
                Add-CheckFail 'anima-tagger Models' "model.safetensors size mismatch: got $wSize, expected $expectedWeightBytes"
            } elseif ($Deep) {
                $wSha = Get-FileSha256Hex -Path $origWeightFile
                if ($wSha -eq $expectedWeightSha) {
                    Add-CheckPass 'anima-tagger Models (Deep)' "$layoutNote; model.safetensors SHA-256 verified"
                } else {
                    Add-CheckFail 'anima-tagger Models (Deep)' "model.safetensors SHA-256 mismatch: $wSha"
                }
            } else {
                Add-CheckPass 'anima-tagger Models' "$layoutNote; model.safetensors size OK ($wSize bytes; pass -Deep for full SHA-256)"
            }
        } else {
            Add-CheckWarn 'anima-tagger Models' "$layoutNote; model.safetensors not found yet (run bootstrap-tagger.ps1)"
        }
    } else {
        Add-CheckWarn 'anima-tagger Models' "Live tagger models dir not found at $liveModelsDir"
    }

    # Check Python 3.11/3.12 availability (explicitly excluding 3.14)
    $pyFound = $null
    $dshPy = Join-Path ([string]$cfg.paths.dshRuntimeDir) 'primary-runtime\dependencies\python\python.exe'
    $pyCandidates = New-Object System.Collections.Generic.List[string]
    if (Test-Path -LiteralPath $dshPy) { [void]$pyCandidates.Add($dshPy) }
    $taggerVenvPy = [string](Get-ObjectPropertyValue $cfg.paths 'taggerPythonPath' '')
    if ($taggerVenvPy -and (Test-Path -LiteralPath $taggerVenvPy)) { [void]$pyCandidates.Add($taggerVenvPy) }
    foreach ($pc in $pyCandidates) {
        try {
            $v = (& $pc -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}')" 2>$null | Out-String).Trim()
            if ($v -match '^3\.(11|12)\.') {
                $pyFound = "$v ($pc)"
                break
            }
        } catch {}
    }
    if ($pyFound) {
        Add-CheckPass 'Tagger Python 3.11/3.12' "Available: $pyFound"
    } else {
        Add-CheckWarn 'Tagger Python 3.11/3.12' 'No Python 3.11/3.12 detected via DSH runtime or tagger venv (Python 3.14 is unsupported)'
    }

    # 8. dshNext isolation & script static hygiene
    $dshHome = [string]$cfg.paths.dshHome
    $dshNextDir = Join-Path (Join-Path $dshHome 'profiles') 'dshNext'
    $qqProfileDir = [string]$cfg.paths.dshProfileDir
    if ([System.IO.Path]::GetFullPath($qqProfileDir).TrimEnd('\') -ieq [System.IO.Path]::GetFullPath($dshNextDir).TrimEnd('\')) {
        Add-CheckFail 'dshNext Isolation' 'dshProfileDir points to dshNext! Must use a physically isolated profile.'
    } else {
        $nextStatus = if (Test-Path -LiteralPath $dshNextDir) { 'present & isolated' } else { 'not present on this machine (isolated)' }
        Add-CheckPass 'dshNext Isolation' "profile='$($cfg.profileName)' isolated from dshNext ($nextStatus)"
    }
}

$stopScriptPath = Join-Path $PSScriptRoot 'stop-qq-bot.ps1'
if (Test-Path -LiteralPath $stopScriptPath) {
    $stopSrc = Read-Utf8Text -Path $stopScriptPath
    if ($stopSrc -match '\[regex\]::Escape') {
        Add-CheckPass 'Stop-Script Safety' 'stop-qq-bot.ps1 uses [regex]::Escape for targeted profile isolation'
    } else {
        Add-CheckFail 'Stop-Script Safety' 'stop-qq-bot.ps1 is missing [regex]::Escape profile guard'
    }
} else {
    Add-CheckFail 'Stop-Script Safety' "Missing $stopScriptPath"
}

$sw.Stop()
Write-Host ''
Write-Host '------------------------------------------------------'
Write-Host ("Doctor Summary: PASS={0}, WARN={1}, FAIL={2} ({3}ms)" -f $passCount, $warnCount, $failCount, $sw.ElapsedMilliseconds) -ForegroundColor $(if ($failCount -eq 0) { 'Green' } else { 'Red' })
if ($failCount -gt 0) {
    exit 1
}
exit 0
