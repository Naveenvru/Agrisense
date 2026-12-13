param(
    [string]$EnvFile,
    [string]$BackupRoot,
    [switch]$NoPause
)
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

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
if (-not $mgPass) { throw "MONGO_ROOT_PASSWORD missing in .env; cannot authenticate mongodump." }

$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$baseBackups = if ($BackupRoot) { $BackupRoot } else { Join-Path $PSScriptRoot "backups" }
$backupDir = Join-Path $baseBackups "agrisense-backup-$stamp"
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null

Write-Host "Creating local backup inside: $backupDir" -ForegroundColor Cyan

# 1. PostgreSQL + PostGIS logical dump
Write-Host " - Backing up PostgreSQL ($pgDb)..."
docker exec agrisense-postgres pg_dump -U $pgUser -d $pgDb -Fc -f /tmp/agrisense_pg.dump
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed." }
docker cp agrisense-postgres:/tmp/agrisense_pg.dump (Join-Path $backupDir "postgres.dump")
docker exec agrisense-postgres rm -f /tmp/agrisense_pg.dump

# 2. MongoDB archive
Write-Host " - Backing up MongoDB..."
docker exec agrisense-mongodb mongodump --username $mgUser --password $mgPass --authenticationDatabase admin --archive=/tmp/mongo.archive --gzip
if ($LASTEXITCODE -ne 0) { throw "mongodump failed." }
docker cp agrisense-mongodb:/tmp/mongo.archive (Join-Path $backupDir "mongodb.archive.gz")
docker exec agrisense-mongodb rm -f /tmp/mongo.archive

# 3. File storage & ChromaDB volume archives using already-bundled offline image (no external pull required)
Write-Host " - Backing up uploaded farmer documents & ChromaDB vectors..."
docker run --rm -v agrisense_backend_storage:/src:ro -v "${backupDir}:/out" agrisense-backend:local tar -czf /out/backend_storage.tar.gz -C /src .
if ($LASTEXITCODE -ne 0) { throw "backend_storage backup failed." }
docker run --rm -v agrisense_chroma_data:/src:ro -v "${backupDir}:/out" agrisense-backend:local tar -czf /out/chroma_data.tar.gz -C /src .
if ($LASTEXITCODE -ne 0) { throw "chroma_data backup failed." }

# Preserve redacted metadata note (never expose secrets casually outside user's host .env backup if present)
if ($EnvFile -and (Test-Path $EnvFile)) {
    Copy-Item $EnvFile (Join-Path $backupDir ".env.backup")
}

Write-Host "`nBackup completed successfully:" -ForegroundColor Green
Get-ChildItem $backupDir | Select-Object Name,Length | Format-Table -AutoSize
if (-not $NoPause) { Read-Host "Press Enter to exit" }
