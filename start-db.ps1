$ErrorActionPreference = "Stop"
$pgDir = Join-Path -Path $PSScriptRoot -ChildPath ".tools\pgsql"
$pgData = Join-Path -Path $pgDir -ChildPath "data"
$pgCtl = Join-Path -Path $pgDir -ChildPath "bin\pg_ctl.exe"
$pgLog = Join-Path -Path $pgDir -ChildPath "pg.log"

if (-not (Test-Path -Path $pgData)) {
    Write-Error "Database cluster not initialized! Please run initdb first."
    exit 1
}

Write-Host "Starting PostgreSQL database server..."
& $pgCtl -D $pgData -l $pgLog -o "-p 5432" start
Write-Host "PostgreSQL started successfully."
