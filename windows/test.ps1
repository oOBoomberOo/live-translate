# Installs the published release, pretends it is old, and checks that the scheduled task updates it.
$ErrorActionPreference = 'Stop'
$folder = Join-Path ([IO.Path]::GetTempPath()) 'live translate test'
$update = Join-Path $PSScriptRoot 'update.ps1'
$manifest = Join-Path $folder 'manifest.json'
function Assert($condition, $message) { if (-not $condition) { throw "Failed: $message" } else { Write-Output "ok: $message" } }
function Version { (Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json).version }

& $update -Install -Folder $folder
$latest = Version
Assert ($latest -match '^\d+\.\d+\.\d+$') "installs version $latest"

(Get-Content -LiteralPath $manifest -Raw) -replace [regex]::Escape("`"$latest`""), '"0.0.1"' | Set-Content -LiteralPath $manifest
Assert ((Version) -eq '0.0.1') 'test copy looks old'
Set-Content -LiteralPath (Join-Path $folder 'assets/old.js') -Value ''
Start-ScheduledTask -TaskName 'Live Translate updater'
for ($i = 0; $i -lt 60 -and (Version) -ne $latest; $i++) { Start-Sleep -Seconds 1 }
Assert ((Version) -eq $latest) 'the scheduled task updates it'
Assert (Test-Path -LiteralPath (Join-Path $folder 'assets/old.js')) 'files in use are kept at first'

(Get-Item -LiteralPath (Join-Path $env:LOCALAPPDATA 'Live Translate\updater\assets.txt')).LastWriteTime = (Get-Date).AddDays(-2)
& $update -Folder $folder
Assert (-not (Test-Path -LiteralPath (Join-Path $folder 'assets/old.js'))) 'old files are removed later'
Assert ((Get-ChildItem -LiteralPath (Join-Path $folder 'assets')).Count -gt 5) 'current files are kept'

$other = Join-Path ([IO.Path]::GetTempPath()) 'someone elses folder'
New-Item -ItemType Directory -Path $other -Force | Out-Null
Set-Content -LiteralPath (Join-Path $other 'notes.txt') -Value 'mine'
$refused = $false
try { & $update -Folder $other } catch { $refused = $true }
Assert $refused 'refuses a folder with other files'

& $update -Uninstall
Assert (-not (Get-ScheduledTask -TaskName 'Live Translate updater' -ErrorAction SilentlyContinue)) 'uninstalls the task'
