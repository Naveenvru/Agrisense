$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$envFile = Join-Path $root 'Configuration\.env'
if (-not (Test-Path -LiteralPath $envFile)) { throw 'Configuration\.env is missing.' }
Push-Location $root
try {
  docker compose --project-name agrisense-release-v4 --env-file $envFile -f (Join-Path $root 'docker-compose.yml') ps
  docker compose --project-name agrisense-release-v4 --env-file $envFile -f (Join-Path $root 'docker-compose.yml') exec -T ollama ollama list
} finally { Pop-Location }
Write-Host 'Frontend: http://localhost:8080'
