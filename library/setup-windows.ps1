# First-time setup of the Lantern & Leaf local preview (Windows, Docker Desktop).
# Builds the website, starts it with its own database, loads sample books and creates
# demo accounts. Safe to run again: it rebuilds the website and keeps your data.
# Run:  powershell -ExecutionPolicy Bypass -File .\setup-windows.ps1
. "$PSScriptRoot\preview-common.ps1"

Say "Lantern & Leaf - local preview setup" Cyan
Assert-Docker
Assert-PortFree
Say "Building the website. The first time this downloads about 1-2 GB and takes 5-15 minutes..." Cyan
Invoke-Compose build
Invoke-Compose up -d
$info = Wait-Ready 15
Show-Ready $info
