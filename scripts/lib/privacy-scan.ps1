param(
    [switch]$Staged,
    [string]$RepoRoot = '',
    [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

. (Join-Path $PSScriptRoot 'config-loader.ps1')

$root = Get-RobotRepoRoot -OverrideRoot $RepoRoot

# Official upstream google/t5-v1_1-xxl SentencePiece tokenizer (verified intact by exact SHA-256).
# Only exempt from noisy float/base64 scans when byte-for-byte identical to the pinned hash.
$PinnedTokenizerRelPath = 'assets/skills/anima-tagger/models/t5_tokenizer/tokenizer.json'
$PinnedTokenizerSha256 = '2432E8AA83414A69884A5CBD54A68F528C042D1F30780AFFBEFCBB85091F022E'

$BinaryExtensions = New-Object System.Collections.Generic.HashSet[string]([System.StringComparer]::OrdinalIgnoreCase)
foreach ($ext in @('.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp', '.wav', '.mp3', '.opus', '.ogg', '.mp4', '.onnx', '.safetensors', '.bin', '.pt', '.pth', '.tgz', '.tar', '.gz', '.zip', '.7z', '.db', '.sqlite', '.sqlite3', '.exe', '.dll', '.node', '.pyd', '.so', '.dylib', '.woff', '.woff2', '.ttf', '.pdf')) {
    [void]$BinaryExtensions.Add($ext)
}

function Get-BytesSha256 {
    param([byte[]]$Bytes)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $hash = $sha.ComputeHash($Bytes)
        return ([System.BitConverter]::ToString($hash)).Replace('-', '')
    } finally {
        $sha.Dispose()
    }
}

function Test-IsBinaryBytes {
    param([byte[]]$Bytes)
    if ($null -eq $Bytes -or $Bytes.Length -eq 0) { return $false }
    $limit = [Math]::Min($Bytes.Length, 8192)
    for ($i = 0; $i -lt $limit; $i++) {
        if ($Bytes[$i] -eq 0) { return $true }
    }
    return $false
}

function Redact-Snippet {
    param([string]$Text)
    if (-not $Text) { return '' }
    $t = $Text.Trim()
    if ($t.Length -le 8) { return '***' }
    return $t.Substring(0, 3) + '***' + $t.Substring($t.Length - 2)
}

function Add-LiteralRule {
    param(
        [System.Collections.Generic.List[object]]$Rules,
        [System.Collections.Generic.HashSet[string]]$Seen,
        [string]$Name,
        [string]$Literal,
        [bool]$IgnoreCase = $true,
        [bool]$DigitBoundary = $false
    )
    if (-not $Literal) { return }
    $trimmed = $Literal.Trim()
    if ($trimmed.Length -lt 4) { return }
    if ($trimmed.StartsWith('replace_with_') -or ($trimmed.StartsWith('<') -and $trimmed.EndsWith('>'))) { return }

    $key = "$Name|$trimmed|$IgnoreCase|$DigitBoundary"
    if (-not $Seen.Add($key)) { return }

    $escaped = [regex]::Escape($trimmed)
    if ($DigitBoundary) {
        $pattern = "(?<![0-9.])$escaped(?![0-9])"
    } else {
        $pattern = $escaped
    }
    $opts = [System.Text.RegularExpressions.RegexOptions]::Compiled
    if ($IgnoreCase) {
        $opts = $opts -bor [System.Text.RegularExpressions.RegexOptions]::IgnoreCase
    }
    [void]$Rules.Add([PSCustomObject]@{
        Name  = $Name
        Regex = New-Object System.Text.RegularExpressions.Regex($pattern, $opts)
    })
}

function Add-PathLiteralVariants {
    param(
        [System.Collections.Generic.List[object]]$Rules,
        [System.Collections.Generic.HashSet[string]]$Seen,
        [string]$Name,
        [string]$RawPath
    )
    if (-not $RawPath) { return }
    $clean = $RawPath.Trim().TrimEnd('\', '/')
    if ($clean.Length -lt 6) { return }
    Add-LiteralRule -Rules $Rules -Seen $Seen -Name $Name -Literal $clean -IgnoreCase $true
    $posix = $clean.Replace('\', '/')
    if ($posix -ne $clean) {
        Add-LiteralRule -Rules $Rules -Seen $Seen -Name "${Name}(posix)" -Literal $posix -IgnoreCase $true
    }
    $jsonEsc = $clean.Replace('\', '\\')
    if ($jsonEsc -ne $clean) {
        Add-LiteralRule -Rules $Rules -Seen $Seen -Name "${Name}(json)" -Literal $jsonEsc -IgnoreCase $true
    }
}

function Add-ParentRootIfPersonal {
    param(
        [System.Collections.Generic.List[object]]$Rules,
        [System.Collections.Generic.HashSet[string]]$Seen,
        [string]$Name,
        [string]$RawPath
    )
    if (-not $RawPath) { return }
    try {
        $parent = Split-Path -Parent ($RawPath.TrimEnd('\', '/'))
        if (-not $parent) { return }
        $parentClean = $parent.TrimEnd('\', '/')
        # Only add parents deeper than drive root (e.g. D:\SomeFolder, not D:)
        if ($parentClean -match '^[A-Za-z]:\\[^\\]+$') {
            Add-PathLiteralVariants -Rules $Rules -Seen $Seen -Name $Name -RawPath $parentClean
        }
    } catch {}
}

function Extract-NonLoopbackHost {
    param([string]$Url)
    if (-not $Url) { return '' }
    try {
        $uri = [System.Uri]$Url
        $h = $uri.Host
        if (-not $h) { return '' }
        if ($h -in @('127.0.0.1', 'localhost', '::1', '0.0.0.0', 'api.fish.audio', 'huggingface.co', 'hf-mirror.com')) {
            return ''
        }
        return $h
    } catch {
        return ''
    }
}

$rules = New-Object System.Collections.Generic.List[object]
$seenKeys = New-Object System.Collections.Generic.HashSet[string]([System.StringComparer]::OrdinalIgnoreCase)

# 1. Generic rules (always active, zero hardcoded personal data)
$genericSpecs = @(
    @{ Name = 'generic:windows-user-path'; Pattern = '(?i)[A-Z]:[\\/]+Users[\\/]+(?!<USER>|example|your[_-]?user|username|runner|user)[A-Za-z0-9._-]{2,}[\\/]'; Options = 'Compiled' },
    @{ Name = 'generic:sk-api-key'; Pattern = '\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}\b'; Options = 'Compiled' },
    @{ Name = 'generic:github-token'; Pattern = '\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b'; Options = 'Compiled' },
    @{ Name = 'generic:google-api-key'; Pattern = '\bAIza[0-9A-Za-z_-]{35}\b'; Options = 'Compiled' },
    @{ Name = 'generic:aws-access-key'; Pattern = '\bAKIA[0-9A-Z]{16}\b'; Options = 'Compiled' },
    @{ Name = 'generic:private-key-pem'; Pattern = '-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----'; Options = 'Compiled' },
    @{ Name = 'generic:dshqq-token'; Pattern = '\bdshqq_[0-9a-fA-F]{16,}\b'; Options = 'Compiled' },
    @{ Name = 'generic:inline-secret-token'; Pattern = '(?i)(?:accessToken|fishApiKey|ONEBOT_ACCESS_TOKEN|NAPCAT_WEBUI_TOKEN)\s*[:=]\s*[''"]?(?!\$\{\{|replace_with_|<|[''"]?\s*(?:$|#|,|\}|\]))[A-Za-z0-9_\-]{12,}[''"]?'; Options = 'Compiled' }
)

foreach ($spec in $genericSpecs) {
    [void]$rules.Add([PSCustomObject]@{
        Name  = $spec.Name
        Regex = New-Object System.Text.RegularExpressions.Regex($spec.Pattern, [System.Text.RegularExpressions.RegexOptions]::Compiled)
    })
}

# 2. Dynamic local literal rules loaded from .robot-local.json -> machines/<machine>.json + .env.local
$loadedContext = $false
$ctx = Load-RobotContext -RepoRoot $root -AllowMissingConfig
if ($null -ne $ctx) {
    $loadedContext = $true
    $cfg = $ctx.MachineConfig

    # QQ UINs & Group IDs
    $qq = $cfg.qq
    if ($null -ne $qq) {
        Add-LiteralRule -Rules $rules -Seen $seenKeys -Name 'local:bot-uin' -Literal ([string](Get-ObjectPropertyValue $qq 'botUin' '')) -IgnoreCase $false -DigitBoundary $true
        foreach ($u in @(Get-ObjectPropertyValue $qq 'ownerIds' @())) {
            Add-LiteralRule -Rules $rules -Seen $seenKeys -Name 'local:owner-uin' -Literal ([string]$u) -IgnoreCase $false -DigitBoundary $true
        }
        foreach ($u in @(Get-ObjectPropertyValue $qq 'privateAllow' @())) {
            Add-LiteralRule -Rules $rules -Seen $seenKeys -Name 'local:private-allow-uin' -Literal ([string]$u) -IgnoreCase $false -DigitBoundary $true
        }
        foreach ($g in @(Get-ObjectPropertyValue $qq 'groupAllow' @())) {
            Add-LiteralRule -Rules $rules -Seen $seenKeys -Name 'local:group-allow-id' -Literal ([string]$g) -IgnoreCase $false -DigitBoundary $true
        }
    }

    # Personal voice IDs
    $media = $cfg.media
    if ($null -ne $media) {
        Add-LiteralRule -Rules $rules -Seen $seenKeys -Name 'local:fish-voice-id' -Literal ([string](Get-ObjectPropertyValue $media 'fishDefaultVoiceId' '')) -IgnoreCase $true
        foreach ($v in @(Get-ObjectPropertyValue $media 'fishVoices' @())) {
            Add-LiteralRule -Rules $rules -Seen $seenKeys -Name 'local:fish-voice-id' -Literal ([string](Get-ObjectPropertyValue $v 'referenceId' '')) -IgnoreCase $true
        }
    }

    # Non-loopback private LLM gateway domains
    $llm = $cfg.llm
    if ($null -ne $llm) {
        foreach ($p in @(Get-ObjectPropertyValue $llm 'providers' @())) {
            $h = Extract-NonLoopbackHost -Url ([string](Get-ObjectPropertyValue $p 'baseUrl' ''))
            if ($h) { Add-LiteralRule -Rules $rules -Seen $seenKeys -Name 'local:llm-host' -Literal $h -IgnoreCase $true }
        }
        $mh = Extract-NonLoopbackHost -Url ([string](Get-ObjectPropertyValue (Get-ObjectPropertyValue $llm 'magpie' $null) 'baseUrl' ''))
        if ($mh) { Add-LiteralRule -Rules $rules -Seen $seenKeys -Name 'local:magpie-host' -Literal $mh -IgnoreCase $true }
        $wh = Extract-NonLoopbackHost -Url ([string](Get-ObjectPropertyValue (Get-ObjectPropertyValue $llm 'webSearch' $null) 'baseUrl' ''))
        if ($wh) { Add-LiteralRule -Rules $rules -Seen $seenKeys -Name 'local:websearch-host' -Literal $wh -IgnoreCase $true }
    }

    # Local machine paths and derived user profile segment
    $paths = $cfg.paths
    if ($null -ne $paths) {
        $pathKeysToBlock = @(
            'mainRepoRoot', 'runtimeRoot', 'backupRoot', 'dshHome',
            'dshRuntimeDir', 'napcatDir', 'comfyuiRoot', 'animaTaggerEnvRoot', 'localTtsDir'
        )
        foreach ($pk in $pathKeysToBlock) {
            $pv = [string](Get-ObjectPropertyValue $paths $pk '')
            if ($pv) {
                Add-PathLiteralVariants -Rules $rules -Seen $seenKeys -Name "local:path:$pk" -RawPath $pv
            }
        }
        Add-ParentRootIfPersonal -Rules $rules -Seen $seenKeys -Name 'local:root:runtime-parent' -RawPath ([string](Get-ObjectPropertyValue $paths 'runtimeRoot' ''))
        Add-ParentRootIfPersonal -Rules $rules -Seen $seenKeys -Name 'local:root:repo-parent' -RawPath ([string](Get-ObjectPropertyValue $paths 'mainRepoRoot' ''))
        # Also block immediate grandparent of mainRepoRoot if depth >= 3 (e.g. D:\personal-dir)
        $mainRepo = [string](Get-ObjectPropertyValue $paths 'mainRepoRoot' '')
        if ($mainRepo) {
            try {
                $p1 = Split-Path -Parent ($mainRepo.TrimEnd('\', '/'))
                if ($p1) {
                    Add-ParentRootIfPersonal -Rules $rules -Seen $seenKeys -Name 'local:root:repo-grandparent' -RawPath $p1
                }
            } catch {}
        }

        $dshHome = [string](Get-ObjectPropertyValue $paths 'dshHome' '')
        if ($dshHome -match '[\\/]Users[\\/]([^\\/]+)') {
            $userName = $Matches[1]
            Add-LiteralRule -Rules $rules -Seen $seenKeys -Name 'local:user-profile-name' -Literal $userName -IgnoreCase $true -DigitBoundary $true
        }
    }

    # Extra user-configured privacy blocks
    $priv = Get-ObjectPropertyValue $cfg 'privacy' $null
    if ($null -ne $priv) {
        foreach ($extra in @(Get-ObjectPropertyValue $priv 'extraLiteralBlocks' @())) {
            Add-LiteralRule -Rules $rules -Seen $seenKeys -Name 'local:extra-block' -Literal ([string]$extra) -IgnoreCase $true
        }
    }

    # Local .env.local secret values
    if ($ctx.EnvVars) {
        foreach ($ek in $ctx.EnvVars.Keys) {
            $ev = [string]$ctx.EnvVars[$ek]
            if ($ev.Length -ge 6 -and -not $ev.StartsWith('replace_with_')) {
                Add-LiteralRule -Rules $rules -Seen $seenKeys -Name "local:env:$ek" -Literal $ev -IgnoreCase $false
            }
        }
    }
} elseif ($env:USERPROFILE -and $env:USERPROFILE -match '[\\/]Users[\\/]([^\\/]+)') {
    Add-LiteralRule -Rules $rules -Seen $seenKeys -Name 'env:user-profile-name' -Literal $Matches[1] -IgnoreCase $true -DigitBoundary $true
}

function Get-GitFileList {
    param([string]$GitRoot, [bool]$OnlyStaged)
    $prevOutEnc = [Console]::OutputEncoding
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    try {
        if ($OnlyStaged) {
            $raw = & git -C $GitRoot -c core.quotepath=false diff --cached --name-only --diff-filter=ACMR 2>&1
        } else {
            $raw = & git -C $GitRoot -c core.quotepath=false ls-files --cached --others --exclude-standard 2>&1
        }
        if ($LASTEXITCODE -ne 0) {
            throw "git file listing failed: $($raw -join "`n")"
        }
        $seen = New-Object System.Collections.Generic.HashSet[string]([System.StringComparer]::OrdinalIgnoreCase)
        $list = New-Object System.Collections.Generic.List[string]
        foreach ($line in @($raw)) {
            $s = ([string]$line).Trim()
            if ($s -and $seen.Add($s)) { [void]$list.Add($s) }
        }
        return ,($list.ToArray())
    } finally {
        [Console]::OutputEncoding = $prevOutEnc
    }
}

function Read-StagedFileBytes {
    param([string]$GitRoot, [string]$RelPath)
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = 'git'
    $psi.Arguments = "-C `"$GitRoot`" show `":$RelPath`""
    $psi.UseShellExecute = $false
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.CreateNoWindow = $true

    $proc = [System.Diagnostics.Process]::Start($psi)
    $ms = New-Object System.IO.MemoryStream
    try {
        $proc.StandardOutput.BaseStream.CopyTo($ms)
        $stderr = $proc.StandardError.ReadToEnd()
        $proc.WaitForExit()
        if ($proc.ExitCode -ne 0) {
            throw "git show :$RelPath failed: $stderr"
        }
        return ,($ms.ToArray())
    } finally {
        $ms.Dispose()
        $proc.Dispose()
    }
}

$files = Get-GitFileList -GitRoot $root -OnlyStaged ([bool]$Staged)
$findings = New-Object System.Collections.Generic.List[object]
$scannedTextFiles = 0
$skippedBinaryFiles = 0
$verifiedPinnedFiles = 0

foreach ($relPath in $files) {
    $normRel = $relPath.Replace('\', '/')
    $ext = [System.IO.Path]::GetExtension($normRel)
    if ($BinaryExtensions.Contains($ext)) {
        $skippedBinaryFiles++
        continue
    }

    $bytes = $null
    if ($Staged) {
        $bytes = Read-StagedFileBytes -GitRoot $root -RelPath $normRel
    } else {
        $absPath = Join-Path $root ($normRel.Replace('/', '\'))
        if (-not (Test-Path -LiteralPath $absPath -PathType Leaf)) { continue }
        $bytes = [System.IO.File]::ReadAllBytes($absPath)
    }

    if (Test-IsBinaryBytes -Bytes $bytes) {
        $skippedBinaryFiles++
        continue
    }

    # Check pinned upstream tokenizer integrity: skip noisy float/BPE scan ONLY when SHA-256 matches exact upstream hash
    if ($normRel -ieq $PinnedTokenizerRelPath) {
        $sha = Get-BytesSha256 -Bytes $bytes
        if ($sha -ieq $PinnedTokenizerSha256) {
            $verifiedPinnedFiles++
            continue
        }
    }

    $scannedTextFiles++
    $text = [System.Text.Encoding]::UTF8.GetString($bytes)
    $lines = $text -split "`r?`n"

    for ($i = 0; $i -lt $lines.Count; $i++) {
        $lineText = $lines[$i]
        if (-not $lineText) { continue }
        foreach ($rule in $rules) {
            $m = $rule.Regex.Match($lineText)
            if ($m.Success) {
                [void]$findings.Add([PSCustomObject]@{
                    File    = $normRel
                    Line    = ($i + 1)
                    Rule    = $rule.Name
                    Snippet = Redact-Snippet -Text $m.Value
                })
            }
        }
    }
}

$modeLabel = if ($Staged) { 'staged' } else { 'tracked' }

if ($findings.Count -gt 0) {
    Write-Host "[PRIVACY-SCAN FAIL] Found $($findings.Count) potential leak(s) in $modeLabel files:" -ForegroundColor Red
    foreach ($f in $findings) {
        Write-Host ("  - {0}:{1}  [{2}]  match={3}" -f $f.File, $f.Line, $f.Rule, $f.Snippet) -ForegroundColor Red
    }
    exit 1
}

if (-not $Quiet) {
    $ctxNote = if ($loadedContext) { "local-rules=loaded ($($rules.Count) total rules)" } else { "local-rules=absent (generic-only, $($rules.Count) rules)" }
    Write-Host "[PRIVACY-SCAN OK] mode=$modeLabel files=$($files.Count) text=$scannedTextFiles pinned=$verifiedPinnedFiles binarySkipped=$skippedBinaryFiles $ctxNote" -ForegroundColor Green
}
exit 0
