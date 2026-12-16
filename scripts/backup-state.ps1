param(
    [string]$Tag = '',
    [string]$BackupRoot = '',
    [switch]$SkipChatLogs,
    [switch]$SkipStickers,
    [string]$Machine = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

. (Join-Path (Join-Path $PSScriptRoot 'lib') 'config-loader.ps1')

$ctx = Load-RobotContext -Machine $Machine
$cfg = $ctx.MachineConfig

$resolvedBackupRoot = if ($BackupRoot) { $BackupRoot } else { [string]$cfg.paths.backupRoot }
if (-not $resolvedBackupRoot) {
    throw 'Backup root is empty. Set paths.backupRoot in machine config or pass -BackupRoot.'
}

function Resolve-PythonForSqlite {
    param([string]$DshRuntimeDir)
    if ($DshRuntimeDir) {
        $bundled = Join-Path $DshRuntimeDir 'primary-runtime\dependencies\python\python.exe'
        if (Test-Path -LiteralPath $bundled) { return $bundled }
    }
    $py = Get-Command python -ErrorAction SilentlyContinue
    if ($py -and $py.Source -notmatch 'WindowsApps') { return $py.Source }
    $pyLauncher = Get-Command py -ErrorAction SilentlyContinue
    if ($pyLauncher) {
        $exe = (& py -3 -c "import sys; print(sys.executable)" 2>$null | Out-String).Trim()
        if ($exe -and (Test-Path -LiteralPath $exe)) { return $exe }
    }
    throw 'Python 3 executable not found for SQLite VACUUM INTO online backup.'
}

function Copy-FilePreservingRelative {
    param(
        [string]$SourceFile,
        [string]$DestFile,
        [ref]$CountRef,
        [ref]$BytesRef
    )
    $parent = Split-Path -Parent $DestFile
    if ($parent -and -not (Test-Path -LiteralPath $parent)) {
        [void][System.IO.Directory]::CreateDirectory($parent)
    }
    Copy-Item -LiteralPath $SourceFile -Destination $DestFile -Force
    $len = (Get-Item -LiteralPath $DestFile).Length
    $CountRef.Value = $CountRef.Value + 1
    $BytesRef.Value = $BytesRef.Value + $len
}

$stamp = (Get-Date).ToString('yyyy-MM-dd_HHmmss')
$folderName = if ($Tag) { "${stamp}-${Tag}" } else { $stamp }
$backupDir = Join-Path $resolvedBackupRoot $folderName
[void][System.IO.Directory]::CreateDirectory($backupDir)

$pythonExe = Resolve-PythonForSqlite -DshRuntimeDir ([string]$cfg.paths.dshRuntimeDir)

Write-Host '======================================================' -ForegroundColor Cyan
Write-Host '  yunxi-qqbot Online State Backup (SQLite VACUUM INTO)' -ForegroundColor Cyan
Write-Host '======================================================' -ForegroundColor Cyan
Write-Host "Machine    : $($ctx.MachineName)"
Write-Host "BackupDir  : $backupDir"
Write-Host "Python     : $pythonExe"
Write-Host ''

# 1. Online consistent SQLite snapshots via Python sqlite3 (mode=ro + busy_timeout=10000 + VACUUM INTO + integrity_check)
$memoryRoot = Split-Path -Parent ([string]$cfg.paths.memoryDir)
if (-not $memoryRoot -or -not (Test-Path -LiteralPath $memoryRoot)) {
    $memoryRoot = [string]$cfg.paths.memoryDir
}

$sqliteHelper = @'
import hashlib, json, os, pathlib, sqlite3, sys
from urllib.parse import quote

mem_root = pathlib.Path(sys.argv[1]).resolve()
out_root = pathlib.Path(sys.argv[2]).resolve()
results = []

if mem_root.exists():
    exts = {'.db', '.sqlite', '.sqlite3'}
    for path in sorted(mem_root.rglob('*')):
        if not path.is_file() or path.suffix.lower() not in exts:
            continue
        rel = path.relative_to(mem_root)
        dest = out_root / 'robot' / 'memory' / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        uri = 'file:' + quote(str(path).replace('\\', '/'), safe=':/') + '?mode=ro'
        conn = sqlite3.connect(uri, uri=True, timeout=10.0)
        try:
            conn.execute('PRAGMA busy_timeout = 10000;')
            escaped_dest = str(dest).replace("'", "''")
            conn.execute(f"VACUUM INTO '{escaped_dest}';")
        finally:
            conn.close()

        vconn = sqlite3.connect(str(dest))
        try:
            row = vconn.execute('PRAGMA integrity_check;').fetchone()
            integrity = row[0] if row else 'unknown'
        finally:
            vconn.close()

        h = hashlib.sha256()
        with dest.open('rb') as fh:
            for chunk in iter(lambda: fh.read(1024 * 1024), b''):
                h.update(chunk)

        results.append({
            'sourcePath': str(path),
            'backupRelPath': str(dest.relative_to(out_root)).replace('\\', '/'),
            'sizeBytes': dest.stat().st_size,
            'sha256': h.hexdigest(),
            'integrityCheck': integrity,
            'sqliteVersion': sqlite3.sqlite_version,
        })
        if integrity != 'ok':
            sys.stderr.write(f'SQLite integrity_check failed for {dest}: {integrity}\n')
            sys.exit(2)

print(json.dumps(results, ensure_ascii=False))
'@

$sqliteJson = & $pythonExe -c $sqliteHelper $memoryRoot $backupDir
if ($LASTEXITCODE -ne 0) {
    throw "SQLite online backup failed with exit code $LASTEXITCODE"
}
$sqliteRecords = @($sqliteJson | ConvertFrom-Json)
foreach ($rec in $sqliteRecords) {
    Write-Host ("[SQLITE OK] {0} ({1} bytes, integrity={2})" -f $rec.backupRelPath, $rec.sizeBytes, $rec.integrityCheck) -ForegroundColor Green
}

# 2. Copy non-SQLite memory files (mneme MD/manifests, personas.json; skip live .db/.db-wal/.db-shm)
$counts = [ordered]@{
    sqliteDatabases = $sqliteRecords.Count
    memoryFiles     = 0
    stateFiles      = 0
    stickers        = 0
    chatLogs        = 0
    profileConfigs  = 0
}
$totalBytes = [int64]0
foreach ($rec in $sqliteRecords) { $totalBytes += [int64]$rec.sizeBytes }

if (Test-Path -LiteralPath $memoryRoot) {
    $memCount = 0
    $memBytes = [int64]0
    Get-ChildItem -LiteralPath $memoryRoot -Recurse -File -Force | ForEach-Object {
        $nameLower = $_.Name.ToLowerInvariant()
        if ($nameLower -match '\.(db|sqlite|sqlite3)(-wal|-shm|-journal)?$') { return }
        $rel = $_.FullName.Substring($memoryRoot.Length).TrimStart('\', '/')
        $dst = Join-Path (Join-Path $backupDir 'robot\memory') $rel
        Copy-FilePreservingRelative -SourceFile $_.FullName -DestFile $dst -CountRef ([ref]$memCount) -BytesRef ([ref]$memBytes)
    }
    $counts.memoryFiles = $memCount
    $totalBytes += $memBytes
}

$personasPath = [string]$cfg.paths.personasPath
if ($personasPath -and (Test-Path -LiteralPath $personasPath)) {
    $pDst = Join-Path $backupDir 'robot\memory\personas.json'
    if (-not (Test-Path -LiteralPath $pDst)) {
        $c = 0; $b = [int64]0
        Copy-FilePreservingRelative -SourceFile $personasPath -DestFile $pDst -CountRef ([ref]$c) -BytesRef ([ref]$b)
        $counts.memoryFiles += $c
        $totalBytes += $b
    }
}

# 3. Copy state/ (sessions.json, schedules.json, *.overrides.json, etc.)
$stateDir = [string]$cfg.paths.stateDir
if ($stateDir -and (Test-Path -LiteralPath $stateDir)) {
    $stCount = 0; $stBytes = [int64]0
    Get-ChildItem -LiteralPath $stateDir -Recurse -File -Force | ForEach-Object {
        $rel = $_.FullName.Substring($stateDir.Length).TrimStart('\', '/')
        $dst = Join-Path (Join-Path $backupDir 'robot\state') $rel
        Copy-FilePreservingRelative -SourceFile $_.FullName -DestFile $dst -CountRef ([ref]$stCount) -BytesRef ([ref]$stBytes)
    }
    $counts.stateFiles = $stCount
    $totalBytes += $stBytes
}

# 4. Copy workspace stickers & sticker catalog
$workspaceRoot = [string]$cfg.paths.workspaceRoot
if (-not $SkipStickers -and $workspaceRoot -and (Test-Path -LiteralPath $workspaceRoot)) {
    $stkCount = 0; $stkBytes = [int64]0
    $stickerDir = Join-Path $workspaceRoot '表情包'
    if (Test-Path -LiteralPath $stickerDir) {
        Get-ChildItem -LiteralPath $stickerDir -Recurse -File -Force | ForEach-Object {
            $rel = $_.FullName.Substring($stickerDir.Length).TrimStart('\', '/')
            $dst = Join-Path (Join-Path $backupDir 'robot\workspace\表情包') $rel
            Copy-FilePreservingRelative -SourceFile $_.FullName -DestFile $dst -CountRef ([ref]$stkCount) -BytesRef ([ref]$stkBytes)
        }
    }
    $stickerIndex = Join-Path $workspaceRoot '表情包收藏.json'
    if (Test-Path -LiteralPath $stickerIndex) {
        $dst = Join-Path $backupDir 'robot\workspace\表情包收藏.json'
        Copy-FilePreservingRelative -SourceFile $stickerIndex -DestFile $dst -CountRef ([ref]$stkCount) -BytesRef ([ref]$stkBytes)
    }
    $counts.stickers = $stkCount
    $totalBytes += $stkBytes
}

# 5. Copy workspace/*/聊天记录/*.md
if (-not $SkipChatLogs -and $workspaceRoot -and (Test-Path -LiteralPath $workspaceRoot)) {
    $logCount = 0; $logBytes = [int64]0
    Get-ChildItem -LiteralPath $workspaceRoot -Directory -Force -ErrorAction SilentlyContinue | ForEach-Object {
        $chatDir = Join-Path $_.FullName '聊天记录'
        if (-not (Test-Path -LiteralPath $chatDir)) { return }
        $peerName = $_.Name
        Get-ChildItem -LiteralPath $chatDir -Filter '*.md' -Recurse -File -Force -ErrorAction SilentlyContinue | ForEach-Object {
            $rel = $_.FullName.Substring($chatDir.Length).TrimStart('\', '/')
            $dst = Join-Path (Join-Path (Join-Path (Join-Path $backupDir 'robot\workspace') $peerName) '聊天记录') $rel
            Copy-FilePreservingRelative -SourceFile $_.FullName -DestFile $dst -CountRef ([ref]$logCount) -BytesRef ([ref]$logBytes)
        }
    }
    $counts.chatLogs = $logCount
    $totalBytes += $logBytes
}

# 6. Snapshot profile cordis.patch.yml
$patchFile = Join-Path ([string]$cfg.paths.dshProfileDir) 'cordis.patch.yml'
if (Test-Path -LiteralPath $patchFile) {
    $cfgCount = 0; $cfgBytes = [int64]0
    Copy-FilePreservingRelative -SourceFile $patchFile -DestFile (Join-Path $backupDir 'profile\cordis.patch.yml') -CountRef ([ref]$cfgCount) -BytesRef ([ref]$cfgBytes)
    $counts.profileConfigs = $cfgCount
    $totalBytes += $cfgBytes
}

# 7. Write MANIFEST.json atomically
$manifest = [ordered]@{
    schemaVersion   = 1
    createdAt       = (Get-Date).ToString('o')
    machineId       = $ctx.MachineName
    profileName     = [string]$cfg.profileName
    backupDir       = $backupDir
    sqliteDatabases = @($sqliteRecords)
    counts          = $counts
    totalBytes      = $totalBytes
}
$manifestPath = Join-Path $backupDir 'MANIFEST.json'
Write-AtomicJson -Path $manifestPath -Data $manifest -Depth 20

Write-Host ''
Write-Host ("[BACKUP OK] Snapshot saved to {0}" -f $backupDir) -ForegroundColor Green
Write-Host ("  SQLite DBs : {0} (all integrity_check=ok)" -f $counts.sqliteDatabases)
Write-Host ("  Memory/State/Stickers/ChatLogs/Config : {0}/{1}/{2}/{3}/{4}" -f $counts.memoryFiles, $counts.stateFiles, $counts.stickers, $counts.chatLogs, $counts.profileConfigs)
Write-Host ("  Manifest   : {0}" -f $manifestPath)
exit 0
