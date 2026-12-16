param(
    [switch]$RebuildVenv,
    [ValidateSet('auto', 'cuda', 'cpu')]
    [string]$Device = 'auto',
    [switch]$SkipSetup,
    [switch]$DryRun,
    [string]$PythonExe = '',
    [string]$Machine = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

. (Join-Path (Join-Path $PSScriptRoot 'lib') 'config-loader.ps1')

$ctx = Load-RobotContext -Machine $Machine
$cfg = $ctx.MachineConfig
$repoRoot = $ctx.RepoRoot

$envRoot = [string]$cfg.paths.animaTaggerEnvRoot
$skillDir = [string]$cfg.paths.dshTaggerSkillDir
$assetDir = Join-Path (Join-Path (Join-Path $repoRoot 'assets') 'skills') 'anima-tagger'
$modelsDir = Join-Path $skillDir 'models'

if (-not $envRoot) { throw 'paths.animaTaggerEnvRoot is empty in machine config.' }
if (-not $skillDir) { throw 'paths.dshTaggerSkillDir is empty in machine config.' }

function Get-PythonVersionInfo {
    param([string]$ExePath)
    if (-not $ExePath -or -not (Test-Path -LiteralPath $ExePath)) { return $null }
    try {
        $verOut = (& $ExePath -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}')" 2>$null | Out-String).Trim()
        if ($verOut -match '^(\d+)\.(\d+)\.(\d+)$') {
            return [PSCustomObject]@{
                Path    = $ExePath
                Major   = [int]$Matches[1]
                Minor   = [int]$Matches[2]
                Micro   = [int]$Matches[3]
                Version = $verOut
            }
        }
    } catch {}
    return $null
}

function Resolve-SupportedPython311Or312 {
    param(
        [string]$ExplicitExe,
        [string]$DshRuntimeDir,
        [bool]$AvoidThirdPartyEmbedded
    )
    $candidates = New-Object System.Collections.Generic.List[string]

    if ($ExplicitExe) {
        $info = Get-PythonVersionInfo -ExePath $ExplicitExe
        if ($null -eq $info) {
            throw "Specified -PythonExe could not be executed: $ExplicitExe"
        }
        if ($info.Major -ne 3 -or ($info.Minor -notin @(11, 12))) {
            throw "Unsupported Python version $($info.Version) at $ExplicitExe. anima-tagger requires Python 3.11 or 3.12 (Python 3.14+ is explicitly rejected)."
        }
        return $info
    }

    # Prefer DSHTavern bundled Python 3.12 (independent of third-party WebUI installations)
    if ($DshRuntimeDir) {
        $dshPy = Join-Path $DshRuntimeDir 'primary-runtime\dependencies\python\python.exe'
        if (Test-Path -LiteralPath $dshPy) { [void]$candidates.Add($dshPy) }
    }

    # Probe py launcher for 3.12 and 3.11 first
    $pyCmd = Get-Command py -ErrorAction SilentlyContinue
    if ($pyCmd) {
        foreach ($flag in @('-3.12', '-3.11')) {
            try {
                $p = (& py $flag -c "import sys; print(sys.executable)" 2>$null | Out-String).Trim()
                if ($p -and (Test-Path -LiteralPath $p)) { [void]$candidates.Add($p) }
            } catch {}
        }
        try {
            $listOut = & py -0p 2>$null
            foreach ($line in @($listOut)) {
                $s = ([string]$line).Trim()
                if ($s -match '([A-Za-z]:\\[^\r\n]+python\.exe)$') {
                    $p = $Matches[1].Trim()
                    if (Test-Path -LiteralPath $p) { [void]$candidates.Add($p) }
                }
            }
        } catch {}
    }

    # Also inspect python on PATH
    $pathPy = Get-Command python -ErrorAction SilentlyContinue
    if ($pathPy -and $pathPy.Source -notmatch 'WindowsApps') {
        [void]$candidates.Add($pathPy.Source)
    }

    $seen = New-Object System.Collections.Generic.HashSet[string]([System.StringComparer]::OrdinalIgnoreCase)
    $preferred = New-Object System.Collections.Generic.List[object]
    $fallback = New-Object System.Collections.Generic.List[object]

    foreach ($cand in $candidates) {
        $full = [System.IO.Path]::GetFullPath($cand)
        if (-not $seen.Add($full)) { continue }
        $info = Get-PythonVersionInfo -ExePath $full
        if ($null -eq $info) { continue }
        if ($info.Major -eq 3 -and $info.Minor -ge 14) {
            Write-Host "[SKIP] Rejecting Python $($info.Version) (3.14+ incompatible with torch/pixai dependencies): $($info.Path)" -ForegroundColor DarkYellow
            continue
        }
        if ($info.Major -ne 3 -or ($info.Minor -notin @(11, 12))) {
            Write-Host "[SKIP] Skipping unsupported Python $($info.Version): $($info.Path)" -ForegroundColor DarkGray
            continue
        }
        if ($AvoidThirdPartyEmbedded -and ($full -match 'Irodori-tts-WebUI')) {
            [void]$fallback.Add($info)
        } else {
            [void]$preferred.Add($info)
        }
    }

    if ($preferred.Count -gt 0) { return $preferred[0] }
    if ($fallback.Count -gt 0) { return $fallback[0] }
    throw 'No supported Python 3.11 or 3.12 interpreter found (Python 3.14+ is rejected). Install Python 3.11/3.12 or pass -PythonExe.'
}

function Ensure-SubdirJunction {
    param(
        [Parameter(Mandatory = $true)][string]$LinkPath,
        [Parameter(Mandatory = $true)][string]$TargetPath,
        [switch]$AssumeParentRecreated
    )
    if ($AssumeParentRecreated -and $DryRun) {
        Write-Host "[DRY-RUN] Would create Junction: $LinkPath -> $TargetPath" -ForegroundColor DarkCyan
        return
    }
    if (Test-Path -LiteralPath $LinkPath) {
        $existing = Get-Item -LiteralPath $LinkPath -Force
        $isReparse = (($existing.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0)
        if ($isReparse) {
            $cur = @($existing.Target)[0]
            if ($cur -and ([System.IO.Path]::GetFullPath($cur).TrimEnd('\') -ieq [System.IO.Path]::GetFullPath($TargetPath).TrimEnd('\'))) {
                Write-Host "[OK] Junction intact: $LinkPath -> $TargetPath" -ForegroundColor Green
                return
            }
            if ($DryRun) {
                Write-Host "[DRY-RUN] Would rebind Junction: $LinkPath -> $TargetPath" -ForegroundColor DarkCyan
                return
            }
            [System.IO.Directory]::Delete($LinkPath, $false)
        } else {
            throw "Refusing to overwrite non-junction directory at $LinkPath."
        }
    }
    if ($DryRun) {
        Write-Host "[DRY-RUN] Would create Junction: $LinkPath -> $TargetPath" -ForegroundColor DarkCyan
    } else {
        $parent = Split-Path -Parent $LinkPath
        if ($parent -and -not (Test-Path -LiteralPath $parent)) {
            [void][System.IO.Directory]::CreateDirectory($parent)
        }
        [void](New-Item -ItemType Junction -Path $LinkPath -Target $TargetPath)
        Write-Host "[LINK] Created Junction: $LinkPath -> $TargetPath" -ForegroundColor Green
    }
}

Write-Host '======================================================' -ForegroundColor Cyan
Write-Host ("  anima-tagger Bootstrap ({0})" -f ($(if ($DryRun) { 'DRY-RUN' } else { 'LIVE' }))) -ForegroundColor Cyan
Write-Host '======================================================' -ForegroundColor Cyan

# STEP 1: Create empty target directories under paths.animaTaggerEnvRoot FIRST (v3.1 order)
Write-Host '[STEP 1/3] Ensuring target directories under animaTaggerEnvRoot' -ForegroundColor Cyan
$envVenvDir = Join-Path $envRoot '.venv-pixai-gpu'
$envModelsOrigDir = Join-Path (Join-Path $envRoot 'models') 'pixai-tagger-v1.0-original'
$envModelsOnnxDir = Join-Path (Join-Path $envRoot 'models') 'pixai-tagger-v1.0-onnx'

foreach ($d in @($envVenvDir, $envModelsOrigDir, $envModelsOnnxDir)) {
    if (Test-Path -LiteralPath $d) {
        Write-Host "[OK] Exists: $d" -ForegroundColor Green
    } elseif ($DryRun) {
        Write-Host "[DRY-RUN] Would create directory: $d" -ForegroundColor DarkCyan
    } else {
        [void][System.IO.Directory]::CreateDirectory($d)
        Write-Host "[MKDIR] $d" -ForegroundColor Green
    }
}

# STEP 2: Safely unbind legacy models Junction if present, sync code + tokenizer, and create 3 sub-directory Junctions
Write-Host '[STEP 2/3] Ensuring skill files and 3 sub-directory Junctions' -ForegroundColor Cyan
$legacyModelsReparse = $false
if (Test-Path -LiteralPath $modelsDir) {
    $mItem = Get-Item -LiteralPath $modelsDir -Force
    if (($mItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
        $legacyModelsReparse = $true
        if ($DryRun) {
            Write-Host "[DRY-RUN] Detected legacy ReparsePoint at $modelsDir; would safely unbind via [System.IO.Directory]::Delete(..., `$false)" -ForegroundColor DarkCyan
        } else {
            # CRITICAL: NEVER use Remove-Item -Recurse on a junction!
            [System.IO.Directory]::Delete($modelsDir, $false)
            Write-Host "[UNBIND] Safely unbound legacy models junction at $modelsDir" -ForegroundColor Yellow
        }
    }
}

if (-not $DryRun) {
    if (-not (Test-Path -LiteralPath $modelsDir)) {
        [void][System.IO.Directory]::CreateDirectory($modelsDir)
    }
    if (Test-Path -LiteralPath $assetDir) {
        Get-ChildItem -LiteralPath $assetDir -Force | ForEach-Object {
            if ($_.PSIsContainer -and ($_.Name -like '.venv*' -or $_.Name -eq '__pycache__')) { return }
            $dst = Join-Path $skillDir $_.Name
            if ($_.PSIsContainer -and $_.Name -eq 'models') {
                Get-ChildItem -LiteralPath $_.FullName -Force | ForEach-Object {
                    if ($_.Name -like 'pixai-tagger-*') { return }
                    Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $modelsDir $_.Name) -Recurse -Force
                }
            } else {
                Copy-Item -LiteralPath $_.FullName -Destination $dst -Recurse -Force
            }
        }
        Write-Host "[SYNC] Synced anima-tagger code + t5_tokenizer -> $skillDir" -ForegroundColor Green
    }
} else {
    Write-Host "[DRY-RUN] Would sync anima-tagger code + models/t5_tokenizer/tokenizer.json -> $skillDir" -ForegroundColor DarkCyan
}

Ensure-SubdirJunction -LinkPath (Join-Path $skillDir '.venv-pixai-gpu') -TargetPath $envVenvDir
Ensure-SubdirJunction -LinkPath (Join-Path $modelsDir 'pixai-tagger-v1.0-original') -TargetPath $envModelsOrigDir -AssumeParentRecreated:$legacyModelsReparse
Ensure-SubdirJunction -LinkPath (Join-Path $modelsDir 'pixai-tagger-v1.0-onnx') -TargetPath $envModelsOnnxDir -AssumeParentRecreated:$legacyModelsReparse

# STEP 3: Probe Python 3.11 / 3.12 (rejecting 3.14), optionally rebuild venv, and run tools/setup.py
Write-Host '[STEP 3/3] Probing Python 3.11/3.12 and preparing virtual environment' -ForegroundColor Cyan
$pyInfo = Resolve-SupportedPython311Or312 `
    -ExplicitExe $PythonExe `
    -DshRuntimeDir ([string]$cfg.paths.dshRuntimeDir) `
    -AvoidThirdPartyEmbedded ([bool]$RebuildVenv)

Write-Host "[OK] Selected Python $($pyInfo.Version): $($pyInfo.Path)" -ForegroundColor Green

$venvPy = Join-Path $envVenvDir 'Scripts\python.exe'
if ($RebuildVenv) {
    if ($DryRun) {
        Write-Host "[DRY-RUN] Would clear $envVenvDir and recreate venv with $($pyInfo.Path) (detaching any legacy embedded Python dependency)" -ForegroundColor DarkCyan
    } else {
        Write-Host "[REBUILD] Rebuilding venv at $envVenvDir using Python $($pyInfo.Version)..." -ForegroundColor Yellow
        if (Test-Path -LiteralPath $envVenvDir) {
            Get-ChildItem -LiteralPath $envVenvDir -Force | Remove-Item -Recurse -Force
        }
        & $pyInfo.Path -m venv $envVenvDir
        if ($LASTEXITCODE -ne 0) { throw "Failed to recreate venv with $($pyInfo.Path)" }
        Write-Host "[OK] Rebuilt clean venv at $envVenvDir" -ForegroundColor Green
    }
} elseif (-not (Test-Path -LiteralPath $venvPy)) {
    if ($DryRun) {
        Write-Host "[DRY-RUN] Would create venv at $envVenvDir using $($pyInfo.Path)" -ForegroundColor DarkCyan
    } else {
        & $pyInfo.Path -m venv $envVenvDir
        if ($LASTEXITCODE -ne 0) { throw "Failed to create venv with $($pyInfo.Path)" }
        Write-Host "[OK] Created venv at $envVenvDir" -ForegroundColor Green
    }
} else {
    Write-Host "[OK] Existing venv detected: $venvPy (pass -RebuildVenv to recreate)" -ForegroundColor Green
}

$setupScript = Join-Path (Join-Path $skillDir 'tools') 'setup.py'
if ($SkipSetup) {
    Write-Host '[SKIP] tools/setup.py skipped (-SkipSetup).' -ForegroundColor DarkYellow
} elseif ($DryRun) {
    Write-Host "[DRY-RUN] Would run: `"$($pyInfo.Path)`" `"$setupScript`" --device $Device" -ForegroundColor DarkCyan
} else {
    if (-not (Test-Path -LiteralPath $setupScript)) {
        throw "anima-tagger setup script not found: $setupScript"
    }
    & $pyInfo.Path $setupScript --device $Device
    if ($LASTEXITCODE -ne 0) {
        throw "anima-tagger tools/setup.py failed with exit code $LASTEXITCODE"
    }
    Write-Host '[OK] anima-tagger tools/setup.py completed cleanly.' -ForegroundColor Green
}

exit 0
