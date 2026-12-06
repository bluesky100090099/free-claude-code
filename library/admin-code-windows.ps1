# Show the demo administrator's current two-step verification code (changes every 30 seconds).
#   powershell -ExecutionPolicy Bypass -File .\admin-code-windows.ps1
. "$PSScriptRoot\preview-common.ps1"
Assert-Docker
& docker @script:Compose exec -T app node scripts/preview/show.mjs --code
if ($LASTEXITCODE -ne 0) { Say "The preview isn't running. Start it with start-windows.ps1." Yellow }
