$ErrorActionPreference = "Stop"
$pgDir = Join-Path -Path $PSScriptRoot -ChildPath ".tools\pgsql"
$pgData = Join-Path -Path $pgDir -ChildPath "data"
$pgCtl = Join-Path -Path $pgDir -ChildPath "bin\pg_ctl.exe"

Write-Host "Stopping PostgreSQL database server..."
& $pgCtl -D $pgData stop
Write-Host "PostgreSQL stopped."
