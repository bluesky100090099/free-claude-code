# Stop the Lantern & Leaf local preview. Your demo data (books, accounts, test orders) is kept.
#   powershell -ExecutionPolicy Bypass -File .\stop-windows.ps1
# To delete ALL preview data and start fresh next time (asks for confirmation):
#   powershell -ExecutionPolicy Bypass -File .\stop-windows.ps1 -DeleteData
param([switch] $DeleteData)
. "$PSScriptRoot\preview-common.ps1"

Assert-Docker
if ($DeleteData) {
    $answer = Read-Host "This deletes the preview's database, uploaded files and demo accounts. Type DELETE to confirm"
    if ($answer -ne "DELETE") { Say "Nothing was deleted." Yellow; exit 0 }
    Invoke-Compose down --volumes
    Say "The preview is stopped and its data deleted. Run setup-windows.ps1 to start fresh." Green
} else {
    Invoke-Compose stop
    Say "The preview is stopped. Your data is kept; start it again with start-windows.ps1." Green
}
