[CmdletBinding()]
param(
  [string]$CodexHome = (Join-Path $env:USERPROFILE ".codex")
)

$ErrorActionPreference = "Stop"
$sourceRoot = [IO.Path]::GetFullPath($CodexHome).TrimEnd('\')
$backupRoot = Join-Path $sourceRoot "log-backups"

do {
  $codexProcesses = @(Get-CimInstance Win32_Process | Where-Object {
    $_.Name -eq "codex.exe" -or ($_.ExecutablePath -and $_.ExecutablePath -like "*\OpenAI.Codex_*")
  })
  if ($codexProcesses.Count) { Start-Sleep -Seconds 1 }
} while ($codexProcesses.Count)

Start-Sleep -Seconds 2
New-Item -ItemType Directory -Path $backupRoot -Force | Out-Null
$backup = Join-Path $backupRoot (Get-Date -Format "yyyyMMdd-HHmmss")
New-Item -ItemType Directory -Path $backup -Force | Out-Null

$moved = @()
foreach ($name in @("logs_2.sqlite", "logs_2.sqlite-wal", "logs_2.sqlite-shm")) {
  $source = [IO.Path]::GetFullPath((Join-Path $sourceRoot $name))
  if (-not $source.StartsWith($sourceRoot + '\', [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing path outside Codex home: $source"
  }
  if (Test-Path -LiteralPath $source) {
    Move-Item -LiteralPath $source -Destination $backup
    $moved += $name
  }
}

@{
  completedAt = (Get-Date).ToString("o")
  backup = $backup
  moved = $moved
} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $backupRoot "last-rotation.json") -Encoding utf8
