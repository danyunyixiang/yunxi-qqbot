param(
    [switch]$SkipNapCat,
    [switch]$SkipDsh,
    [switch]$WithLocalTts,
    [int]$DshPort = 0,
    [int]$TtsPort = 0,
    [string]$QuickLoginUin = '',
    [string]$ProfileName = '',
    [string]$Machine = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

. (Join-Path (Join-Path $PSScriptRoot 'lib') 'config-loader.ps1')

$ctx = Load-RobotContext -Machine $Machine
$cfg = $ctx.MachineConfig

$resolvedProfile = if ($ProfileName) { $ProfileName } else { [string]$cfg.profileName }
$resolvedDshPort = if ($DshPort -gt 0) { $DshPort } else { [int]$cfg.ports.dshWebPort }
$resolvedTtsPort = if ($TtsPort -gt 0) { $TtsPort } else { [int]$cfg.ports.localTtsPort }
$resolvedUin = if ($QuickLoginUin) { $QuickLoginUin } else { [string]$cfg.qq.botUin }
$dshHost = [string](Get-ObjectPropertyValue $cfg.endpoints 'dshHost' '127.0.0.1')
$napcatWebUiPort = [int](Get-ObjectPropertyValue $cfg.ports 'napcatWebUiPort' 6099)
$napcatWebUiHost = [string](Get-ObjectPropertyValue $cfg.endpoints 'napcatWebUiHost' '127.0.0.1')
$onebotWsUrl = [string](Get-ObjectPropertyValue $cfg.endpoints 'onebotWsUrl' '')
$fishProxyUrl = [string](Get-ObjectPropertyValue $cfg.endpoints 'fishProxyUrl' '')

$robotRoot = [string]$cfg.paths.runtimeRoot
$stateDir = [string]$cfg.paths.stateDir
$napcatDir = [string]$cfg.paths.napcatDir
$napcatNode = Join-Path $napcatDir 'node.exe'
$napcatBat = Join-Path $napcatDir 'napcat.bat'
$ttsDir = [string](Get-ObjectPropertyValue $cfg.paths 'localTtsDir' '')
$ttsPython = [string](Get-ObjectPropertyValue $cfg.paths 'localTtsPython' '')
$dshCmd = [string](Get-ObjectPropertyValue $cfg.paths 'dshCmd' '')

if (-not $dshCmd -or -not (Test-Path -LiteralPath $dshCmd)) {
    $found = Get-Command dsh -ErrorAction SilentlyContinue
    if ($found) { $dshCmd = $found.Source } else { throw "dsh command not found (checked '$dshCmd' and PATH)." }
}

function Test-PortListening {
    param([int]$Port)
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    return ($null -ne $conn)
}

Write-Host '====================================================' -ForegroundColor Cyan
Write-Host ("  yunxi-qqbot Launcher (Profile: {0})" -f $resolvedProfile) -ForegroundColor Cyan
Write-Host '====================================================' -ForegroundColor Cyan

# 1. Start NapCat Headless Shell (single-process mode + auto quick-login)
if (-not $SkipNapCat) {
    $napProcs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        $_.ExecutablePath -eq $napcatNode
    }
    if ($napProcs) {
        Write-Host "[OK] NapCat is already running (PID: $(($napProcs.ProcessId) -join ', '))." -ForegroundColor Green
    } else {
        if (-not (Test-Path -LiteralPath $napcatBat)) {
            throw "NapCat launcher not found: $napcatBat"
        }
        Write-Host "[..] Starting NapCat headless shell (single-process, quick-login: $resolvedUin)..." -ForegroundColor Yellow
        Start-Process -FilePath 'cmd.exe' `
            -ArgumentList "/k title NapCat-QQ-Protocol & set `"NAPCAT_DISABLE_MULTI_PROCESS=1`" & set `"NAPCAT_QUICK_ACCOUNT=$resolvedUin`" & cd /d `"$napcatDir`" & `"$napcatBat`" -q $resolvedUin" `
            -WorkingDirectory $napcatDir
        Start-Sleep -Seconds 3
    }
}

# 2. Optional Local Qwen3-TTS API (-WithLocalTts); default uses Fish Audio cloud API
if ($WithLocalTts) {
    if (Test-PortListening -Port $resolvedTtsPort) {
        Write-Host "[OK] Local Qwen-TTS API is already listening on port $resolvedTtsPort." -ForegroundColor Green
    } elseif (-not $ttsPython -or -not (Test-Path -LiteralPath $ttsPython)) {
        Write-Host "[WARN] Local TTS venv python not found: $ttsPython (skipping local TTS)" -ForegroundColor DarkYellow
    } else {
        Write-Host "[..] Starting local Qwen3-TTS headless API on http://127.0.0.1:$resolvedTtsPort ..." -ForegroundColor Yellow
        Start-Process -FilePath 'cmd.exe' `
            -ArgumentList "/k title Qwen-TTS-API-:$resolvedTtsPort & cd /d `"$ttsDir`" & `"$ttsPython`" launch.py --api --nowebui --skip-check --server-name 127.0.0.1 --server-port $resolvedTtsPort" `
            -WorkingDirectory $ttsDir
    }
} else {
    Write-Host "[OK] TTS backend: Fish Audio cloud API (proxy: $fishProxyUrl) - local TTS skipped." -ForegroundColor DarkCyan
}

# 3. Start isolated DSH profile on dedicated port
if (-not $SkipDsh) {
    if (Test-PortListening -Port $resolvedDshPort) {
        Write-Host "[OK] DSH profile '$resolvedProfile' is already listening on port $resolvedDshPort." -ForegroundColor Green
    } else {
        if (-not (Test-Path -LiteralPath $robotRoot)) {
            [void][System.IO.Directory]::CreateDirectory($robotRoot)
        }
        Write-Host "[..] Starting DSH profile '$resolvedProfile' on http://${dshHost}:${resolvedDshPort} ..." -ForegroundColor Yellow
        Start-Process -FilePath 'cmd.exe' `
            -ArgumentList "/k title DSH-$resolvedProfile-:$resolvedDshPort & cd /d `"$robotRoot`" & `"$dshCmd`" --profile `"$resolvedProfile`" --port $resolvedDshPort" `
            -WorkingDirectory $robotRoot
    }
}

Write-Host ''
Write-Host 'Key Endpoints & Paths:' -ForegroundColor Cyan
Write-Host "  - NapCat Quick   : $resolvedUin (single-process mode)"
Write-Host "  - NapCat WebUI   : http://${napcatWebUiHost}:${napcatWebUiPort}"
Write-Host "  - OneBot 11 WS   : $onebotWsUrl"
Write-Host "  - DSH Web UI     : http://${dshHost}:${resolvedDshPort}  (Settings -> QQ Core / QQ Media / Persona / Mneme / ComfyUI)"
Write-Host "  - Runtime State  : $stateDir"
Write-Host "  - Bot Sandbox    : $robotRoot"
exit 0
