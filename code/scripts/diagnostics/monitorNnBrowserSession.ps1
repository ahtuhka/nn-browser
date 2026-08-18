param(
  [Parameter(Mandatory = $true)]
  [string]$OutputDirectory,
  [int]$DurationMinutes = 60,
  [int]$SampleSeconds = 3
)

$ErrorActionPreference = "Stop"
# Свой Electron узнаём по пути пакета приложения рядом со скриптом, а не по имени
# конкретной папки на диске: копия проекта работает откуда угодно.
$appRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot "..\..")).TrimEnd('\')
$userData = Join-Path $env:APPDATA "nn-runtime"
$samplesPath = Join-Path $OutputDirectory "browser-samples.ndjson"
$accountChangesPath = Join-Path $OutputDirectory "account-space-changes.ndjson"
$metadataPath = Join-Path $OutputDirectory "monitor-metadata.json"
$donePath = Join-Path $OutputDirectory "DONE.json"
$stopPath = Join-Path $OutputDirectory "STOP"
$accountPath = Join-Path $userData "account-spaces.v1.json"
$startedAt = [DateTimeOffset]::Now
$deadline = $startedAt.AddMinutes($DurationMinutes)

New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null

if (-not ([System.Management.Automation.PSTypeName]"NnMonitor.NativeMethods").Type) {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
namespace NnMonitor {
  public static class NativeMethods {
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  }
}
"@
}

function Get-ProcessType([string]$commandLine) {
  if ($commandLine -match "--type=([^ ]+)") { return $Matches[1] }
  return "browser"
}

function Get-ForegroundProcessId {
  $window = [NnMonitor.NativeMethods]::GetForegroundWindow()
  [uint32]$processId = 0
  [void][NnMonitor.NativeMethods]::GetWindowThreadProcessId($window, [ref]$processId)
  return [int]$processId
}

function Get-TrackedFiles {
  $paths = @(
    (Join-Path $userData "runtime-sessions.v2.sqlite"),
    (Join-Path $userData "runtime-sessions.v2.sqlite-wal"),
    (Join-Path $userData "runtime-sessions.v2.sqlite-shm"),
    (Join-Path $userData "account-spaces.v1.json"),
    (Join-Path $userData "browser-profile.v1.json"),
    (Join-Path $userData "candidate-crm\latest.v1.enc"),
    (Join-Path $userData "candidate-crm\autopilot-events.v1.ndjson"),
    (Join-Path $userData "candidate-crm\situation-analytics.v1.sqlite"),
    (Join-Path $userData "candidate-crm\situation-analytics.v1.sqlite-wal"),
    (Join-Path $userData "logs\browser-errors.log")
  )
  return @($paths | ForEach-Object {
    if (Test-Path -LiteralPath $_) {
      $item = Get-Item -LiteralPath $_
      [ordered]@{
        path = $item.FullName.Substring($userData.Length)
        length = $item.Length
        mtime = $item.LastWriteTimeUtc.ToString("o")
      }
    }
  })
}

function Write-Ndjson([string]$path, $value) {
  $line = $value | ConvertTo-Json -Compress -Depth 8
  [System.IO.File]::AppendAllText($path, $line + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))
}

$metadata = [ordered]@{
  startedAt = $startedAt.ToString("o")
  deadline = $deadline.ToString("o")
  monitorPid = $PID
  userData = $userData
  sampleSeconds = $SampleSeconds
  durationMinutes = $DurationMinutes
  outputDirectory = $OutputDirectory
}
$metadata | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $metadataPath -Encoding utf8

