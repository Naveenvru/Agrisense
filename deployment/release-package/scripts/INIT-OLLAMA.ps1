$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$envFile = Join-Path $root 'Configuration\.env'
if (-not (Test-Path -LiteralPath $envFile)) { throw 'Configuration\.env is missing.' }
Push-Location $root
try {
  docker compose --project-name agrisense-release-v4 --env-file $envFile -f (Join-Path $root 'docker-compose.yml') up -d ollama
  if ($LASTEXITCODE -ne 0) { throw 'Could not start Ollama.' }
  docker compose --project-name agrisense-release-v4 --env-file $envFile -f (Join-Path $root 'docker-compose.yml') up ollama-model-init
  if ($LASTEXITCODE -ne 0) { throw 'Ollama model initialization failed.' }
} finally { Pop-Location }
Write-Host 'Configured Ollama model is available in its persistent volume.'
