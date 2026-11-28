# scripts/deploy_v2.ps1
# SAFE wrapper: builds the viewer and deploys dist/ to the namma-space-v2 Pages project ONLY.
# Rule 11: Never deploy to namma-ml-viewer (Round 1) or namma-ml-viewer-r2.
# ASCII-only output throughout.
#
# Usage:
#   pwsh -File scripts/deploy_v2.ps1
#   pwsh -File scripts/deploy_v2.ps1 -Force   # re-deploy even if done file exists

param(
    [switch]$Force,
    [string]$ProjectName,
    [string]$Branch
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

. "$PSScriptRoot/common.ps1"

# ---- Safety guard: resolve project name from config/param and refuse forbidden targets ----
$configPath = Join-Path $repoRoot "configs/default.yaml"
if (-not $ProjectName) {
    $ProjectName = Get-YamlSectionValue -ConfigPath $configPath -Section "deploy" -Key "pages_project_name"
}
if (-not $Branch) {
    $Branch = Get-YamlSectionValue -ConfigPath $configPath -Section "deploy" -Key "pages_branch"
}

$FORBIDDEN = @("namma-ml-viewer", "namma-ml-viewer-r2")
foreach ($bad in $FORBIDDEN) {
    if ($ProjectName -eq $bad) {
        Write-Host "[ABORT] Refusing to deploy: target project '$ProjectName' is a protected Round 1 / workers.dev project."
        Write-Host "        Edit configs/default.yaml deploy.pages_project_name to 'namma-space-v2' and retry."
        exit 1
    }
}

$ALLOWED = "namma-space-v2"
if ($ProjectName -ne $ALLOWED) {
    Write-Host "[ABORT] Refusing to deploy: target project '$ProjectName' is not the allowed v2 project ('$ALLOWED')."
    Write-Host "        Set deploy.pages_project_name = namma-space-v2 in configs/default.yaml and retry."
    exit 1
}

Write-Host "[OK] Deploying to: $projectName (branch: $branch)"

# ---- Log setup ----
if (-not (Test-Path "logs")) { New-Item -ItemType Directory -Path "logs" -Force | Out-Null }
$logFile  = "logs/deploy_v2.log"
$doneFile = "logs/deploy_v2.done"

if ((Test-Path $doneFile) -and (-not $Force)) {
    Write-Host "[SKIP] Deploy already completed ($doneFile exists). Use -Force to re-deploy."
    exit 0
}
if ($Force -and (Test-Path $doneFile)) {
    Remove-Item -Force $doneFile
}

function Log-Msg {
    param([string]$msg)
    $ts   = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
    $line = "[$ts] $msg"
    Write-Host $line
    Add-Content -Path $logFile -Value $line -Encoding utf8
}

Log-Msg "=================================================="
Log-Msg "  deploy_v2.ps1 -- Build + Deploy to $projectName"
Log-Msg "=================================================="

# ---- Step 1: Vitest ----
Log-Msg "Step 1: Running tests in viewer/..."
Set-Location "$repoRoot/viewer"
Invoke-Native "cmd.exe" @("/c", "npm", "test") "$repoRoot/$logFile"
Set-Location $repoRoot

# ---- Step 2: Build ----
Log-Msg "Step 2: Building viewer..."
Set-Location "$repoRoot/viewer"
Invoke-Native "cmd.exe" @("/c", "npm", "run", "build") "$repoRoot/$logFile"
Set-Location $repoRoot

# ---- Step 3: Audit file sizes (25 MiB Pages limit) ----
Log-Msg "Step 3: Auditing viewer/dist file sizes..."
$maxBytes  = 25 * 1024 * 1024
$distFiles = Get-ChildItem -Path "viewer/dist" -Recurse -File
$oversized = @()
foreach ($f in $distFiles) {
    $sizeMB = ($f.Length / 1MB).ToString("0.00")
    Log-Msg "  $($f.FullName.Replace($repoRoot, '')) -- $sizeMB MB"
    if ($f.Length -gt $maxBytes) { $oversized += $f.FullName }
}
if ($oversized.Count -gt 0) {
    Log-Msg "[ERROR] Files exceeding 25 MiB: $($oversized -join ', ')"
    exit 1
}
Log-Msg "[PASS] All dist files are under 25 MiB."

# ---- Step 4: Deploy ----
Log-Msg "Step 4: Deploying viewer/dist to Cloudflare Pages '$projectName' (branch '$branch')..."
Invoke-Native "cmd.exe" @("/c", "npx", "wrangler", "pages", "deploy", "viewer/dist",
    "--project-name", $projectName, "--branch", $branch) $logFile

Set-Content -Path $doneFile -Value "DONE" -Encoding utf8
Log-Msg "[SUCCESS] Deployed to $projectName successfully."
