<#
.SYNOPSIS
  Installs the WowAH addon and downloads fresh auction price data into it.
.DESCRIPTION
  Copies addon\WowAH (except Data.lua) into <WowPath>\Interface\AddOns\WowAH, downloads -Url to Data.lua.tmp and,
  only if it looks like a complete data file, renames it over Data.lua. On any failure the previous Data.lua stays.
  The URL is remembered in %LOCALAPPDATA%\WowAH\config.json after the first successful run.
.EXAMPLE
  .\Sync-WowAH.ps1 -Url https://example.com/api/addon-data
.EXAMPLE
  .\Sync-WowAH.ps1 -Register      # run the sync at every logon
#>
[CmdletBinding()]
param(
  [string]$Url,
  [string]$WowPath = 'C:\Program Files (x86)\World of Warcraft\_forever_',
  [switch]$Register,
  [switch]$Unregister,
  [string]$ConfigPath = (Join-Path $env:LOCALAPPDATA 'WowAH\config.json')
)

$ErrorActionPreference = 'Stop'
$TaskName = 'WowAH sync'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Fail([string]$Message) {
  [Console]::Error.WriteLine("WowAH sync failed: $Message")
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

if (-not (Test-Path -LiteralPath $WowPath -PathType Container)) {
  Fail "the WoW folder '$WowPath' does not exist. Pass the right folder with -WowPath."
}

$source = Join-Path $PSScriptRoot '..\addon\WowAH'
if (-not (Test-Path -LiteralPath (Join-Path $source 'WowAH.toc'))) { Fail "addon source not found at $source." }
$target = Join-Path $WowPath 'Interface\AddOns\WowAH'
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
    Fail "download from $Url failed: $($_.Exception.Message)"
  }

  $text = [System.Text.Encoding]::UTF8.GetString([System.IO.File]::ReadAllBytes($temp))
  if (-not $text.StartsWith('WowAH_Data = {', [System.StringComparison]::Ordinal) -or -not $text.TrimEnd().EndsWith('}')) {
    Fail "the response from $Url is not a complete WowAH data file; kept the previous Data.lua."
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
    $arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -WowPath "{1}" -ConfigPath "{2}"' -f $PSCommandPath, $WowPath, $ConfigPath
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments
    $trigger = New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name)
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Description 'Downloads fresh WowAH auction data at logon.' -Force | Out-Null
    Write-Host "Registered scheduled task '$TaskName' (runs at logon)."
  } catch {
    Fail "could not register scheduled task: $($_.Exception.Message)"
  }
}
exit 0
