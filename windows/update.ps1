<#
.SYNOPSIS
  Installs Live Translate into a folder and keeps it up to date.

.DESCRIPTION
  Run with -Install once. It downloads the latest release into -Folder and adds a
  scheduled task for the current user that repeats the check at sign-in and every
  six hours. No administrator rights are needed. The extension notices new files
  and restarts itself.

  Run with -Uninstall to remove the task. The extension's folder is kept.
#>
param(
  [string]$Folder = (Join-Path $env:LOCALAPPDATA 'Live Translate\extension'),
  [switch]$Install,
  [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # The progress bar makes downloads many times slower.
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$Releases = 'https://github.com/oOBoomberOo/live-translate/releases'
$TaskName = 'Live Translate updater'
$Program = Join-Path $env:LOCALAPPDATA 'Live Translate\updater'

function Get-InstalledVersion {
  $manifest = Join-Path $Folder 'manifest.json'
  if (-not (Test-Path -LiteralPath $manifest)) { return $null }
  $content = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json
  # Never write over a folder that holds something else.
  if ($content.name -ne 'Live Translate') { throw "$Folder holds another extension." }
  return [version]$content.version
}

function Update-Extension {
  $installed = Get-InstalledVersion
  if (-not $installed -and (Test-Path -LiteralPath $Folder) -and (Get-ChildItem -LiteralPath $Folder -Force)) {
    throw "$Folder is not empty and does not hold Live Translate."
  }
  # The address that "latest" leads to ends in the version, for example /tag/v2.1.0.
  $request = [Net.WebRequest]::Create("$Releases/latest")
  $request.Method = 'HEAD'
  $response = $request.GetResponse()
  $tag = $response.ResponseUri.Segments[-1]
  $response.Close()
  $latest = [version]($tag -replace '^v', '')
  if ($installed -and $installed -ge $latest) {
    Remove-OldFiles
    Write-Output "Live Translate $installed is up to date."
    return
  }

  $work = Join-Path ([IO.Path]::GetTempPath()) ('live-translate-' + [guid]::NewGuid())
  New-Item -ItemType Directory -Path $work | Out-Null
  try {
    $zip = Join-Path $work 'download.zip'
    Invoke-WebRequest "$Releases/download/$tag/live-translate.zip" -OutFile $zip -UseBasicParsing
    $new = Join-Path $work 'files'
    Expand-Archive -LiteralPath $zip -DestinationPath $new
    $manifest = Get-Content -LiteralPath (Join-Path $new 'manifest.json') -Raw | ConvertFrom-Json
    if ($manifest.name -ne 'Live Translate' -or [version]$manifest.version -ne $latest) {
      throw 'The download is not the expected version.'
    }

    # Old files stay until the next check, because Chrome uses them until the extension restarts.
    # The manifest goes last: it tells the running extension that everything else is in place.
    New-Item -ItemType Directory -Path $Folder -Force | Out-Null
    Get-ChildItem -LiteralPath $new | Where-Object { $_.Name -ne 'manifest.json' } |
      Copy-Item -Destination $Folder -Recurse -Force
    Copy-Item -LiteralPath (Join-Path $new 'manifest.json') -Destination $Folder -Force
    New-Item -ItemType Directory -Path $Program -Force | Out-Null
    Get-ChildItem -LiteralPath (Join-Path $new 'assets') -File | ForEach-Object { $_.Name } |
      Set-Content -LiteralPath (Join-Path $Program 'assets.txt') -Encoding UTF8
    Write-Output "Live Translate $latest is installed in $Folder"
  } finally {
    Remove-Item -LiteralPath $work -Recurse -Force
  }
}

function Remove-OldFiles {
  $list = Join-Path $Program 'assets.txt'
  $assets = Join-Path $Folder 'assets'
  if (-not (Test-Path -LiteralPath $list) -or -not (Test-Path -LiteralPath $assets)) { return }
  # Give a running extension a day to restart.
  if ((Get-Item -LiteralPath $list).LastWriteTime -gt (Get-Date).AddDays(-1)) { return }
  $current = Get-Content -LiteralPath $list -Encoding UTF8
  Get-ChildItem -LiteralPath $assets -File | Where-Object { $current -notcontains $_.Name } | Remove-Item -Force
}

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
  Write-Output "Automatic updates are off. The extension is still in $Folder"
  return
}

$Folder = [IO.Path]::GetFullPath($Folder)
Update-Extension

if ($Install) {
  $script = Join-Path $Program 'update.ps1'
  New-Item -ItemType Directory -Path $Program -Force | Out-Null
  if ($PSCommandPath -ne $script) { Copy-Item -LiteralPath $PSCommandPath -Destination $script -Force }
  # conhost --headless keeps a console window from flashing up.
  $arguments = "--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$script`" -Folder `"$Folder`""
  $user = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  $triggers = @(
    (New-ScheduledTaskTrigger -AtLogOn -User $user),
    (New-ScheduledTaskTrigger -Once -At (Get-Date).AddHours(6) -RepetitionInterval (New-TimeSpan -Hours 6))
  )
  Register-ScheduledTask -TaskName $TaskName -Force `
    -Description 'Downloads new versions of the Live Translate browser extension.' `
    -Action (New-ScheduledTaskAction -Execute 'conhost.exe' -Argument $arguments) `
    -Trigger $triggers `
    -Principal (New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited) `
    -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)) |
    Out-Null
  Write-Output 'Automatic updates are on.'
}
