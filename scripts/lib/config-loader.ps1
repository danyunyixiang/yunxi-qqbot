Set-StrictMode -Version Latest

function Get-RobotRepoRoot {
    param([string]$OverrideRoot = '')
    if ($OverrideRoot) {
        return (Resolve-Path -LiteralPath $OverrideRoot).Path
    }
    $libDir = $PSScriptRoot
    $scriptsDir = Split-Path -Parent $libDir
    return (Split-Path -Parent $scriptsDir)
}

function Read-Utf8Text {
    param([Parameter(Mandatory = $true)][string]$Path)
    return [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
}

function Write-AtomicText {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$Content,
        [switch]$UseCrLf
    )
    $fullPath = [System.IO.Path]::GetFullPath($Path)
    $parent = [System.IO.Path]::GetDirectoryName($fullPath)
    if ($parent -and -not (Test-Path -LiteralPath $parent)) {
        [void][System.IO.Directory]::CreateDirectory($parent)
    }

    $normalized = $Content -replace "`r`n", "`n"
    if ($UseCrLf) {
        $normalized = $normalized -replace "`n", "`r`n"
    }

    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $bytes = $utf8NoBom.GetBytes($normalized)
    $tmpPath = "{0}.{1}.{2}.tmp" -f $fullPath, $PID, ([Guid]::NewGuid().ToString('N').Substring(0, 8))

    try {
        $fs = New-Object System.IO.FileStream(
            $tmpPath,
            [System.IO.FileMode]::CreateNew,
            [System.IO.FileAccess]::Write,
            [System.IO.FileShare]::None
        )
        try {
            $fs.Write($bytes, 0, $bytes.Length)
            $fs.Flush($true)
        } finally {
            $fs.Dispose()
        }

        $delayMs = 25
        $maxRetries = 6
        for ($attempt = 0; ; $attempt++) {
            try {
                if ([System.IO.File]::Exists($fullPath)) {
                    [System.IO.File]::Replace($tmpPath, $fullPath, [NullString]::Value)
                } else {
                    [System.IO.File]::Move($tmpPath, $fullPath)
                }
                break
            } catch [System.IO.IOException] {
                if ($attempt -ge $maxRetries) { throw }
                Start-Sleep -Milliseconds $delayMs
                $delayMs = [Math]::Min($delayMs * 2, 250)
            } catch [System.UnauthorizedAccessException] {
                if ($attempt -ge $maxRetries) { throw }
                Start-Sleep -Milliseconds $delayMs
                $delayMs = [Math]::Min($delayMs * 2, 250)
            }
        }
    } finally {
        if ([System.IO.File]::Exists($tmpPath)) {
            try { [System.IO.File]::Delete($tmpPath) } catch {}
        }
    }
}

function Write-AtomicJson {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)]$Data,
        [int]$Depth = 20
    )
    $json = ($Data | ConvertTo-Json -Depth $Depth) + "`n"
    Write-AtomicText -Path $Path -Content $json
}

