[CmdletBinding()]
param(
  # По умолчанию берём пакет приложения рядом со скриптом, чтобы копия проекта
  # работала из любой папки.
  [string]$Workspace = (Join-Path $PSScriptRoot "..\code")
)

$ErrorActionPreference = "Stop"
$root = [IO.Path]::GetFullPath($Workspace).TrimEnd('\')
$current = [IO.Path]::GetFullPath((Join-Path $root "release-desktop"))
$next = [IO.Path]::GetFullPath((Join-Path $root "release-desktop-next"))
$expectedPrefix = $root + '\'
foreach ($path in @($current, $next)) {
  if (-not $path.StartsWith($expectedPrefix, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Refusing path outside workspace: $path"
  }
}
if (-not (Test-Path -LiteralPath (Join-Path $next "win-unpacked\NN Browser.exe"))) {
  throw "Verified replacement build is missing"
}

do {
  $running = @(Get-CimInstance Win32_Process | Where-Object {
    $_.Name -eq "NN Browser.exe" -and $_.ExecutablePath -and
      [IO.Path]::GetFullPath($_.ExecutablePath).StartsWith($current + '\', [StringComparison]::OrdinalIgnoreCase)
  })
  if ($running.Count) { Start-Sleep -Seconds 1 }
} while ($running.Count)

Start-Sleep -Seconds 1
$retired = Join-Path $root ("release-desktop-retired-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
try {
  if (Test-Path -LiteralPath $current) { Move-Item -LiteralPath $current -Destination $retired }
  Move-Item -LiteralPath $next -Destination $current
  if (Test-Path -LiteralPath $retired) {
    $resolvedRetired = [IO.Path]::GetFullPath($retired)
    if (-not $resolvedRetired.StartsWith($expectedPrefix, [StringComparison]::OrdinalIgnoreCase)) {
      throw "Refusing cleanup outside workspace: $resolvedRetired"
    }
    Remove-Item -LiteralPath $resolvedRetired -Recurse -Force
  }
  @{ completedAt = (Get-Date).ToString("o"); promoted = $current } |
    ConvertTo-Json | Set-Content -LiteralPath (Join-Path $root "release-desktop-promotion.json") -Encoding utf8
} catch {
  if (-not (Test-Path -LiteralPath $current) -and (Test-Path -LiteralPath $retired)) {
    Move-Item -LiteralPath $retired -Destination $current
  }
  throw
}
