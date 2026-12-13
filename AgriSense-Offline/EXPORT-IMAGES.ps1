param(
    [string]$OutputDir
)
$ErrorActionPreference = "Stop"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$TargetRoot = if ($OutputDir) { $OutputDir } else { $PSScriptRoot }

New-Item -ItemType Directory -Force -Path (Join-Path $TargetRoot "images") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $TargetRoot "models") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $TargetRoot "backups") | Out-Null

# If exporting to an external staging directory (e.g. D:\AgriSense-Offline), copy launcher & compose files cleanly
if ((Resolve-Path $TargetRoot).Path -ne (Resolve-Path $PSScriptRoot).Path) {
    foreach ($f in @("docker-compose.yml", ".env.example", "START-AGRISENSE.ps1", "START-AGRISENSE.bat", "STOP-AGRISENSE.ps1", "BACKUP-AGRISENSE.ps1", "RESTORE-AGRISENSE.ps1", "EXPORT-IMAGES.ps1", "README.md")) {
        Copy-Item (Join-Path $PSScriptRoot $f) (Join-Path $TargetRoot $f) -Force
    }
}

$TarOut = Join-Path $TargetRoot "images\agrisense-images.tar"

Write-Host "Ensuring all 5 Compose images exist locally from $RepoRoot..." -ForegroundColor Cyan
Set-Location $RepoRoot
docker compose build

Write-Host "Exporting all 5 offline Docker images to $TarOut ..." -ForegroundColor Cyan
docker save -o $TarOut `
    agrisense-frontend:local `
    agrisense-backend:local `
    agrisense-ai-service:local `
    postgis/postgis:16-3.4 `
    mongo:7
if ($LASTEXITCODE -ne 0) { throw "docker save failed." }

$sizeGb = [math]::Round(((Get-Item $TarOut).Length / 1GB), 2)
Write-Host "Export complete: $TarOut ($sizeGb GB)" -ForegroundColor Green
