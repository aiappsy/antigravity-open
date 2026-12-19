param(
    [string]$Workspace = "$PSScriptRoot\workspace",
    [string]$Model = "openrouter/anthropic/claude-3.7-sonnet",
    [int]$Port = 3000
)

$ErrorActionPreference = "Stop"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  OpenHands Backend Launcher (Windows)  " -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan

# Check Docker
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Host "[FEIL] Docker er ikke tilgjengelig i PATH ennå." -ForegroundColor Red
    Write-Host "Start Docker Desktop først (og start eventuelt terminalen på nytt)." -ForegroundColor Yellow
    exit 1
}

try {
    docker info | Out-Null
} catch {
    Write-Host "[FEIL] Docker Desktop kjører ikke. Åpne Docker Desktop og vent til motoren er klar." -ForegroundColor Red
    exit 1
}

# Ensure workspace and state directories exist
if (-not (Test-Path $Workspace)) {
    New-Item -ItemType Directory -Path $Workspace -Force | Out-Null
}
$StateDir = Join-Path $env:USERPROFILE ".openhands"

# IMPORTANT: keep both images on the same release line and do NOT bump these to
# ":latest" without porting server/index.js first. The bridge talks to the V0
# REST API (/api/conversations with initial_user_msg), which upstream deprecated
# in 1.0.0 and scheduled for removal on 2026-04-01. With "--pull=missing", a
# machine that already has an old image cached keeps working, while a fresh
# install would silently pull a newer image and fail with 404s.
$OpenHandsImage = "docker.all-hands.dev/all-hands-ai/openhands:0.30"
$RuntimeImage   = "docker.all-hands.dev/all-hands-ai/runtime:0.30-nikolaik"
if (-not (Test-Path $StateDir)) {
    New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
}

# Remove existing container if present
docker rm -f openhands-app 2>$null | Out-Null

Write-Host "Workspace : $Workspace" -ForegroundColor Gray
Write-Host "Model     : $Model" -ForegroundColor Gray
Write-Host "Port      : http://localhost:$Port" -ForegroundColor Gray
Write-Host ""
Write-Host "Starter OpenHands-containeren..." -ForegroundColor Green

docker run -d --rm `
  --pull=missing `
  -e SANDBOX_RUNTIME_CONTAINER_IMAGE=$RuntimeImage `
  -e LLM_MODEL="$Model" `
  -e LOG_ALL_EVENTS=true `
  -e WORKSPACE_BASE="$Workspace" `
  -v /var/run/docker.sock:/var/run/docker.sock `
  -v "${StateDir}:/.openhands" `
  -v "${Workspace}:/workspace" `
  -p "${Port}:3000" `
  --add-host host.docker.internal:host-gateway `
  --name openhands-app `
  $OpenHandsImage

Write-Host ""
Write-Host "OpenHands startet i bakgrunnen!" -ForegroundColor Green
Write-Host "Backend API : http://localhost:$Port" -ForegroundColor Cyan
Write-Host "Logg        : docker logs -f openhands-app" -ForegroundColor Gray
