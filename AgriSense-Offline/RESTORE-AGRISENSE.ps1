param(
    [string]$BackupPath,
    [string]$EnvFile,
    [switch]$Force,
    [switch]$NoPause
)
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

if (-not $BackupPath) {
    $latest = Get-ChildItem -Path (Join-Path $PSScriptRoot "backups") -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
    if (-not $latest) {
        Write-Host "[ERROR] No backup folders found inside .\backups\" -ForegroundColor Red
        if (-not $NoPause) { Read-Host "Press Enter to exit" }
        exit 1
    }
    $BackupPath = $latest.FullName
}
if (-not (Test-Path $BackupPath)) { throw "Backup directory not found: $BackupPath" }

if (-not $Force) {
    Write-Host "WARNING: Restoring from $BackupPath will overwrite current PostgreSQL, MongoDB, storage, and ChromaDB data in local Docker volumes." -ForegroundColor Yellow
    $confirm = Read-Host "Type RESTORE to continue"
    if ($confirm -ne "RESTORE") {
        Write-Host "Restore cancelled." -ForegroundColor Gray
        exit 0
    }
}

if (-not $EnvFile) {
    if (Test-Path (Join-Path $PSScriptRoot ".env")) { $EnvFile = Join-Path $PSScriptRoot ".env" }
    elseif (Test-Path (Join-Path (Split-Path $PSScriptRoot -Parent) ".env")) { $EnvFile = Join-Path (Split-Path $PSScriptRoot -Parent) ".env" }
}
$envMap = @{}
if ($EnvFile -and (Test-Path $EnvFile)) {
    Get-Content $EnvFile | Where-Object { $_ -match "^[^#].*=.*" } | ForEach-Object {
        $parts = $_ -split "=", 2
        $envMap[$parts[0].Trim()] = $parts[1].Trim()
    }
}
$pgUser = if ($envMap["POSTGRES_USER"]) { $envMap["POSTGRES_USER"] } else { "agrisense" }
$pgDb = if ($envMap["POSTGRES_DB"]) { $envMap["POSTGRES_DB"] } else { "agrisense_db" }
$mgUser = if ($envMap["MONGO_ROOT_USER"]) { $envMap["MONGO_ROOT_USER"] } else { "agrisense_mongo" }
$mgPass = $envMap["MONGO_ROOT_PASSWORD"]
if (-not $mgPass) { throw "MONGO_ROOT_PASSWORD missing in .env." }

$composeArgs = @()
if ($EnvFile) { $composeArgs += @("--env-file", $EnvFile) }

Write-Host "Stopping application containers while keeping databases online..." -ForegroundColor Cyan
docker compose @composeArgs stop frontend backend ai-service
docker compose @composeArgs up -d postgres mongodb

for ($i = 0; $i -lt 30; $i++) {
    docker exec agrisense-postgres pg_isready -U $pgUser -d $pgDb *> $null
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 2
}

$pgDump = Join-Path $BackupPath "postgres.dump"
if (Test-Path $pgDump) {
    Write-Host " - Restoring PostgreSQL..."
    docker cp $pgDump agrisense-postgres:/tmp/restore.dump
    docker exec agrisense-postgres pg_restore -U $pgUser -d $pgDb --clean --if-exists --no-owner /tmp/restore.dump
    if ($LASTEXITCODE -ne 0) { throw "pg_restore failed." }
    docker exec agrisense-postgres rm -f /tmp/restore.dump
}

$mgDump = Join-Path $BackupPath "mongodb.archive.gz"
if (Test-Path $mgDump) {
    Write-Host " - Restoring MongoDB..."
    docker cp $mgDump agrisense-mongodb:/tmp/restore.archive.gz
    docker exec agrisense-mongodb mongorestore --username $mgUser --password $mgPass --authenticationDatabase admin --drop --gzip --archive=/tmp/restore.archive.gz
    if ($LASTEXITCODE -ne 0) { throw "mongorestore failed." }
    docker exec agrisense-mongodb rm -f /tmp/restore.archive.gz
}

$storageTar = Join-Path $BackupPath "backend_storage.tar.gz"
if (Test-Path $storageTar) {
    Write-Host " - Restoring backend storage volume..."
    docker run --rm -v agrisense_backend_storage:/dst -v "${BackupPath}:/in:ro" agrisense-backend:local sh -c "rm -rf /dst/* && tar -xzf /in/backend_storage.tar.gz -C /dst"
    if ($LASTEXITCODE -ne 0) { throw "backend_storage restore failed." }
}

$chromaTar = Join-Path $BackupPath "chroma_data.tar.gz"
if (Test-Path $chromaTar) {
    Write-Host " - Restoring ChromaDB vector volume..."
    docker run --rm --user 0 -v agrisense_chroma_data:/dst -v "${BackupPath}:/in:ro" agrisense-backend:local sh -c "rm -rf /dst/* && tar -xzf /in/chroma_data.tar.gz -C /dst"
    if ($LASTEXITCODE -ne 0) { throw "chroma_data restore failed." }
}

Write-Host "Starting AgriSense services..." -ForegroundColor Cyan
docker compose @composeArgs up -d
if ($LASTEXITCODE -ne 0) { throw "docker compose up -d failed after restore." }
Write-Host "Restore complete." -ForegroundColor Green
if (-not $NoPause) { Read-Host "Press Enter to close window" }
