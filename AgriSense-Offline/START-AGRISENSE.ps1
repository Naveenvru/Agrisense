param(
    [switch]$NoPause
)
$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

function New-RandomHex([int]$ByteCount) {
    $bytes = New-Object byte[] $ByteCount
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    return ([System.BitConverter]::ToString($bytes) -replace "-", "").ToLowerInvariant()
}

function New-RandomToken([int]$ByteCount) {
    $bytes = New-Object byte[] $ByteCount
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    return ([Convert]::ToBase64String($bytes) -replace "\+", "-" -replace "/", "_" -replace "=", "")
}

function Write-Utf8NoBom([string]$Path, [string[]]$Lines) {
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [System.IO.File]::WriteAllLines($Path, $Lines, $utf8NoBom)
}

function Read-EnvSecretMap([string]$Path) {
    $targetKeys = @("POSTGRES_PASSWORD", "MONGO_ROOT_PASSWORD", "JWT_SECRET", "AI_SERVICE_AUTH_TOKEN")
    $map = @{}
    if (-not (Test-Path $Path)) { return $map }
    foreach ($rawLine in (Get-Content -Path $Path -Encoding UTF8)) {
        $line = $rawLine.Trim()
        if ([string]::IsNullOrWhiteSpace($line) -or $line.StartsWith("#")) { continue }
        $idx = $line.IndexOf("=")
        if ($idx -lt 1) { continue }
        $k = $line.Substring(0, $idx).Trim()
        $v = $line.Substring($idx + 1).Trim()
        if ($targetKeys -contains $k -and -not [string]::IsNullOrWhiteSpace($v) -and -not $v.StartsWith("__GENERATE_")) {
            $map[$k] = $v
        }
    }
    return $map
}

function Save-PersistentCredentials([string]$CredFile, [hashtable]$Secrets) {
    $targetKeys = @("POSTGRES_PASSWORD", "MONGO_ROOT_PASSWORD", "JWT_SECRET", "AI_SERVICE_AUTH_TOKEN")
    foreach ($k in $targetKeys) {
        if (-not $Secrets.ContainsKey($k)) { return }
    }
    $credDir = Split-Path -Path $CredFile -Parent
    if (-not (Test-Path $credDir)) {
        New-Item -ItemType Directory -Path $credDir -Force | Out-Null
    }
    $lines = @(
        "# AgriSense host-local persistent credential store (do not share or delete while DB volumes exist)"
        "POSTGRES_PASSWORD=$($Secrets['POSTGRES_PASSWORD'])"
        "MONGO_ROOT_PASSWORD=$($Secrets['MONGO_ROOT_PASSWORD'])"
        "JWT_SECRET=$($Secrets['JWT_SECRET'])"
        "AI_SERVICE_AUTH_TOKEN=$($Secrets['AI_SERVICE_AUTH_TOKEN'])"
    )
    Write-Utf8NoBom -Path $CredFile -Lines $lines
}

function Get-ExistingDatabaseVolumes {
    $found = @()
    foreach ($vol in @("agrisense_postgres_data", "agrisense_mongo_data")) {
        docker volume inspect $vol *> $null
        if ($LASTEXITCODE -eq 0) { $found += $vol }
    }
    return $found
}

Write-Host "========================================" -ForegroundColor Green
Write-Host "  AgriSense Portable Offline Launcher" -ForegroundColor Green
Write-Host "========================================" -ForegroundColor Green

try {
    $null = docker info 2>&1
    if ($LASTEXITCODE -ne 0) { throw "Docker daemon did not respond." }
} catch {
    Write-Host "[ERROR] Docker Desktop is not running or not installed." -ForegroundColor Red
    Write-Host "Please open Docker Desktop, wait until it shows 'Engine running', and re-run START-AGRISENSE." -ForegroundColor Yellow
    if (-not $NoPause) { Read-Host "Press Enter to exit" }
    exit 1
}

$credStorePath = Join-Path $env:LOCALAPPDATA "AgriSense\offline-credentials.env"
$requiredSecretKeys = @("POSTGRES_PASSWORD", "MONGO_ROOT_PASSWORD", "JWT_SECRET", "AI_SERVICE_AUTH_TOKEN")