function ConvertTo-PosixPath {
    param([AllowEmptyString()][string]$Path = '')
    if (-not $Path) { return '' }
    $posix = $Path.Replace('\', '/')
    if ($posix.Length -gt 3 -and $posix.EndsWith('/')) {
        $posix = $posix.TrimEnd('/')
    }
    return $posix
}

function ConvertTo-JsonEscapedString {
    param([AllowEmptyString()][string]$Value = '')
    if ($null -eq $Value) { return '' }
    $encoded = ConvertTo-Json -InputObject $Value -Compress
    if ($encoded.Length -ge 2 -and $encoded.StartsWith('"') -and $encoded.EndsWith('"')) {
        return $encoded.Substring(1, $encoded.Length - 2)
    }
    return $encoded
}

function Format-YamlScalar {
    param($Value)
    if ($null -eq $Value) { return 'null' }
    if ($Value -is [bool]) {
        if ($Value) { return 'true' } else { return 'false' }
    }
    if ($Value -is [byte] -or $Value -is [int16] -or $Value -is [int32] -or $Value -is [int64] -or
        $Value -is [single] -or $Value -is [double] -or $Value -is [decimal]) {
        return [System.Convert]::ToString($Value, [System.Globalization.CultureInfo]::InvariantCulture)
    }
    $str = [string]$Value
    $escaped = $str.Replace("'", "''")
    return "'$escaped'"
}

function Format-JsonStringArray {
    param($Items)
    $list = New-Object System.Collections.Generic.List[string]
    if ($null -ne $Items) {
        foreach ($item in @($Items)) {
            if ($null -ne $item) {
                $s = [string]$item
                if ($s.Trim().Length -gt 0) {
                    [void]$list.Add($s.Trim())
                }
            }
        }
    }
    if ($list.Count -eq 0) {
        return '[]'
    }
    $parts = New-Object System.Collections.Generic.List[string]
    foreach ($entry in $list) {
        [void]$parts.Add((ConvertTo-Json -InputObject $entry -Compress))
    }
    return '[' + ($parts -join ', ') + ']'
}

function Read-DotEnvFile {
    param([Parameter(Mandatory = $true)][string]$Path)
    $result = @{}
    if (-not (Test-Path -LiteralPath $Path)) {
        return $result
    }
    $raw = Read-Utf8Text -Path $Path
    foreach ($rawLine in ($raw -split "`r?`n")) {
        $line = $rawLine.Trim()
        if (-not $line -or $line.StartsWith('#')) { continue }
        if ($line -match '^export\s+') {
            $line = $line.Substring($Matches[0].Length).Trim()
        }
        $eq = $line.IndexOf('=')
        if ($eq -le 0) { continue }
        $key = $line.Substring(0, $eq).Trim()
        $val = $line.Substring($eq + 1).Trim()
        if ($val.Length -ge 2) {
            if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
                $val = $val.Substring(1, $val.Length - 2)
            }
        }
        if ($key) {
            $result[$key] = $val
        }
    }
    return $result
}

function Get-ObjectPropertyValue {
    param(
        $Object,
        [Parameter(Mandatory = $true)][string]$Name,
        $Default = $null
    )
    if ($null -eq $Object) { return $Default }
    $prop = $Object.PSObject.Properties[$Name]
    if ($null -eq $prop) { return $Default }
    return $prop.Value
}

