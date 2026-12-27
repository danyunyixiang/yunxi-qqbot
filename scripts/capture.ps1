param(
    [switch]$DryRun,
    [switch]$SkipOverrides,
    [switch]$SkipPersonas,
    [string]$Machine = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

. (Join-Path (Join-Path $PSScriptRoot 'lib') 'config-loader.ps1')

$ctx = Load-RobotContext -Machine $Machine
$cfg = $ctx.MachineConfig

# Strict field whitelists (v3.1 architecture Section Four + repo-scaffold contract)
$CoreAllowedKeys = @(
    'provider', 'model', 'reasoningEffort',
    'ownerIds', 'ownerLabel', 'requireMention', 'replyToPrivate',
    'privateMode', 'privateAllow', 'groupMode', 'groupAllow',
    'directPrompt', 'groupPrompt',
    'mergeWindowMs', 'groupContextMaxMessages', 'groupContextMaxAgeMinutes',
    'forwardMaxDepth', 'forwardMaxMessages', 'forwardMaxChars',
    'maxTurnMs', 'textChunkLimit', 'splitDelayMs',
    'bubbleSplitEnabled', 'bubbleSplitInGroup', 'bubbleMaxParts', 'bubbleDelayMinMs', 'bubbleDelayMaxMs',
    'maxMessagesPerTurn', 'dedupeWindowMs',
    'showToolResults', 'chatLog',
    'contextGuard', 'contextSwapRatio', 'contextSwapMinTokens', 'contextMemoryKeep',
    'proactiveEnabled', 'proactiveGroupEnabled',
    'proactiveSilentMinMs', 'proactiveSilentMaxMs', 'proactiveBackoffFactor',
    'proactiveMaxConsecutiveUnanswered', 'proactiveMaxPerDay', 'proactiveQuietHours',
    'scheduleMisfireGraceMs', 'scheduleMaxPerPeer', 'scheduleMaxTotal',
    'imageRatePrivateUnlimited', 'imageRateGroupGapSec', 'imageRateGroupMaxPerHour',
    'maxPrivateInboundImages', 'maxGroupInboundImages',
    'debug'
)

$MediaAllowedKeys = @(
    'ttsBackend', 'fishApiKeyEnv', 'fishModel', 'fishDefaultVoiceId', 'fishVoices',
    'fishFormat', 'autoNormalizeVolume', 'targetLoudnessDb', 'fishProxyUrl',
    'fishTimeoutMs', 'fishMaxRetries',
    'localTtsDefaultInstructions', 'localTtsTimeoutMs',
    'enableReminderDebounce', 'reminderCooldownTurns', 'reminderRefreshTurns',
    'imageRatePrivateUnlimited', 'imageRateGroupGapSec', 'imageRateGroupMaxPerHour',
    'maxTtsCacheFiles', 'maxGeneratedImages',
    'maxPrivateTtsCacheFiles', 'maxGroupTtsCacheFiles',
    'maxPrivateGeneratedImages', 'maxGroupGeneratedImages'
)

# Explicit forbidden fields guard: MUST NEVER enter overrides templates
$ForbiddenKeys = New-Object System.Collections.Generic.HashSet[string]([System.StringComparer]::OrdinalIgnoreCase)
foreach ($fk in @(
    'accessToken', 'fishApiKey', 'wsUrl', 'selfId',
    'runtimeRoot', 'workspaceRoot', 'imageCacheDir', 'stateDir',
    'ttsOutputDir', 'generatedImageDir', 'stickerWorkspaceDir',
    'taggerPythonPath', 'taggerScriptPath', 'validatorScriptPath',
    'preset', 'cwd'
)) {
    [void]$ForbiddenKeys.Add($fk)
}

function Capture-OverrideFile {
    param(
        [Parameter(Mandatory = $true)][string]$Label,
        [Parameter(Mandatory = $true)][string]$SourcePath,
        [Parameter(Mandatory = $true)][string]$DestPath,
        [Parameter(Mandatory = $true)][string[]]$AllowedKeys
    )
    if (-not (Test-Path -LiteralPath $SourcePath)) {
        Write-Host "[SKIP] $Label runtime override not found: $SourcePath" -ForegroundColor DarkYellow
        return
    }

    $rawObj = (Read-Utf8Text -Path $SourcePath) | ConvertFrom-Json
    $allowedSet = New-Object System.Collections.Generic.HashSet[string]([System.StringComparer]::Ordinal)
    foreach ($ak in $AllowedKeys) { [void]$allowedSet.Add($ak) }

    $forbiddenHits = New-Object System.Collections.Generic.List[string]
    $droppedUnknown = New-Object System.Collections.Generic.List[string]

    foreach ($prop in $rawObj.PSObject.Properties) {
        if ($ForbiddenKeys.Contains($prop.Name)) {
            [void]$forbiddenHits.Add($prop.Name)
        } elseif (-not $allowedSet.Contains($prop.Name)) {
            [void]$droppedUnknown.Add($prop.Name)
        }
    }

    if ($forbiddenHits.Count -gt 0) {
        Write-Host ("[WARN] {0}: stripped FORBIDDEN key(s) that must never enter overrides: {1}" -f $Label, ($forbiddenHits -join ', ')) -ForegroundColor Red
    }
    if ($droppedUnknown.Count -gt 0) {
        Write-Host ("[INFO] {0}: ignored non-whitelisted key(s): {1}" -f $Label, ($droppedUnknown -join ', ')) -ForegroundColor DarkYellow
    }

    # Deterministic key ordering matching whitelist order
    $filtered = [ordered]@{}
    foreach ($ak in $AllowedKeys) {
        $p = $rawObj.PSObject.Properties[$ak]
        if ($null -ne $p) {
            if ($ForbiddenKeys.Contains($ak)) {
                throw "Internal guard error: forbidden key '$ak' cannot be in whitelist."
            }
            $filtered[$ak] = $p.Value
        }
    }

    # Double-check zero forbidden keys survived in output
    foreach ($k in $filtered.Keys) {
        if ($ForbiddenKeys.Contains($k)) {
            throw "Safety guard aborted capture: forbidden key '$k' detected in filtered output for $Label."
        }
    }

    $json = ($filtered | ConvertTo-Json -Depth 20) + "`n"
    if ($DryRun) {
        Write-Host ("[DRY-RUN] Would capture {0} ({1} keys) -> {2}" -f $Label, $filtered.Count, $DestPath) -ForegroundColor DarkCyan
    } else {
        Write-AtomicText -Path $DestPath -Content $json
        Write-Host ("[CAPTURED] {0} ({1} keys) -> {2}" -f $Label, $filtered.Count, $DestPath) -ForegroundColor Green
    }
}

function Capture-PersonasFile {
    param(
        [Parameter(Mandatory = $true)][string]$SourcePath,
        [Parameter(Mandatory = $true)][string]$DestPath
    )
    if (-not (Test-Path -LiteralPath $SourcePath)) {
        Write-Host "[SKIP] Runtime personas.json not found: $SourcePath" -ForegroundColor DarkYellow
        return
    }

    # Validate JSON first, then format deterministically before reverse-templating paths
    $parsed = (Read-Utf8Text -Path $SourcePath) | ConvertFrom-Json
    $formatted = ($parsed | ConvertTo-Json -Depth 30) + "`n"

    # Replace longest machine path first so workspaceRoot is matched before runtimeRoot
    $replacements = @(
        @{ Literal = (ConvertTo-JsonEscapedString -Value ([string]$cfg.paths.workspaceRoot)); Placeholder = '${{WORKSPACE_ROOT_JSON}}' },
        @{ Literal = (ConvertTo-JsonEscapedString -Value ([string]$cfg.paths.runtimeRoot));   Placeholder = '${{RUNTIME_ROOT_JSON}}' }
    ) | Sort-Object { $_.Literal.Length } -Descending

    $templated = $formatted
    foreach ($rep in $replacements) {
        if ($rep.Literal) {
            $pattern = [regex]::Escape($rep.Literal)
            $templated = [regex]::Replace($templated, $pattern, { param($m) $rep.Placeholder }, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
        }
    }

    if ($DryRun) {
        Write-Host "[DRY-RUN] Would capture personas.json -> $DestPath" -ForegroundColor DarkCyan
    } else {
        Write-AtomicText -Path $DestPath -Content $templated
        Write-Host "[CAPTURED] personas.json -> $DestPath" -ForegroundColor Green
    }
}

Write-Host '======================================================' -ForegroundColor Cyan
Write-Host ("  yunxi-qqbot Capture ({0})" -f ($(if ($DryRun) { 'DRY-RUN' } else { 'LIVE' }))) -ForegroundColor Cyan
Write-Host '======================================================' -ForegroundColor Cyan

$stateDir = [string]$cfg.paths.stateDir
$privateOverridesDir = Join-Path $ctx.PrivateRepoPath 'overrides'

if (-not $SkipOverrides) {
    Capture-OverrideFile -Label 'qq-core.overrides' `
        -SourcePath (Join-Path $stateDir 'qq-core.overrides.json') `
        -DestPath (Join-Path $privateOverridesDir 'qq-core.overrides.json.tmpl') `
        -AllowedKeys $CoreAllowedKeys

    Capture-OverrideFile -Label 'qq-media.overrides' `
        -SourcePath (Join-Path $stateDir 'qq-media.overrides.json') `
        -DestPath (Join-Path $privateOverridesDir 'qq-media.overrides.json.tmpl') `
        -AllowedKeys $MediaAllowedKeys
}

if (-not $SkipPersonas) {
    Capture-PersonasFile -SourcePath ([string]$cfg.paths.personasPath) -DestPath (Join-Path $ctx.PrivateRepoPath 'personas.json.tmpl')
}

Write-Host ''
Write-Host ("Next step: inspect changes with  git -C `"{0}`" diff" -f $ctx.PrivateRepoPath) -ForegroundColor Cyan
exit 0
