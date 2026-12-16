param(
    [int]$DshPort = 0,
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
$dshHost = [string](Get-ObjectPropertyValue $cfg.endpoints 'dshHost' '127.0.0.1')

$stopScript = Join-Path $PSScriptRoot 'stop-qq-bot.ps1'
$startScript = Join-Path $PSScriptRoot 'start-qq-bot.ps1'

function Test-PortListening {
    param([int]$Port)
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    return ($null -ne $conn)
}

Write-Host "[1/3] Stopping DSH profile '$resolvedProfile' only (keeping NapCat online)..." -ForegroundColor Yellow
& "$stopScript" -DshPort $resolvedDshPort -ProfileName $resolvedProfile -Machine $ctx.MachineName -DshOnly

if (Test-PortListening -Port $resolvedDshPort) {
    throw "Port $resolvedDshPort is still occupied; aborting restart to avoid conflict."
}

Write-Host "[2/3] Starting DSH profile '$resolvedProfile'..." -ForegroundColor Yellow
& "$startScript" -SkipNapCat -DshPort $resolvedDshPort -ProfileName $resolvedProfile -Machine $ctx.MachineName

Write-Host "[3/3] Waiting for DSH profile '$resolvedProfile' on http://${dshHost}:${resolvedDshPort} ..." -ForegroundColor Yellow
$waited = 0
while (-not (Test-PortListening -Port $resolvedDshPort) -and $waited -lt 25) {
    Start-Sleep -Seconds 1
    $waited += 1
}

if (Test-PortListening -Port $resolvedDshPort) {
    Write-Host "[OK] DSH profile '$resolvedProfile' restarted successfully on http://${dshHost}:${resolvedDshPort} (${waited}s)." -ForegroundColor Green
    exit 0
} else {
    Write-Host "[WARN] DSH window launched, but port $resolvedDshPort is not ready yet after ${waited}s. Check the DSH-$resolvedProfile window." -ForegroundColor DarkYellow
    exit 1
}
