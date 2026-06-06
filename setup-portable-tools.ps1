$ErrorActionPreference = "Stop"

# Create .tools folder
$toolsDir = Join-Path -Path $PSScriptRoot -ChildPath ".tools"
if (-not (Test-Path -Path $toolsDir)) {
    New-Item -ItemType Directory -Path $toolsDir | Out-Null
    Write-Host "Created .tools folder"
}

$nodeZip = Join-Path -Path $toolsDir -ChildPath "node.zip"
$nodeUrl = "https://nodejs.org/dist/v20.11.0/node-v20.11.0-win-x64.zip"

$pgZip = Join-Path -Path $toolsDir -ChildPath "postgresql.zip"
$pgUrl = "https://get.enterprisedb.com/postgresql/postgresql-16.14-1-windows-x64-binaries.zip"

# Download and extract Node.js
$nodeExtractedDir = Join-Path -Path $toolsDir -ChildPath "node"
if (-not (Test-Path -Path $nodeExtractedDir)) {
    Write-Host "Downloading Node.js from $nodeUrl ..."
    & curl.exe -L -o $nodeZip $nodeUrl
    Write-Host "Extracting Node.js..."
    Expand-Archive -Path $nodeZip -DestinationPath $toolsDir
    Remove-Item -Path $nodeZip
    
    # Rename node folder for easier path mapping
    $tempNodeDir = Join-Path -Path $toolsDir -ChildPath "node-v20.11.0-win-x64"
    if (Test-Path -Path $tempNodeDir) {
        Rename-Item -Path $tempNodeDir -NewName "node"
        Write-Host "Node.js extracted to .tools/node"
    }
} else {
    Write-Host "Node.js already exists."
}

# Download and extract PostgreSQL
$pgExtractedDir = Join-Path -Path $toolsDir -ChildPath "pgsql"
if (-not (Test-Path -Path $pgExtractedDir)) {
    Write-Host "Downloading PostgreSQL from $pgUrl using curl.exe..."
    & curl.exe -L -o $pgZip $pgUrl
    Write-Host "Extracting PostgreSQL..."
    Expand-Archive -Path $pgZip -DestinationPath $toolsDir
    Remove-Item -Path $pgZip
    Write-Host "PostgreSQL extracted to .tools/pgsql"
} else {
    Write-Host "PostgreSQL already exists."
}

Write-Host "Portable setup completed successfully!"
