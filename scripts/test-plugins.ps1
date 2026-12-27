param(
    [string]$Filter = '',
    [string]$Plugin = '',
    [string]$NodeExe = '',
    [switch]$SkipLoaderSelfTest
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoRoot = Split-Path -Parent $ScriptDir

function Resolve-NodeExecutable {
    param([string]$ExplicitNode, [string]$Root)
    if ($ExplicitNode) {
        if (-not (Test-Path -LiteralPath $ExplicitNode)) {
            throw "Specified Node executable not found: $ExplicitNode"
        }
        return $ExplicitNode
    }

    $localPtr = Join-Path $Root '.robot-local.json'
    if (Test-Path -LiteralPath $localPtr) {
        try {
            $ptr = [System.IO.File]::ReadAllText($localPtr, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
            if ($ptr.privateRepoPath -and $ptr.machine) {
                $machineFile = Join-Path (Join-Path $ptr.privateRepoPath 'machines') "$($ptr.machine).json"
                if (Test-Path -LiteralPath $machineFile) {
                    $cfg = [System.IO.File]::ReadAllText($machineFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
                    if ($cfg.paths -and $cfg.paths.dshNodeExe -and (Test-Path -LiteralPath $cfg.paths.dshNodeExe)) {
                        return [string]$cfg.paths.dshNodeExe
                    }
                }
            }
        } catch {
            Write-Host "[WARN] Could not resolve bundled Node from local config; falling back to PATH: $($_.Exception.Message)" -ForegroundColor DarkYellow
        }
    }

    $cmd = Get-Command node -ErrorAction SilentlyContinue
    if ($cmd) {
        return $cmd.Source
    }
    throw 'Node.js executable not found (neither in machine config paths.dshNodeExe nor in PATH).'
}

$resolvedNode = Resolve-NodeExecutable -ExplicitNode $NodeExe -Root $RepoRoot
$loaderPath = Join-Path (Join-Path $ScriptDir 'lib') 'dsh-test-loader.mjs'
if (-not (Test-Path -LiteralPath $loaderPath)) {
    throw "Test loader not found: $loaderPath"
}
$loaderUri = ([System.Uri]$loaderPath).AbsoluteUri

$testFiles = New-Object System.Collections.Generic.List[string]

if (-not $SkipLoaderSelfTest) {
    $selfTest = Join-Path (Join-Path $ScriptDir 'lib') 'dsh-test-loader.test.mjs'
    if (Test-Path -LiteralPath $selfTest) {
        if (-not $Filter -or ($selfTest -like "*$Filter*")) {
            [void]$testFiles.Add($selfTest)
        }
    }
}

if (-not $Plugin) {
    $repoContractsTest = Join-Path (Join-Path $ScriptDir 'lib') 'repo-contracts.test.mjs'
    if (Test-Path -LiteralPath $repoContractsTest) {
        if (-not $Filter -or ($repoContractsTest -like "*$Filter*")) {
            [void]$testFiles.Add($repoContractsTest)
        }
    }
}

$pluginsRoot = Join-Path $RepoRoot 'plugins'
if (Test-Path -LiteralPath $pluginsRoot) {
    $pluginDirs = Get-ChildItem -LiteralPath $pluginsRoot -Directory -ErrorAction SilentlyContinue | Sort-Object Name
    foreach ($dir in $pluginDirs) {
        if ($Plugin -and ($dir.Name -ne $Plugin)) {
            continue
        }
        $testDir = Join-Path $dir.FullName 'test'
        if (-not (Test-Path -LiteralPath $testDir)) {
            continue
        }
        $found = Get-ChildItem -LiteralPath $testDir -Filter '*.test.mjs' -File -Recurse -ErrorAction SilentlyContinue | Sort-Object FullName
        foreach ($f in $found) {
            if (-not $Filter -or ($f.FullName -like "*$Filter*")) {
                [void]$testFiles.Add($f.FullName)
            }
        }
    }
}

$nodeVersion = (& $resolvedNode --version 2>&1 | Out-String).Trim()
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  yunxi-qqbot Plugin Test Runner" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "Node   : $resolvedNode ($nodeVersion)"
Write-Host "Loader : $loaderPath"
Write-Host "Files  : $($testFiles.Count)"
Write-Host ''

if ($testFiles.Count -eq 0) {
    Write-Host '[WARN] No test files matched.' -ForegroundColor DarkYellow
    exit 0
}

$failed = New-Object System.Collections.Generic.List[string]
$passed = 0

foreach ($file in $testFiles) {
    $rel = $file
    if ($file.StartsWith($RepoRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
        $rel = $file.Substring($RepoRoot.Length).TrimStart('\', '/')
    }
    Write-Host "[RUN] $rel" -ForegroundColor Yellow
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    & $resolvedNode --import $loaderUri --test $file
    $exitCode = $LASTEXITCODE
    $sw.Stop()
    if ($exitCode -ne 0) {
        Write-Host "[FAIL] $rel (exit=$exitCode, $($sw.ElapsedMilliseconds)ms)" -ForegroundColor Red
        [void]$failed.Add($rel)
    } else {
        Write-Host "[PASS] $rel ($($sw.ElapsedMilliseconds)ms)" -ForegroundColor Green
        $passed++
    }
}

Write-Host ''
Write-Host '--------------------------------------------------'
Write-Host ("Summary: total={0}, passed={1}, failed={2}" -f $testFiles.Count, $passed, $failed.Count)
if ($failed.Count -gt 0) {
    Write-Host 'Failed test files:' -ForegroundColor Red
    foreach ($f in $failed) {
        Write-Host "  - $f" -ForegroundColor Red
    }
    exit 1
}
exit 0
