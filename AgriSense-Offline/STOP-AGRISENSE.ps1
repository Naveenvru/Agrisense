param(
    [switch]$NoPause
)
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

Write-Host "Stopping AgriSense containers (preserving all persistent database & document volumes)..." -ForegroundColor Yellow
if (-not (Test-Path ".env") -and (Test-Path ".env.example")) {
    docker compose --env-file .env.example down
} else {
    docker compose down
}
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] Failed cleanly stopping containers." -ForegroundColor Red
    if (-not $NoPause) { Read-Host "Press Enter to exit" }
    exit 1
}

Write-Host "AgriSense stopped safely. All farmer records, ChromaDB vectors, and uploads remain preserved." -ForegroundColor Green
if (-not $NoPause) { Read-Host "Press Enter to close window" }
