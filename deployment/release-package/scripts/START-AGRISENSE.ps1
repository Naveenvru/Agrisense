$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$envFile = Join-Path $root 'Configuration\.env'
if (-not (Test-Path -LiteralPath $envFile)) { throw 'Configuration\.env is missing. Run SETUP-AGRISENSE.ps1 first.' }
Push-Location $root
try {
  docker compose --project-name agrisense-release-v4 --env-file $envFile -f (Join-Path $root 'docker-compose.yml') up -d --wait --wait-timeout 900
  if ($LASTEXITCODE -ne 0) { throw 'The V4 services did not all become healthy.' }
} finally { Pop-Location }
Write-Host 'AgriSense V4 is running at http://localhost:8080'
