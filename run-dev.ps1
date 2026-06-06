$ErrorActionPreference = "Stop"

# Paths
$toolsDir = Join-Path -Path $PSScriptRoot -ChildPath ".tools"
$nodeBin = Join-Path -Path $toolsDir -ChildPath "node\node.exe"
$pgDir = Join-Path -Path $toolsDir -ChildPath "pgsql"
$pgData = Join-Path -Path $pgDir -ChildPath "data"
$pgCtl = Join-Path -Path $pgDir -ChildPath "bin\pg_ctl.exe"
$pgLog = Join-Path -Path $pgDir -ChildPath "pg.log"
$createdb = Join-Path -Path $pgDir -ChildPath "bin\createdb.exe"
$psql = Join-Path -Path $pgDir -ChildPath "bin\psql.exe"

# 1. Start database if not already running
Write-Host "Checking PostgreSQL database status..." -ForegroundColor Cyan
$pgRunning = $false

# Try checking if server is responding on port 5432
try {
    $tcpConnection = Test-NetConnection -ComputerName "127.0.0.1" -Port 5432 -InformationLevel Quiet
    if ($tcpConnection) {
        $pgRunning = $true
        Write-Host "PostgreSQL is already running." -ForegroundColor Green
    }
} catch {
    # Ignore
}

if (-not $pgRunning) {
    Write-Host "Starting PostgreSQL database server..." -ForegroundColor Yellow
    & $pgCtl -D $pgData -l $pgLog -o "-p 5432" start
    Start-Sleep -Seconds 3
}

# 2. Check and Create balajis_erp database if needed
Write-Host "Verifying database 'balajis_erp'..." -ForegroundColor Cyan
$dbExists = $false
try {
    # Run a simple query to check database existence
    & $psql -U postgres -d balajis_erp -c "SELECT 1" -q 2>$null
    $dbExists = $true
    Write-Host "Database 'balajis_erp' exists." -ForegroundColor Green
} catch {
    # DB does not exist
}

if (-not $dbExists) {
    Write-Host "Database 'balajis_erp' not found. Creating..." -ForegroundColor Yellow
    try {
        & $createdb -p 5432 -U postgres balajis_erp
        Write-Host "Database 'balajis_erp' created successfully." -ForegroundColor Green
    } catch {
        Write-Host "Failed to create database: $_" -ForegroundColor Red
    }
}

# 3. Launch Backend with Nodemon
Write-Host "Launching Node.js Express server with Nodemon..." -ForegroundColor Cyan
$nodemonPath = Join-Path -Path $PSScriptRoot -ChildPath "node_modules\nodemon\bin\nodemon.js"

try {
    & $nodeBin $nodemonPath src/server.js
} finally {
    # 4. Stop database server on exit to keep environment clean
    Write-Host "`nStopping database server..." -ForegroundColor Yellow
    try {
        & $pgCtl -D $pgData stop
        Write-Host "Database server stopped." -ForegroundColor Green
    } catch {
        Write-Host "Database was already stopped or failed to stop."
    }
}
