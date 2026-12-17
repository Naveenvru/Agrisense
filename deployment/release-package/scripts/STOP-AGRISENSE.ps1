$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$envFile = Join-Path $root 'Configuration\.env'
if (-not (Test-Path -LiteralPath $envFile)) { throw 'Configuration\.env is missing.' }
Push-Location $root
try {
  docker compose --project-name agrisense-release-v4 --env-file $envFile -f (Join-Path $root 'docker-compose.yml') stop
  if ($LASTEXITCODE -ne 0) { throw 'Could not stop the V4 services cleanly.' }
} finally { Pop-Location }
Write-Host 'AgriSense V4 stopped. Its named volumes and data remain in place.'
