# Start the Lantern & Leaf local preview (after setup-windows.ps1 has run once).
# Run:  powershell -ExecutionPolicy Bypass -File .\start-windows.ps1
. "$PSScriptRoot\preview-common.ps1"

Assert-Docker
& docker image inspect lantern-leaf-preview:local *> $null
if ($LASTEXITCODE -ne 0) {
    Say "The preview hasn't been set up yet. Run setup-windows.ps1 first." Yellow
    exit 1
}
Assert-PortFree
Invoke-Compose up -d --no-build
$info = Wait-Ready 5
Show-Ready $info
