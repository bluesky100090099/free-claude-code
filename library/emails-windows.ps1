# The preview never sends real email. This shows the last emails it would have sent
# (account confirmation and password-reset links, receipts).
#   powershell -ExecutionPolicy Bypass -File .\emails-windows.ps1
. "$PSScriptRoot\preview-common.ps1"
Assert-Docker
$lines = & docker @script:Compose logs --no-log-prefix --tail 2000 app 2>$null
$emails = @()
$current = $null
foreach ($line in $lines) {
    if ($line -like "*`[email:log`]*") { if ($current) { $emails += ,$current }; $current = @($line) }
    elseif ($current -ne $null) {
        if ($line -match "^\[preview\]|^ *(GET|POST) ") { $emails += ,$current; $current = $null } else { $current += $line }
    }
}
if ($current) { $emails += ,$current }
if ($emails.Count -eq 0) { Say "No emails yet." Yellow; exit 0 }
Say "Last $([Math]::Min(5, $emails.Count)) email(s), newest last. Copy a link into the browser to use it:" Cyan
foreach ($e in ($emails | Select-Object -Last 5)) { Say "----------------------------------------"; Say ($e -join "`n") }
