$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$envFile = Join-Path $root 'Configuration\.env'
if (-not (Test-Path -LiteralPath $envFile)) { throw 'Configuration\.env is missing.' }
$compose = @('--project-name','agrisense-release-v4','--env-file',$envFile,'-f',(Join-Path $root 'docker-compose.yml'))
Push-Location $root
try {
  $front = Invoke-WebRequest -Uri 'http://localhost:8080/healthz' -TimeoutSec 15
  if ($front.StatusCode -ne 200) { throw 'Frontend health check failed.' }
  docker compose @compose exec -T backend node -e "fetch('http://127.0.0.1:5000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
  if ($LASTEXITCODE -ne 0) { throw 'Backend health check failed.' }
  docker compose @compose exec -T ai-service python -c "import json,urllib.request,sys; d=json.load(urllib.request.urlopen('http://127.0.0.1:8000/api/rag/health')); v=d.get('vector_database',{}); l=d.get('llm_engine',{}); sys.exit(0 if v.get('is_neural_model') is True and v.get('document_count',0)>0 and l.get('target_model_available') is True else 1)"
  if ($LASTEXITCODE -ne 0) { throw 'Neural BGE-M3, ChromaDB, or Ollama model health check failed.' }
} finally { Pop-Location }
Write-Host 'PASS: frontend, backend, neural BGE-M3, ChromaDB, and Ollama model are healthy.'
