# Starts the isolated development build (identifier fr.epidesk.dev) with its debugging port and runs one phase of
# scripts/native-check.mjs against it. Never touches the real data folder.
#
#   npm run tauri -- build --debug --no-bundle --config "{\"identifier\":\"fr.epidesk.dev\"}"
#   powershell -ExecutionPolicy Bypass -File scripts\native-cycle.ps1 -Phase tools
#   powershell -ExecutionPolicy Bypass -File scripts\native-cycle.ps1 -Phase first
#   powershell -ExecutionPolicy Bypass -File scripts\native-cycle.ps1 -Phase second -Keep     (same data as "first")
#   powershell -ExecutionPolicy Bypass -File scripts\native-cycle.ps1 -StopOnly               (stop and clean up)
#
# -Real uses the real llama-server and the real Bonsai model of the installed app (hard link, nothing is copied) and runs
# scripts/real-tools-check.mjs instead; it refuses to start while a model is already loaded elsewhere, or while another
# program (a game, for instance) leaves less than 5,5 GB of video memory free: the model would then run outside the video
# memory, about fifty times slower, and slow that program down too.
#   powershell -ExecutionPolicy Bypass -File scripts\native-cycle.ps1 -Real [-Only projet,agenda]
param([string]$Phase = 'tools', [switch]$Keep, [switch]$StopOnly, [switch]$Real, [string[]]$Only = @())
$source = Split-Path $PSScriptRoot -Parent
$data = "$env:APPDATA\fr.epidesk.dev"
$installed = "$env:APPDATA\fr.epidesk.desktop"
$model = 'Ternary-Bonsai-2-9B-Q2_0.gguf'
$app = "$source\src-tauri\target\debug\epidesk.exe"
$fake = "$source\src-tauri\target\fake-llama-server.exe"

function Stop-Dev {
  Get-Process epidesk -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $app } | Stop-Process -Force
  Get-Process llama-server -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*fr.epidesk.dev*' } | Stop-Process -Force
  Start-Sleep -Seconds 2
}
Stop-Dev
if (-not $Keep) {
  Remove-Item -Recurse -Force $data -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force "$env:LOCALAPPDATA\fr.epidesk.dev" -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force "$([Environment]::GetFolderPath('MyDocuments'))\EpiDesk (dev)" -ErrorAction SilentlyContinue
}
if ($StopOnly) { Write-Output ("dev data left: " + (Test-Path $data)); exit 0 }
if (-not (Test-Path $app)) { Write-Output "Build de développement absent : $app"; exit 2 }

New-Item -ItemType Directory -Force "$data\models" | Out-Null
if ($Real) {
  if (@(Get-Process llama-server -ErrorAction SilentlyContinue).Count -gt 0) { Write-Output 'Un modèle est déjà chargé ailleurs : essai annulé.'; exit 3 }
  $free = try { [int]((& nvidia-smi --query-gpu=memory.free --format=csv,noheader,nounits 2>$null | Select-Object -First 1)) } catch { 0 }
  if ($free -gt 0 -and $free -lt 5500) { Write-Output "Mémoire vidéo libre : $free Mo, il en faut 5500 (un jeu ou une autre application l'occupe) : essai annulé."; exit 3 }
  if (-not (Test-Path "$data\models\$model")) { New-Item -ItemType HardLink -Path "$data\models\$model" -Target "$installed\models\$model" | Out-Null }
  $server = Get-ChildItem "$installed\runtime" -Recurse -Filter llama-server.exe -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($server) { [System.IO.File]::WriteAllText("$data\local-ai.json", (@{ server = $server.FullName } | ConvertTo-Json -Compress)) }
} else {
  # The stand-in engine is compiled outside test-results, which Playwright empties at each run.
  if (-not (Test-Path $fake) -or (Get-Item $fake).LastWriteTime -lt (Get-Item "$PSScriptRoot\fake-llama-server.rs").LastWriteTime) { rustc -O "$PSScriptRoot\fake-llama-server.rs" -o $fake }
  New-Item -ItemType Directory -Force "$data\runtime" | Out-Null
  Copy-Item $fake "$data\runtime\llama-server.exe" -Force
  if (-not (Test-Path "$data\models\$model")) { [System.IO.File]::WriteAllBytes("$data\models\$model", [System.Text.Encoding]::ASCII.GetBytes('GGUF' + [char]3 + [char]0 + [char]0 + [char]0 + 'fake-model-for-tests')) }
}

$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = '--remote-debugging-port=9333'
Start-Process -FilePath $app
# The debugging port opens a few seconds after the window, later on the first start after a build.
for ($waited = 0; $waited -lt 40; $waited++) { Start-Sleep -Seconds 1; try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://127.0.0.1:9333/json/version' | Out-Null; break } catch { } }
Start-Sleep -Seconds 2
Set-Location $source
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
if ($Real) { node scripts/real-tools-check.mjs ($Only -join ',') } else { node scripts/native-check.mjs $Phase }
$code = $LASTEXITCODE
if ($Real) { Stop-Dev }
exit $code
