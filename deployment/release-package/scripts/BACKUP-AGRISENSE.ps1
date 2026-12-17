$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$envFile = Join-Path $root 'Configuration\.env'
if (-not (Test-Path -LiteralPath $envFile)) { throw 'Configuration\.env is missing.' }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupDir = Join-Path $root "backups\$stamp"
New-Item -ItemType Directory -Path $backupDir -ErrorAction Stop | Out-Null
$project = 'agrisense-release-v4'
$compose = @('--project-name',$project,'--env-file',$envFile,'-f',(Join-Path $root 'docker-compose.yml'))
$pgFile = "agrisense-v4-postgres-$stamp.dump"
$mongoFile = "agrisense-v4-mongodb-$stamp.archive.gz"
Push-Location $root
try {
  docker compose @compose exec -T postgres sh -ec "pg_dump -Fc -U \`"`$POSTGRES_USER\`" -d \`"`$POSTGRES_DB\`" -f /tmp/$pgFile"
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL backup failed.' }
  $pgContainer = (docker compose @compose ps -q postgres).Trim()
  docker cp "${pgContainer}:/tmp/$pgFile" (Join-Path $backupDir $pgFile)
  if ($LASTEXITCODE -ne 0) { throw 'Could not copy the PostgreSQL backup.' }
  docker compose @compose exec -T postgres rm -f "/tmp/$pgFile"

  docker compose @compose exec -T mongodb sh -ec "mongodump --archive=/tmp/$mongoFile --gzip --username \`"`$MONGO_INITDB_ROOT_USERNAME\`" --password \`"`$MONGO_INITDB_ROOT_PASSWORD\`" --authenticationDatabase admin"
  if ($LASTEXITCODE -ne 0) { throw 'MongoDB backup failed.' }
  $mongoContainer = (docker compose @compose ps -q mongodb).Trim()
  docker cp "${mongoContainer}:/tmp/$mongoFile" (Join-Path $backupDir $mongoFile)
  if ($LASTEXITCODE -ne 0) { throw 'Could not copy the MongoDB backup.' }
  docker compose @compose exec -T mongodb rm -f "/tmp/$mongoFile"

  $backupMount = "type=bind,source=$backupDir,target=/backup"
  foreach ($volume in @('chroma_data','backend_storage','ai_artifacts')) {
    $archive = "${volume}-$stamp.tar.gz"
    docker run --rm --mount "type=volume,source=${project}_${volume},target=/data,readonly" --mount $backupMount alpine:3.20 tar -czf "/backup/$archive" -C /data .
    if ($LASTEXITCODE -ne 0) { throw "Backup failed for $volume." }
  }
} finally { Pop-Location }
Write-Host "V4 backups created in $backupDir. Previous backup folders were not overwritten."
