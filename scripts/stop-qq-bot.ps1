param(
    [int]$DshPort = 0,
    [int]$TtsPort = 0,
    [string]$ProfileName = '',
    [switch]$DshOnly,
    [string]$Machine = ''
)

$ErrorActionPreference = 'Continue'
Set-StrictMode -Version Latest
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

. (Join-Path (Join-Path $PSScriptRoot 'lib') 'config-loader.ps1')

$ctx = Load-RobotContext -Machine $Machine
$cfg = $ctx.MachineConfig

$resolvedProfile = if ($ProfileName) { $ProfileName } else { [string]$cfg.profileName }
$resolvedDshPort = if ($DshPort -gt 0) { $DshPort } else { [int]$cfg.ports.dshWebPort }
$resolvedTtsPort = if ($TtsPort -gt 0) { $TtsPort } else { [int]$cfg.ports.localTtsPort }
$napcatNode = Join-Path ([string]$cfg.paths.napcatDir) 'node.exe'
$ttsPython = [string](Get-ObjectPropertyValue $cfg.paths 'localTtsPython' '')

$escapedProfile = [regex]::Escape($resolvedProfile)
$profileArgRegex = "--profile\s+[`"']?$escapedProfile[`"']?(?:\s|$)"
$windowTitleRegex = "DSH-$escapedProfile-"

function Test-PortListening {
    param([int]$Port)
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    return ($null -ne $conn)
}

function Stop-PidTree {
    param([int[]]$Pids, [string]$Label)
    $all = New-Object System.Collections.Generic.HashSet[int]
    foreach ($p in @($Pids)) {
        if ($p -gt 0 -and $p -ne $PID) { [void]$all.Add($p) }
    }
    if ($all.Count -eq 0) { return $false }

    $allProcs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue
    $changed = $true
    while ($changed) {
        $changed = $false
        foreach ($proc in $allProcs) {
            if ($all.Contains([int]$proc.ParentProcessId) -and -not $all.Contains([int]$proc.ProcessId) -and [int]$proc.ProcessId -ne $PID) {
                [void]$all.Add([int]$proc.ProcessId)
                $changed = $true
            }
        }
    }

    foreach ($pidItem in ($all | Sort-Object -Descending)) {
        Write-Host "[..] Stopping $Label process PID=$pidItem ..." -ForegroundColor Yellow
        Stop-Process -Id $pidItem -Force -ErrorAction SilentlyContinue
    }
    return $true
}

Write-Host '==================================================' -ForegroundColor Cyan
Write-Host ("  Stopping yunxi-qqbot (Profile: {0}, Targeted)" -f $resolvedProfile) -ForegroundColor Cyan
Write-Host '==================================================' -ForegroundColor Cyan

# 1. Stop ONLY the targeted DSH profile (never affects other profiles such as dshNext)
$dshProcs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    ($_.ProcessId -ne $PID) -and ($null -ne $_.CommandLine) -and (
        ($_.Name -match '^(DeepSeek Harness|node|cmd)\.exe$' -and $_.CommandLine -match $profileArgRegex) -or
        ($_.Name -eq 'cmd.exe' -and $_.CommandLine -match $windowTitleRegex)
    )
}
$portConn = Get-NetTCPConnection -LocalPort $resolvedDshPort -State Listen -ErrorAction SilentlyContinue
$dshPids = New-Object System.Collections.Generic.List[int]
foreach ($proc in @($dshProcs)) {
    if ($null -ne $proc -and $proc.ProcessId) { [void]$dshPids.Add([int]$proc.ProcessId) }
}
foreach ($conn in @($portConn)) {
    if ($null -ne $conn -and $conn.OwningProcess) { [void]$dshPids.Add([int]$conn.OwningProcess) }
}
$uniqueDshPids = @($dshPids | Sort-Object -Unique)

if (Stop-PidTree -Pids $uniqueDshPids -Label "DSH $resolvedProfile") {
    $waited = 0.0
    while ((Test-PortListening -Port $resolvedDshPort) -and $waited -lt 12) {
        Start-Sleep -Milliseconds 500
        $waited += 0.5
    }
    if (Test-PortListening -Port $resolvedDshPort) {
        Write-Host "[WARN] Port $resolvedDshPort is still listening after 12s." -ForegroundColor Red
    } else {
        Write-Host "[OK] DSH '$resolvedProfile' stopped and port $resolvedDshPort released." -ForegroundColor Green
    }
} else {
    Write-Host "[--] No running DSH '$resolvedProfile' process found." -ForegroundColor DarkGray
}

if ($DshOnly) { exit 0 }

# 2. Stop ONLY local Qwen-TTS venv python process (never touches ComfyUI or other Python processes)
$ttsProcs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    ($_.ProcessId -ne $PID) -and (
        ($ttsPython -and $_.ExecutablePath -eq $ttsPython) -or
        ($_.Name -eq 'cmd.exe' -and $null -ne $_.CommandLine -and $_.CommandLine -match 'Qwen-TTS-API-')
    )
}
$ttsConn = Get-NetTCPConnection -LocalPort $resolvedTtsPort -State Listen -ErrorAction SilentlyContinue
$ttsPids = New-Object System.Collections.Generic.List[int]
foreach ($proc in @($ttsProcs)) {
    if ($null -ne $proc -and $proc.ProcessId) { [void]$ttsPids.Add([int]$proc.ProcessId) }
}
foreach ($conn in @($ttsConn)) {
    if ($null -ne $conn -and $conn.OwningProcess) { [void]$ttsPids.Add([int]$conn.OwningProcess) }
}
$uniqueTtsPids = @($ttsPids | Sort-Object -Unique)

if (Stop-PidTree -Pids $uniqueTtsPids -Label 'Qwen-TTS') {
    Write-Host '[OK] Qwen-TTS stopped.' -ForegroundColor Green
} else {
    Write-Host '[--] No running Qwen-TTS process found.' -ForegroundColor DarkGray
}

# 3. Stop ONLY NapCat bundled node.exe & its launcher cmd (never kills desktop QQ.exe)
$napProcs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    ($_.ProcessId -ne $PID) -and (
        ($_.ExecutablePath -eq $napcatNode) -or
        ($_.Name -eq 'cmd.exe' -and $null -ne $_.CommandLine -and $_.CommandLine -match 'NapCat-QQ-Protocol')
    )
}
$napPids = New-Object System.Collections.Generic.List[int]
foreach ($proc in @($napProcs)) {
    if ($null -ne $proc -and $proc.ProcessId) { [void]$napPids.Add([int]$proc.ProcessId) }
}
$uniqueNapPids = @($napPids | Sort-Object -Unique)

if (Stop-PidTree -Pids $uniqueNapPids -Label 'NapCat') {
    Write-Host '[OK] NapCat stopped (desktop QQ untouched).' -ForegroundColor Green
} else {
    Write-Host '[--] No running NapCat process found.' -ForegroundColor DarkGray
}
exit 0