$iteration = 0
$lastAccountDocument = $null
while ([DateTimeOffset]::Now -lt $deadline -and -not (Test-Path -LiteralPath $stopPath)) {
  $sampleStarted = [DateTimeOffset]::Now
  try {
    $cim = @(Get-CimInstance Win32_Process | Where-Object {
      $_.Name -eq "electron.exe" -and $_.CommandLine -like "*$appRoot*"
    })
    $root = $cim | Where-Object { $_.CommandLine -notmatch "--type=" } | Sort-Object CreationDate | Select-Object -First 1
    $trackedIds = [System.Collections.Generic.HashSet[int]]::new()
    if ($root) {
      [void]$trackedIds.Add([int]$root.ProcessId)
      do {
        $before = $trackedIds.Count
        foreach ($row in $cim) {
          if ($trackedIds.Contains([int]$row.ParentProcessId)) { [void]$trackedIds.Add([int]$row.ProcessId) }
        }
      } while ($trackedIds.Count -gt $before)
    }

    $processes = @($cim | Where-Object { $trackedIds.Contains([int]$_.ProcessId) } | ForEach-Object {
      $row = $_
      $process = Get-Process -Id $row.ProcessId -ErrorAction SilentlyContinue
      if ($process) {
        [ordered]@{
          pid = [int]$row.ProcessId
          ppid = [int]$row.ParentProcessId
          type = Get-ProcessType $row.CommandLine
          cpu_s = [math]::Round($process.CPU, 3)
          working_set = [long]$process.WorkingSet64
          private_bytes = [long]$process.PrivateMemorySize64
          handles = [int]$process.HandleCount
          threads = [int]$process.Threads.Count
          responding = [bool]$process.Responding
          window = [string]$process.MainWindowTitle
        }
      }
    })

    $network = @()
    if ($iteration % [math]::Max(1, [int](15 / $SampleSeconds)) -eq 0 -and $trackedIds.Count -gt 0) {
      try {
        $network = @(Get-NetTCPConnection -ErrorAction Stop | Where-Object { $trackedIds.Contains([int]$_.OwningProcess) } |
          Group-Object OwningProcess, State, RemoteAddress, RemotePort | ForEach-Object {
            $first = $_.Group[0]
            [ordered]@{
              pid = [int]$first.OwningProcess
              state = [string]$first.State
              remote_address = [string]$first.RemoteAddress
              remote_port = [int]$first.RemotePort
              count = [int]$_.Count
            }
          })
      } catch {
        $network = @([ordered]@{ error = $_.Exception.GetType().Name })
      }
    }

    $foregroundPid = Get-ForegroundProcessId
    $foreground = Get-Process -Id $foregroundPid -ErrorAction SilentlyContinue
    $os = Get-CimInstance Win32_OperatingSystem
    Write-Ndjson $samplesPath ([ordered]@{
      at = $sampleStarted.ToString("o")
      iteration = $iteration
      browser_alive = [bool]$root
      browser_main_pid = if ($root) { [int]$root.ProcessId } else { $null }
      foreground = [ordered]@{
        pid = $foregroundPid
        process = if ($foreground) { [string]$foreground.ProcessName } else { $null }
        window = if ($foreground) { [string]$foreground.MainWindowTitle } else { $null }
      }
      processes = $processes
      tcp = $network
      files = Get-TrackedFiles
      system = [ordered]@{
        free_physical_kb = [long]$os.FreePhysicalMemory
        total_visible_kb = [long]$os.TotalVisibleMemorySize
      }
      sample_elapsed_ms = [int]([DateTimeOffset]::Now - $sampleStarted).TotalMilliseconds
    })

    if (Test-Path -LiteralPath $accountPath) {
      $accountDocument = Get-Content -LiteralPath $accountPath -Raw
      if ($accountDocument -ne $lastAccountDocument) {
        $lastAccountDocument = $accountDocument
        Write-Ndjson $accountChangesPath ([ordered]@{
          at = [DateTimeOffset]::Now.ToString("o")
          document = $accountDocument | ConvertFrom-Json
        })
      }
    }
  } catch {
    Write-Ndjson $samplesPath ([ordered]@{
      at = $sampleStarted.ToString("o")
      iteration = $iteration
      monitor_error = $_.Exception.GetType().Name
      message = $_.Exception.Message
    })
  }
  $iteration += 1
  $remainingMs = [int](($sampleStarted.AddSeconds($SampleSeconds)) - [DateTimeOffset]::Now).TotalMilliseconds
  if ($remainingMs -gt 0) { Start-Sleep -Milliseconds $remainingMs }
}

$done = [ordered]@{
  startedAt = $startedAt.ToString("o")
  stoppedAt = [DateTimeOffset]::Now.ToString("o")
  stoppedByMarker = Test-Path -LiteralPath $stopPath
  iterations = $iteration
  outputDirectory = $OutputDirectory
}
$done | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $donePath -Encoding utf8
