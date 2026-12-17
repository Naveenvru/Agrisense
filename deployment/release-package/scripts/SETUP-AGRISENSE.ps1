$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$composeFile = Join-Path $root 'docker-compose.yml'
$configuration = Join-Path $root 'Configuration'
$envFile = Join-Path $configuration '.env'
$envExample = Join-Path $configuration '.env.example'
$project = 'agrisense-release-v4'

if (-not $IsWindows -and $PSVersionTable.PSVersion.Major -ge 6) {
  throw 'This installer is for Windows PowerShell or PowerShell 7 on Windows.'
}
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw 'Docker CLI was not found. Install Docker Desktop first.' }
docker compose version | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Docker Compose is unavailable.' }
docker info *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker Engine is not ready. Start Docker Desktop and rerun this script.' }

$driveName = ([IO.Path]::GetPathRoot($root)).TrimEnd('\').TrimEnd(':')
$drive = Get-PSDrive -Name $driveName
if ($drive.Free -lt 25GB) { throw 'At least 25 GB of free disk space is recommended for images and model weights.' }

if (-not (Test-Path -LiteralPath $envFile)) {
  Copy-Item -LiteralPath $envExample -Destination $envFile
  Write-Host "Created $envFile. Edit it in Notepad, then run SETUP-AGRISENSE.ps1 again."
  Write-Host 'Set unique database passwords and long random JWT/AI service secrets. Add your Gemini key only if you want Gemini enabled.'
  exit 0
}

$template = Get-Content -LiteralPath $envFile -Raw
$placeholders = [regex]::Matches($template, '(?m)^([A-Z0-9_]+)=(?:CHANGE_ME|YOUR_GEMINI_API_KEY)') |
  ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique
if ($placeholders.Count -gt 0) {
  Write-Host ('Configure these values in .env: ' + ($placeholders -join ', '))
  throw 'Required credentials still contain example placeholders. No secrets were printed.'
}

Push-Location $root
try {
  docker compose --project-name $project --env-file $envFile -f $composeFile config --quiet
  if ($LASTEXITCODE -ne 0) { throw 'Compose configuration is invalid.' }
  docker compose --project-name $project --env-file $envFile -f $composeFile pull
  if ($LASTEXITCODE -ne 0) { throw 'One or more public images could not be pulled.' }
  docker compose --project-name $project --env-file $envFile -f $composeFile up -d --wait --wait-timeout 900
  if ($LASTEXITCODE -ne 0) { throw 'The V4 services did not all become healthy.' }
} finally { Pop-Location }

& (Join-Path $PSScriptRoot 'CHECK-HEALTH.ps1')
Write-Host 'AgriSense V4 is ready at http://localhost:8080'