function Get-ScopeHardWallWorkspaces {
    param([Parameter(Mandatory = $true)]$MachineConfig)
    $workspaceRoot = [string](Get-ObjectPropertyValue $MachineConfig.paths 'workspaceRoot' '')
    $workspaceRoot = $workspaceRoot.TrimEnd('\', '/')
    $qq = $MachineConfig.qq
    $seen = New-Object System.Collections.Generic.HashSet[string]([System.StringComparer]::OrdinalIgnoreCase)
    $list = New-Object System.Collections.Generic.List[string]

    $privateAllow = Get-ObjectPropertyValue $qq 'privateAllow' @()
    foreach ($uin in @($privateAllow)) {
        $u = ([string]$uin).Trim()
        if (-not $u) { continue }
        $path = "$workspaceRoot\私聊_$u"
        if ($seen.Add($path)) {
            [void]$list.Add($path)
        }
    }

    $groupAllow = Get-ObjectPropertyValue $qq 'groupAllow' @()
    foreach ($gid in @($groupAllow)) {
        $g = ([string]$gid).Trim()
        if (-not $g) { continue }
        $path = "$workspaceRoot\群_$g"
        if ($seen.Add($path)) {
            [void]$list.Add($path)
        }
    }

    return ,($list.ToArray())
}

function Build-LlmProvidersYaml {
    param([Parameter(Mandatory = $true)]$LlmConfig)
    $lines = New-Object System.Collections.Generic.List[string]

    $providers = Get-ObjectPropertyValue $LlmConfig 'providers' @()
    foreach ($p in @($providers)) {
        if ($null -eq $p) { continue }
        $pidVal = [string](Get-ObjectPropertyValue $p 'id' '')
        if (-not $pidVal) { continue }
        [void]$lines.Add("      ${pidVal}:")
        [void]$lines.Add("        displayName: $(Format-YamlScalar (Get-ObjectPropertyValue $p 'displayName' $pidVal))")
        [void]$lines.Add("        apiKeyEnv: $(Format-YamlScalar (Get-ObjectPropertyValue $p 'apiKeyEnv' ''))")
        [void]$lines.Add("        api: $(Format-YamlScalar (Get-ObjectPropertyValue $p 'api' 'openai-completions'))")
        [void]$lines.Add("        baseURL: $(Format-YamlScalar (Get-ObjectPropertyValue $p 'baseUrl' ''))")

        $models = Get-ObjectPropertyValue $p 'models' @()
        [void]$lines.Add('        models:')
        foreach ($m in @($models)) {
            if ($null -eq $m) { continue }
            [void]$lines.Add("          - id: $(Format-YamlScalar (Get-ObjectPropertyValue $m 'id' ''))")
            [void]$lines.Add("            name: $(Format-YamlScalar (Get-ObjectPropertyValue $m 'name' ''))")
            $cw = Get-ObjectPropertyValue $m 'contextWindow' $null
            if ($null -ne $cw) {
                [void]$lines.Add("            contextWindow: $(Format-YamlScalar $cw)")
            }
            $mt = Get-ObjectPropertyValue $m 'maxTokens' $null
            if ($null -ne $mt) {
                [void]$lines.Add("            maxTokens: $(Format-YamlScalar $mt)")
            }
            $inp = Get-ObjectPropertyValue $m 'input' $null
            if ($null -ne $inp -and @($inp).Count -gt 0) {
                [void]$lines.Add('            input:')
                foreach ($item in @($inp)) {
                    [void]$lines.Add("              - $(Format-YamlScalar $item)")
                }
            }
            $efforts = Get-ObjectPropertyValue $m 'reasoningEfforts' $null
            if ($null -ne $efforts) {
                [void]$lines.Add('            reasoningEfforts:')
                foreach ($ep in $efforts.PSObject.Properties) {
                    [void]$lines.Add("              $($ep.Name): $(Format-YamlScalar $ep.Value)")
                }
            }
        }

        $idle = Get-ObjectPropertyValue $p 'streamIdleTimeoutMs' $null
        if ($null -ne $idle) {
            [void]$lines.Add("        streamIdleTimeoutMs: $(Format-YamlScalar $idle)")
        }
        $defMax = Get-ObjectPropertyValue $p 'defaultMaxTokens' $null
        if ($null -ne $defMax) {
            [void]$lines.Add("        defaultMaxTokens: $(Format-YamlScalar $defMax)")
        }
    }

    $useMagpie = [bool](Get-ObjectPropertyValue $LlmConfig 'useMagpie' $false)
    $magpie = Get-ObjectPropertyValue $LlmConfig 'magpie' $null
    if ($useMagpie -and $null -ne $magpie) {
        [void]$lines.Add('      magpie:')
        [void]$lines.Add('        displayName: ''Magpie''')
        [void]$lines.Add("        apiKeyEnv: $(Format-YamlScalar (Get-ObjectPropertyValue $magpie 'apiKeyEnv' 'MAGPIE_GATEWAY_KEY'))")
        [void]$lines.Add("        api: 'openai-completions'")
        [void]$lines.Add("        baseURL: $(Format-YamlScalar (Get-ObjectPropertyValue $magpie 'baseUrl' ''))")
        [void]$lines.Add('        models:')
        [void]$lines.Add("          - id: $(Format-YamlScalar (Get-ObjectPropertyValue $magpie 'model' ''))")
        [void]$lines.Add("            name: $(Format-YamlScalar (Get-ObjectPropertyValue $magpie 'modelName' 'Magpie Model'))")
        $mcw = Get-ObjectPropertyValue $magpie 'contextWindow' $null
        if ($null -ne $mcw) {
            [void]$lines.Add("            contextWindow: $(Format-YamlScalar $mcw)")
        }
        $minp = Get-ObjectPropertyValue $magpie 'input' $null
        if ($null -ne $minp -and @($minp).Count -gt 0) {
            [void]$lines.Add('            input:')
            foreach ($item in @($minp)) {
                [void]$lines.Add("              - $(Format-YamlScalar $item)")
            }
        }
        $mefforts = Get-ObjectPropertyValue $magpie 'reasoningEfforts' $null
        if ($null -ne $mefforts) {
            [void]$lines.Add('            reasoningEfforts:')
            foreach ($ep in $mefforts.PSObject.Properties) {
                [void]$lines.Add("              $($ep.Name): $(Format-YamlScalar $ep.Value)")
            }
        }
        $midle = Get-ObjectPropertyValue $magpie 'streamIdleTimeoutMs' $null
        if ($null -ne $midle) {
            [void]$lines.Add("        streamIdleTimeoutMs: $(Format-YamlScalar $midle)")
        }
        $mdefMax = Get-ObjectPropertyValue $magpie 'defaultMaxTokens' $null
        if ($null -ne $mdefMax) {
            [void]$lines.Add("        defaultMaxTokens: $(Format-YamlScalar $mdefMax)")
        }
    }

    if ($lines.Count -eq 0) {
        return '      {}'
    }
    return ($lines -join "`n")
}

function Build-WebSearchBlocksYaml {
    param([Parameter(Mandatory = $true)]$LlmConfig)
    $ws = Get-ObjectPropertyValue $LlmConfig 'webSearch' $null
    $enabled = [bool](Get-ObjectPropertyValue $ws 'enabled' $false)
    if (-not $enabled) {
        return '# web-search disabled in machine config'
    }

    $lines = New-Object System.Collections.Generic.List[string]
    [void]$lines.Add('- id: web-search-deepseek')
    [void]$lines.Add("  name: '@deepseek-ai/dsh-web-search-deepseek'")
    [void]$lines.Add('  config:')
    [void]$lines.Add("    apiKeyEnv: $(Format-YamlScalar (Get-ObjectPropertyValue $ws 'apiKeyEnv' 'MAGPIE_GATEWAY_KEY'))")
    [void]$lines.Add("    baseURL: $(Format-YamlScalar (Get-ObjectPropertyValue $ws 'baseUrl' ''))")
    [void]$lines.Add("    model: $(Format-YamlScalar (Get-ObjectPropertyValue $ws 'model' ''))")
    [void]$lines.Add('- id: web')
    [void]$lines.Add("  name: '@deepseek-ai/dsh-web'")
    [void]$lines.Add('  config:')
    [void]$lines.Add("    fetchProvider: $(Format-YamlScalar (Get-ObjectPropertyValue $ws 'fetchProvider' 'http'))")
    [void]$lines.Add("    searchProvider: $(Format-YamlScalar (Get-ObjectPropertyValue $ws 'searchProvider' 'deepseek-official'))")
    return ($lines -join "`n")
}

function Build-FishVoicesYaml {
    param([Parameter(Mandatory = $true)]$MediaConfig)
    $voices = Get-ObjectPropertyValue $MediaConfig 'fishVoices' @()
    $lines = New-Object System.Collections.Generic.List[string]
    foreach ($v in @($voices)) {
        if ($null -eq $v) { continue }
        [void]$lines.Add("      - name: $(Format-YamlScalar (Get-ObjectPropertyValue $v 'name' ''))")
        [void]$lines.Add("        referenceId: $(Format-YamlScalar (Get-ObjectPropertyValue $v 'referenceId' ''))")
        [void]$lines.Add("        style: $(Format-YamlScalar (Get-ObjectPropertyValue $v 'style' ''))")
        $vol = Get-ObjectPropertyValue $v 'volumeDb' $null
        if ($null -ne $vol) {
            [void]$lines.Add("        volumeDb: $(Format-YamlScalar $vol)")
        }
    }
    if ($lines.Count -eq 0) {
        return '      []'
    }
    return ($lines -join "`n")
}

function Build-ScopeHardWallWorkspacesYaml {
    param([string[]]$Workspaces)
    if (-not $Workspaces -or $Workspaces.Count -eq 0) {
        return '      []'
    }
    $lines = New-Object System.Collections.Generic.List[string]
    foreach ($ws in $Workspaces) {
        [void]$lines.Add("      - $(Format-YamlScalar $ws)")
    }
    return ($lines -join "`n")
}

function Build-TemplateVariables {
    param(
        [Parameter(Mandatory = $true)]$MachineConfig,
        [hashtable]$EnvVars = @{}
    )
    $vars = @{}

    $vars['MACHINE_ID'] = [string](Get-ObjectPropertyValue $MachineConfig 'machineId' '')
    $vars['PROFILE_NAME'] = [string](Get-ObjectPropertyValue $MachineConfig 'profileName' 'qq-chat')

    $pathMap = @{
        'mainRepoRoot'         = 'MAIN_REPO_ROOT'
        'runtimeRoot'          = 'RUNTIME_ROOT'
        'workspaceRoot'        = 'WORKSPACE_ROOT'
        'memoryDir'            = 'MEMORY_DIR'
        'personasPath'         = 'PERSONAS_PATH'
        'stateDir'             = 'STATE_DIR'
        'cacheRoot'            = 'CACHE_ROOT'
        'inboundImageCacheDir' = 'INBOUND_IMAGE_CACHE_DIR'
        'generatedImageDir'    = 'GENERATED_IMAGE_DIR'
        'ttsOutputDir'         = 'TTS_OUTPUT_DIR'
        'backupRoot'           = 'BACKUP_ROOT'
        'dshHome'              = 'DSH_HOME'
        'dshProfileDir'        = 'DSH_PROFILE_DIR'
        'dshComfyUiDataDir'    = 'DSH_COMFYUI_DATA_DIR'
        'dshTaggerSkillDir'    = 'DSH_TAGGER_SKILL_DIR'
        'legacyDshQqDir'       = 'LEGACY_DSH_QQ_DIR'
        'dshRuntimeDir'        = 'DSH_RUNTIME_DIR'
        'dshCmd'               = 'DSH_CMD'
        'dshNodeExe'           = 'DSH_NODE_EXE'
        'dshPnpmCjs'           = 'DSH_PNPM_CJS'
        'napcatDir'            = 'NAPCAT_DIR'
        'napcatConfigDir'      = 'NAPCAT_CONFIG_DIR'
        'comfyuiRoot'          = 'COMFYUI_ROOT'
        'comfyuiOutputDir'     = 'COMFYUI_OUTPUT_DIR'
        'animaTaggerEnvRoot'   = 'ANIMA_TAGGER_ENV_ROOT'
        'taggerPythonPath'     = 'TAGGER_PYTHON_PATH'
        'taggerScriptPath'     = 'TAGGER_SCRIPT_PATH'
        'validatorScriptPath'  = 'VALIDATOR_SCRIPT_PATH'
        'localTtsDir'          = 'LOCAL_TTS_DIR'
        'localTtsPython'       = 'LOCAL_TTS_PYTHON'
    }

    foreach ($k in $pathMap.Keys) {
        $varName = $pathMap[$k]
        $val = [string](Get-ObjectPropertyValue $MachineConfig.paths $k '')
        $vars[$varName] = $val
        $vars["${varName}_POSIX"] = ConvertTo-PosixPath -Path $val
        $vars["${varName}_JSON"] = ConvertTo-JsonEscapedString -Value $val
    }

    # Ports
    $vars['DSH_WEB_PORT'] = [string](Get-ObjectPropertyValue $MachineConfig.ports 'dshWebPort' 3091)
    $vars['ONEBOT_WS_PORT'] = [string](Get-ObjectPropertyValue $MachineConfig.ports 'onebotWsPort' 3001)
    $vars['NAPCAT_WEBUI_PORT'] = [string](Get-ObjectPropertyValue $MachineConfig.ports 'napcatWebUiPort' 6099)
    $vars['COMFYUI_PORT'] = [string](Get-ObjectPropertyValue $MachineConfig.ports 'comfyuiPort' 8188)
    $vars['LOCAL_TTS_PORT'] = [string](Get-ObjectPropertyValue $MachineConfig.ports 'localTtsPort' 7860)
    $vars['PROXY_PORT'] = [string](Get-ObjectPropertyValue $MachineConfig.ports 'proxyPort' 7890)

    # Endpoints
    $vars['DSH_HOST'] = [string](Get-ObjectPropertyValue $MachineConfig.endpoints 'dshHost' '127.0.0.1')
    $vars['ONEBOT_WS_HOST'] = [string](Get-ObjectPropertyValue $MachineConfig.endpoints 'onebotWsHost' '127.0.0.1')
    $vars['ONEBOT_WS_URL'] = [string](Get-ObjectPropertyValue $MachineConfig.endpoints 'onebotWsUrl' '')
    $vars['NAPCAT_WEBUI_HOST'] = [string](Get-ObjectPropertyValue $MachineConfig.endpoints 'napcatWebUiHost' '127.0.0.1')
    $vars['COMFYUI_BASE_URL'] = [string](Get-ObjectPropertyValue $MachineConfig.endpoints 'comfyuiBaseUrl' '')
    $vars['LOCAL_TTS_BASE_URL'] = [string](Get-ObjectPropertyValue $MachineConfig.endpoints 'localTtsBaseUrl' '')
    $vars['FISH_PROXY_URL'] = [string](Get-ObjectPropertyValue $MachineConfig.endpoints 'fishProxyUrl' '')

    # QQ
    $qq = $MachineConfig.qq
    $vars['BOT_UIN'] = [string](Get-ObjectPropertyValue $qq 'botUin' '')
    $vars['OWNER_IDS_JSON'] = Format-JsonStringArray -Items (Get-ObjectPropertyValue $qq 'ownerIds' @())
    $vars['OWNER_LABEL'] = [string](Get-ObjectPropertyValue $qq 'ownerLabel' '')
    $vars['PRIVATE_MODE'] = [string](Get-ObjectPropertyValue $qq 'privateMode' 'allowlist')
    $vars['PRIVATE_ALLOW_JSON'] = Format-JsonStringArray -Items (Get-ObjectPropertyValue $qq 'privateAllow' @())
    $vars['GROUP_MODE'] = [string](Get-ObjectPropertyValue $qq 'groupMode' 'allowlist')
    $vars['GROUP_ALLOW_JSON'] = Format-JsonStringArray -Items (Get-ObjectPropertyValue $qq 'groupAllow' @())
    $vars['REQUIRE_MENTION'] = Format-YamlScalar ([bool](Get-ObjectPropertyValue $qq 'requireMention' $true))
    $vars['REPLY_TO_PRIVATE'] = Format-YamlScalar ([bool](Get-ObjectPropertyValue $qq 'replyToPrivate' $true))

    # Mneme
    $mneme = $MachineConfig.mneme
    $mnemeSource = [string](Get-ObjectPropertyValue $mneme 'source' 'npm')
    $mnemeVersion = [string](Get-ObjectPropertyValue $mneme 'version' '')
    $mnemeTarball = [string](Get-ObjectPropertyValue $mneme 'tarballPath' '')
    $vars['MNEME_VERSION'] = $mnemeVersion
    if ($mnemeSource -eq 'local-tarball') {
        if (-not $mnemeTarball) {
            throw 'mneme.source is "local-tarball" but mneme.tarballPath is empty in machine config.'
        }
        $vars['MNEME_DEPENDENCY_SPEC'] = 'file:' + (ConvertTo-PosixPath -Path $mnemeTarball)
    } else {
        if (-not $mnemeVersion) {
            throw 'mneme.version is empty in machine config.'
        }
        $vars['MNEME_DEPENDENCY_SPEC'] = $mnemeVersion.TrimStart('^', '~')
    }

    # Pinned packages
    $pinned = $MachineConfig.pinnedPackages
    $vars['PINNED_DSH_AGENT_PERSONA'] = ([string](Get-ObjectPropertyValue $pinned 'dsh-agent-persona' '')).TrimStart('^', '~')
    $vars['PINNED_DSH_COMFYUI'] = ([string](Get-ObjectPropertyValue $pinned 'dsh-comfyui' '')).TrimStart('^', '~')
    $vars['PINNED_DSH_CONTEXT'] = ([string](Get-ObjectPropertyValue $pinned 'dsh-context' '')).TrimStart('^', '~')
    $vars['PINNED_DSH_DELETE_TURN'] = ([string](Get-ObjectPropertyValue $pinned 'dsh-delete-turn' '')).TrimStart('^', '~')

    # LLM
    $llm = $MachineConfig.llm
    $vars['LLM_USE_MAGPIE'] = Format-YamlScalar ([bool](Get-ObjectPropertyValue $llm 'useMagpie' $false))
    $vars['LLM_DEFAULT_PROVIDER'] = [string](Get-ObjectPropertyValue $llm 'defaultProvider' '')
    $vars['LLM_DEFAULT_MODEL'] = [string](Get-ObjectPropertyValue $llm 'defaultModel' '')
    $vars['LLM_DEFAULT_REASONING_EFFORT'] = [string](Get-ObjectPropertyValue $llm 'defaultReasoningEffort' 'low')
    $vars['LLM_QQ_PROVIDER'] = [string](Get-ObjectPropertyValue $llm 'qqProvider' '')
    $vars['LLM_QQ_MODEL'] = [string](Get-ObjectPropertyValue $llm 'qqModel' '')
    $vars['LLM_QQ_REASONING_EFFORT'] = [string](Get-ObjectPropertyValue $llm 'qqReasoningEffort' 'low')
    $vars['LLM_MNEME_SUMMARIZE_PROVIDER'] = [string](Get-ObjectPropertyValue $llm 'mnemeSummarizeProvider' '')
    $vars['LLM_MNEME_SUMMARIZE_MODEL'] = [string](Get-ObjectPropertyValue $llm 'mnemeSummarizeModel' '')
    $vars['LLM_MNEME_DREAM_PROVIDER'] = [string](Get-ObjectPropertyValue $llm 'mnemeDreamProvider' '')
    $vars['LLM_MNEME_DREAM_MODEL'] = [string](Get-ObjectPropertyValue $llm 'mnemeDreamModel' '')
    $vars['LLM_MNEME_DREAM_REASONING_EFFORT'] = [string](Get-ObjectPropertyValue $llm 'mnemeDreamReasoningEffort' 'low')
    $vars['LLM_PERSONA_TUNE_PROVIDER'] = [string](Get-ObjectPropertyValue $llm 'personaTuneProvider' '')
    $vars['LLM_PERSONA_TUNE_MODEL'] = [string](Get-ObjectPropertyValue $llm 'personaTuneModel' '')
    $vars['LLM_PROVIDERS_YAML'] = Build-LlmProvidersYaml -LlmConfig $llm
    $vars['WEB_SEARCH_BLOCKS_YAML'] = Build-WebSearchBlocksYaml -LlmConfig $llm

    # Scope hard wall
    $hardWall = Get-ScopeHardWallWorkspaces -MachineConfig $MachineConfig
    $vars['SCOPE_HARD_WALL_WORKSPACES_YAML'] = Build-ScopeHardWallWorkspacesYaml -Workspaces $hardWall

    # Media & ComfyUI
    $media = $MachineConfig.media
    $vars['MEDIA_TTS_BACKEND'] = [string](Get-ObjectPropertyValue $media 'ttsBackend' 'fish')
    $vars['FISH_API_KEY_ENV'] = [string](Get-ObjectPropertyValue $media 'fishApiKeyEnv' 'FISH_AUDIO_API_KEY')
    $vars['FISH_MODEL'] = [string](Get-ObjectPropertyValue $media 'fishModel' 's3-pro-free')
    $vars['FISH_DEFAULT_VOICE_ID'] = [string](Get-ObjectPropertyValue $media 'fishDefaultVoiceId' '')
    $vars['FISH_VOICES_YAML'] = Build-FishVoicesYaml -MediaConfig $media
    $vars['FISH_FORMAT'] = [string](Get-ObjectPropertyValue $media 'fishFormat' 'wav')
    $vars['AUTO_NORMALIZE_VOLUME'] = Format-YamlScalar ([bool](Get-ObjectPropertyValue $media 'autoNormalizeVolume' $true))
    $vars['TARGET_LOUDNESS_DB'] = Format-YamlScalar (Get-ObjectPropertyValue $media 'targetLoudnessDb' -17)
    $vars['FISH_TIMEOUT_MS'] = Format-YamlScalar (Get-ObjectPropertyValue $media 'fishTimeoutMs' 45000)
    $vars['FISH_MAX_RETRIES'] = Format-YamlScalar (Get-ObjectPropertyValue $media 'fishMaxRetries' 2)
    $vars['LOCAL_TTS_MODEL'] = [string](Get-ObjectPropertyValue $media 'localTtsModel' '')
    $vars['LOCAL_TTS_DEFAULT_INSTRUCTIONS'] = [string](Get-ObjectPropertyValue $media 'localTtsDefaultInstructions' '')
    $vars['LOCAL_TTS_TIMEOUT_MS'] = Format-YamlScalar (Get-ObjectPropertyValue $media 'localTtsTimeoutMs' 300000)
    $vars['COMFYUI_API_KEY_ENV'] = [string](Get-ObjectPropertyValue $media 'comfyuiApiKeyEnv' 'COMFYUI_API_KEY')
    $vars['COMFYUI_CONNECT_TIMEOUT_MS'] = Format-YamlScalar (Get-ObjectPropertyValue $media 'comfyuiConnectTimeoutMs' 20000)
    $vars['COMFYUI_TIMEOUT_MS'] = Format-YamlScalar (Get-ObjectPropertyValue $media 'comfyuiTimeoutMs' 480000)

    # Local secrets from .env.local (never hardcoded)
    if ($EnvVars) {
        foreach ($ek in $EnvVars.Keys) {
            $ev = [string]$EnvVars[$ek]
            $vars[$ek] = $ev
            $vars["${ek}_JSON"] = ConvertTo-JsonEscapedString -Value $ev
        }
    }

    return $vars
}

function Load-RobotContext {
    param(
        [string]$RepoRoot = '',
        [string]$Machine = '',
        [switch]$RequireEnv,
        [switch]$AllowMissingConfig
    )
    $root = Get-RobotRepoRoot -OverrideRoot $RepoRoot
    $ptrPath = Join-Path $root '.robot-local.json'
    $envPath = Join-Path $root '.env.local'

    if (-not (Test-Path -LiteralPath $ptrPath)) {
        if ($AllowMissingConfig) {
            return $null
        }
        throw "Local pointer file not found: $ptrPath`nCreate it with { `"privateRepoPath`": `"<path>`", `"machine`": `"<machine-id>`" } (see README.md)."
    }

    $ptr = (Read-Utf8Text -Path $ptrPath) | ConvertFrom-Json
    $privateRepoPath = [string](Get-ObjectPropertyValue $ptr 'privateRepoPath' '')
    if (-not $privateRepoPath) {
        throw "Invalid ${ptrPath}: missing 'privateRepoPath'."
    }
    if (-not [System.IO.Path]::IsPathRooted($privateRepoPath)) {
        $privateRepoPath = [System.IO.Path]::GetFullPath((Join-Path $root $privateRepoPath))
    }
    $machineName = if ($Machine) { $Machine } else { [string](Get-ObjectPropertyValue $ptr 'machine' '') }
    if (-not $machineName) {
        throw "Invalid ${ptrPath}: missing 'machine' and no -Machine parameter provided."
    }

    $machineConfigPath = Join-Path (Join-Path $privateRepoPath 'machines') "$machineName.json"
    if (-not (Test-Path -LiteralPath $machineConfigPath)) {
        if ($AllowMissingConfig) {
            return $null
        }
        throw "Machine config not found: $machineConfigPath"
    }

    $machineConfig = (Read-Utf8Text -Path $machineConfigPath) | ConvertFrom-Json

    $envVars = @{}
    if (Test-Path -LiteralPath $envPath) {
        $envVars = Read-DotEnvFile -Path $envPath
    } elseif ($RequireEnv) {
        throw "Local secrets file not found: $envPath`nCopy .env.example to .env.local and fill in required tokens."
    }

    if ($RequireEnv) {
        $requiredKeys = @('ONEBOT_ACCESS_TOKEN', 'NAPCAT_WEBUI_TOKEN')
        foreach ($rk in $requiredKeys) {
            $val = if ($envVars.ContainsKey($rk)) { [string]$envVars[$rk] } else { '' }
            if (-not $val -or $val.StartsWith('replace_with_')) {
                throw "Required secret '$rk' is missing or still set to a placeholder in $envPath."
            }
        }
    }

    $hardWall = Get-ScopeHardWallWorkspaces -MachineConfig $machineConfig
    $variables = Build-TemplateVariables -MachineConfig $machineConfig -EnvVars $envVars

    return [PSCustomObject]@{
        RepoRoot                = $root
        LocalPointerPath        = $ptrPath
        PrivateRepoPath         = $privateRepoPath
        MachineName             = $machineName
        MachineConfigPath       = $machineConfigPath
        MachineConfig           = $machineConfig
        EnvPath                 = $envPath
        EnvVars                 = $envVars
        ScopeHardWallWorkspaces = $hardWall
        Variables               = $variables
    }
}

function Render-TemplateText {
    param(
        [Parameter(Mandatory = $true)][AllowEmptyString()][string]$Template,
        [Parameter(Mandatory = $true)][hashtable]$Variables,
        [string]$SourceName = '<template>'
    )
    $missing = New-Object System.Collections.Generic.HashSet[string]
    $pattern = [regex]'\$\{\{([A-Za-z0-9_]+)\}\}'

    $evaluator = [System.Text.RegularExpressions.MatchEvaluator]{
        param([System.Text.RegularExpressions.Match]$m)
        $key = $m.Groups[1].Value
        if ($Variables.ContainsKey($key) -and $null -ne $Variables[$key]) {
            return [string]$Variables[$key]
        }
        [void]$missing.Add($m.Value)
        return $m.Value
    }

    $rendered = $pattern.Replace($Template, $evaluator)

    $leftovers = [regex]::Matches($rendered, '\$\{\{[^}]*\}\}')
    foreach ($lm in $leftovers) {
        [void]$missing.Add($lm.Value)
    }

    if ($missing.Count -gt 0) {
        $list = ($missing | Sort-Object) -join ', '
        throw "Unresolved template placeholder(s) in ${SourceName}: $list"
    }

    return $rendered
}

function Render-TemplateFile {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][hashtable]$Variables
    )
    if (-not (Test-Path -LiteralPath $Path)) {
        throw "Template file not found: $Path"
    }
    $raw = Read-Utf8Text -Path $Path
    return Render-TemplateText -Template $raw -Variables $Variables -SourceName $Path
}