if (-not (Test-Path ".env")) {
    $savedSecrets = Read-EnvSecretMap -Path $credStorePath
    $hasAllSaved = ($requiredSecretKeys | Where-Object { -not $savedSecrets.ContainsKey($_) }).Count -eq 0

    if ($hasAllSaved) {
        Write-Host "[1/4] Restoring local .env using saved persistent host credentials..." -ForegroundColor Cyan
        $secretsToUse = $savedSecrets
    } else {
        $existingVols = Get-ExistingDatabaseVolumes
        if ($existingVols.Count -gt 0) {
            Write-Host "[ERROR] Existing AgriSense database volume(s) detected ($($existingVols -join ', '))," -ForegroundColor Red
            Write-Host "        but neither .env nor $credStorePath was found." -ForegroundColor Red
            Write-Host "Refusing to generate new random passwords because that would break database authentication." -ForegroundColor Yellow
            Write-Host "Copy your original .env (or backup .env) into $PSScriptRoot\.env and re-run START-AGRISENSE." -ForegroundColor Yellow
            if (-not $NoPause) { Read-Host "Press Enter to exit" }
            exit 1
        }
        Write-Host "[1/4] Creating local .env configuration with unique random secrets..." -ForegroundColor Cyan
        $secretsToUse = @{
            "POSTGRES_PASSWORD"     = New-RandomHex 16
            "MONGO_ROOT_PASSWORD"   = New-RandomHex 16
            "JWT_SECRET"            = New-RandomToken 48
            "AI_SERVICE_AUTH_TOKEN" = New-RandomToken 36
        }
        Save-PersistentCredentials -CredFile $credStorePath -Secrets $secretsToUse
    }

    $rawLines = Get-Content ".env.example" -Encoding UTF8
    $outLines = foreach ($line in $rawLines) {
        if ($line -eq "POSTGRES_PASSWORD=__GENERATE_HEX_32__") { "POSTGRES_PASSWORD=$($secretsToUse['POSTGRES_PASSWORD'])" }
        elseif ($line -eq "MONGO_ROOT_PASSWORD=__GENERATE_HEX_32__") { "MONGO_ROOT_PASSWORD=$($secretsToUse['MONGO_ROOT_PASSWORD'])" }
        elseif ($line -eq "JWT_SECRET=__GENERATE_BASE64_64__") { "JWT_SECRET=$($secretsToUse['JWT_SECRET'])" }
        elseif ($line -eq "AI_SERVICE_AUTH_TOKEN=__GENERATE_BASE64_48__") { "AI_SERVICE_AUTH_TOKEN=$($secretsToUse['AI_SERVICE_AUTH_TOKEN'])" }
        else { $line }
    }
    Write-Utf8NoBom -Path ".env" -Lines $outLines
} else {
    Write-Host "[1/4] Existing .env preserved." -ForegroundColor Gray
    $existingSecrets = Read-EnvSecretMap -Path ".env"
    $hasAllExisting = ($requiredSecretKeys | Where-Object { -not $existingSecrets.ContainsKey($_) }).Count -eq 0
    if ($hasAllExisting) {
        Save-PersistentCredentials -CredFile $credStorePath -Secrets $existingSecrets
    }
}

$requiredImages = @(
    "agrisense-frontend:local",
    "agrisense-backend:local",
    "agrisense-ai-service:local",
    "postgis/postgis:16-3.4",
    "mongo:7"
)
$missingImages = @()
foreach ($img in $requiredImages) {
    docker image inspect $img *> $null
    if ($LASTEXITCODE -ne 0) { $missingImages += $img }
}

if ($missingImages.Count -gt 0) {
    $tarPath = Join-Path $PSScriptRoot "images\agrisense-images.tar"
    $gzPath = Join-Path $PSScriptRoot "images\agrisense-images.tar.gz"
    if (Test-Path $tarPath) {
        Write-Host "[2/4] Loading offline Docker images from images\agrisense-images.tar..." -ForegroundColor Cyan
        docker load -i $tarPath
        if ($LASTEXITCODE -ne 0) { throw "Failed loading agrisense-images.tar" }
    } elseif (Test-Path $gzPath) {
        Write-Host "[2/4] Loading compressed offline Docker images from images\agrisense-images.tar.gz..." -ForegroundColor Cyan
        docker load -i $gzPath
        if ($LASTEXITCODE -ne 0) { throw "Failed loading agrisense-images.tar.gz" }
    } else {
        Write-Host "[ERROR] Missing images ($($missingImages -join ', ')) and no archive in .\images\." -ForegroundColor Red
        if (-not $NoPause) { Read-Host "Press Enter to exit" }
        exit 1
    }
} else {
    Write-Host "[2/4] All required Docker images are already loaded." -ForegroundColor Gray
}

Write-Host "[3/4] Starting AgriSense containers and verifying migrations..." -ForegroundColor Cyan
docker compose up -d
if ($LASTEXITCODE -ne 0) {
    Write-Host "[ERROR] docker compose up -d failed. Inspect logs with: docker compose logs --tail=50" -ForegroundColor Red
    if (-not $NoPause) { Read-Host "Press Enter to exit" }
    exit 1
}

Write-Host "[4/4] Waiting for AgriSense web portal at http://localhost:8080 ..." -ForegroundColor Cyan
$ready = $false
for ($i = 0; $i -lt 45; $i++) {
    try {
        $resp = Invoke-WebRequest -Uri "http://localhost:8080/healthz" -UseBasicParsing -TimeoutSec 2
        if ($resp.StatusCode -eq 200) { $ready = $true; break }
    } catch {}
    Start-Sleep -Seconds 2
}

docker compose ps
if ($ready) {
    Write-Host "`nAgriSense is ready! Open http://localhost:8080" -ForegroundColor Green
    if (-not $NoPause) { Start-Process "http://localhost:8080" }
} else {
    Write-Host "`nServices started; http://localhost:8080/healthz is still initializing. Check: docker compose ps" -ForegroundColor Yellow
}
if (-not $NoPause) { Read-Host "Press Enter to close launcher window" }
