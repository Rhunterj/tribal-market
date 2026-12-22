<#
.SYNOPSIS
  Installs the Tribal Market addon and downloads fresh auction price data into it.
.DESCRIPTION
  Copies addon\TribalMarket (except Data.lua) into <WowPath>\Interface\AddOns\TribalMarket, downloads -Url to Data.lua.tmp and,
  only if it looks like a complete data file, renames it over Data.lua. On any failure the previous Data.lua stays.
  The URL is remembered in %LOCALAPPDATA%\TribalMarket\config.json after the first successful run. It must be https://
  (http:// only for localhost or 127.0.0.1): the game executes the downloaded file.
  -Register adds a scheduled task that syncs at logon and then every hour while the network is up, retrying a
  failed start. The task runs this script from this checkout, so it also reinstalls the addon files found here.
.EXAMPLE
  .\Sync-TribalMarket.ps1 -Url https://example.com/api/addon-data
.EXAMPLE
  .\Sync-TribalMarket.ps1 -Register      # sync at logon and every hour
#>
[CmdletBinding()]
param(
  [string]$Url,
  [string]$WowPath = 'C:\Program Files (x86)\World of Warcraft\_forever_',
  [switch]$Register,
  [switch]$Unregister,
  [string]$ConfigPath = (Join-Path $env:LOCALAPPDATA 'TribalMarket\config.json')
)

$ErrorActionPreference = 'Stop'
$TaskName = 'Tribal Market sync'
# A trailing backslash (tab completion adds one) would escape the closing quote in the task's arguments.
$WowPath = $WowPath.TrimEnd('\')
if ($WowPath -match '^[A-Za-z]:$') { $WowPath += '\.' }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Fail([string]$Message) {
  [Console]::Error.WriteLine("Tribal Market sync failed: $Message")
  exit 1
}

if ($Unregister) {
  try {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Removed scheduled task '$TaskName'."
    exit 0
  } catch {
    Fail "could not remove scheduled task '$TaskName': $($_.Exception.Message)"
  }
}

if (-not $Url) {
  if (Test-Path -LiteralPath $ConfigPath) {
    try { $Url = (Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json).url } catch { $Url = $null }
  }
  if (-not $Url) { Fail "no -Url given and none remembered in $ConfigPath. Run once with -Url <address of /api/addon-data>." }
}

# The game executes this file: only fetch it over https, except from this machine.
$parsedUrl = $null
if (-not [Uri]::TryCreate($Url, [UriKind]::Absolute, [ref]$parsedUrl) -or
    -not ($parsedUrl.Scheme -eq 'https' -or ($parsedUrl.Scheme -eq 'http' -and @('localhost', '127.0.0.1') -contains $parsedUrl.Host))) {
  Fail "the URL must start with https:// (http:// only for localhost or 127.0.0.1), got '$Url'."
}

if (-not (Test-Path -LiteralPath $WowPath -PathType Container)) {
  Fail "the WoW folder '$WowPath' does not exist. Pass the right folder with -WowPath."
}

$source = Join-Path $PSScriptRoot '..\addon\TribalMarket'
if (-not (Test-Path -LiteralPath (Join-Path $source 'TribalMarket.toc'))) { Fail "addon source not found at $source." }
$target = Join-Path $WowPath 'Interface\AddOns\TribalMarket'
$data = Join-Path $target 'Data.lua'
$temp = Join-Path $target 'Data.lua.tmp'

try {
  # Install the addon files, but never overwrite real data with the shipped placeholder.
  New-Item -ItemType Directory -Force -Path $target | Out-Null
  Get-ChildItem -LiteralPath $source -File | Where-Object { $_.Name -ne 'Data.lua' } | ForEach-Object {
    Copy-Item -LiteralPath $_.FullName -Destination $target -Force
  }
  if (-not (Test-Path -LiteralPath $data)) {
    Copy-Item -LiteralPath (Join-Path $source 'Data.lua') -Destination $data
  }

  try {
    Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $temp | Out-Null
  } catch {
    for ($e = $_.Exception; $e; $e = $e.InnerException) {
      if ($e -is [System.UnauthorizedAccessException]) { Fail "access denied writing to '$target'. Try running PowerShell as administrator." }
    }
    Fail "download from $Url failed: $($_.Exception.Message)"
  }

  $text = [System.Text.Encoding]::UTF8.GetString([System.IO.File]::ReadAllBytes($temp))
  if (-not $text.StartsWith('TribalMarket_Data = {', [System.StringComparison]::Ordinal) -or -not $text.TrimEnd().EndsWith('}')) {
    Fail "the response from $Url is not a complete Tribal Market data file; kept the previous Data.lua."
  }

  [System.IO.File]::Replace($temp, $data, [NullString]::Value)
  $bytes = (Get-Item -LiteralPath $data).Length
  $items = [regex]::Matches($text, '\] = \{').Count
  Write-Host "Updated $data ($bytes bytes, $items items)."
} catch [System.UnauthorizedAccessException] {
  Fail "access denied writing to '$target'. Try running PowerShell as administrator."
} catch {
  Fail $_.Exception.Message
} finally {
  if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }
}

# Remember the URL only once it has produced a good file.
try {
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $ConfigPath) | Out-Null
  @{ url = $Url } | ConvertTo-Json | Set-Content -LiteralPath $ConfigPath -Encoding UTF8
} catch {
  Fail "could not save the URL to ${ConfigPath}: $($_.Exception.Message)"
}

if ($Register) {
  try {
    $arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -WowPath "{1}" -ConfigPath "{2}"' -f $PSCommandPath, $WowPath, $ConfigPath
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments
    # At logon, and every hour from now on (a PC that sleeps instead of logging off still gets fresh data).
    $triggers = @(
      (New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name)),
      (New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Hours 1))
    )
    $settings = New-ScheduledTaskSettingsSet -RunOnlyIfNetworkAvailable -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 5) `
      -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Settings $settings -Description 'Downloads fresh Tribal Market auction data at logon and every hour.' -Force | Out-Null
    Write-Host "Registered scheduled task '$TaskName' (runs at logon and every hour)."
  } catch {
    Fail "could not register scheduled task: $($_.Exception.Message)"
  }
}
exit 0
