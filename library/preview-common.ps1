# Shared helpers for the Windows local-preview scripts. Not meant to be run on its own.
# "Continue": docker writes progress to stderr, which Windows PowerShell 5.1 would otherwise
# treat as an error. Every docker call is checked through $LASTEXITCODE instead.
$ErrorActionPreference = "Continue"
Set-Location -LiteralPath $PSScriptRoot
$script:Compose = @("compose", "-f", "compose.preview.yml")

function Say($text, $color = "Gray") { Write-Host $text -ForegroundColor $color }

function Invoke-Compose {
    param([Parameter(ValueFromRemainingArguments = $true)] [string[]] $Rest)
    & docker @script:Compose @Rest
    if ($LASTEXITCODE -ne 0) {
        Say "docker compose $($Rest -join ' ') failed (exit code $LASTEXITCODE). See the messages above." Red
        exit 1
    }
}

function Assert-Docker {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
        Say "Docker Desktop is not installed." Red
        Say "Install it from https://www.docker.com/products/docker-desktop/ , start it once, then run this script again." Yellow
        exit 1
    }
    & docker info *> $null
    if ($LASTEXITCODE -eq 0) { return }
    $desktop = Join-Path $env:ProgramFiles "Docker\Docker\Docker Desktop.exe"
    if (Test-Path $desktop) {
        Say "Starting Docker Desktop (this can take a minute)..." Yellow
        Start-Process -FilePath $desktop | Out-Null
        for ($i = 0; $i -lt 90; $i++) {
            Start-Sleep -Seconds 2
            & docker info *> $null
            if ($LASTEXITCODE -eq 0) { return }
        }
    }
    Say "Docker Desktop is not running. Open Docker Desktop, wait until it says 'Engine running', then run this script again." Red
    exit 1
}

function Assert-PortFree {
    $ours = (& docker @script:Compose ps -q db 2>$null)
    if ($ours) { return }
    $busy = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue
    if ($busy) {
        Say "Port 3000 on this computer is already used by another program (process id $($busy[0].OwningProcess))." Red
        Say "Close that program (for example another development server) and run this script again." Yellow
        exit 1
    }
}

function Wait-Ready([int] $Minutes) {
    Say "Waiting for the website to be ready (the first start takes longer)..." Cyan
    $deadline = (Get-Date).AddMinutes($Minutes)
    while ((Get-Date) -lt $deadline) {
        $out = & docker @script:Compose exec -T app node scripts/preview/show.mjs 2>$null
        if ($LASTEXITCODE -eq 0) { return ($out -join "`n") }
        $state = (& docker @script:Compose ps -a --format "{{.State}}" app 2>$null)
        if ($state -and $state -notmatch "running|created|restarting") {
            Say "The website container stopped. Last log lines:" Red
            & docker @script:Compose logs --tail 40 app
            exit 1
        }
        Start-Sleep -Seconds 3
    }
    Say "The website did not start within $Minutes minutes. Last log lines:" Red
    & docker @script:Compose logs --tail 40 app
    exit 1
}

function Show-Ready($info) {
    Say ""
    Say "The Lantern & Leaf preview is running on THIS computer only." Green
    Say $info
    Say "Opening http://localhost:3000 in your browser..." Cyan
    Start-Process "http://localhost:3000"
}
