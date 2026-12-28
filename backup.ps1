param([string]$name = "backup-" + (Get-Date -Format "yyyyMMdd-HHmm"))

# read the DB password from backend\.env so you never have to type it
$line = Get-Content "backend\.env" | Where-Object { $_ -match '^DB_PASSWORD=' } | Select-Object -First 1
if ($line) { $env:PGPASSWORD = $line.Substring('DB_PASSWORD='.Length).Trim().Trim('"') }

New-Item -ItemType Directory -Force -Path "backups\$name" | Out-Null
robocopy backend "backups\$name\backend" /E /XD node_modules /NFL /NDL /NJH /NJS
robocopy public  "backups\$name\public"  /E /NFL /NDL /NJH /NJS

pg_dump -U postgres -d deploy_portal -f "backups\$name\db-backup.sql"
if ($LASTEXITCODE -ne 0) {
  Write-Warning "Code was copied, but the DATABASE DUMP FAILED. Check DB_PASSWORD in backend\.env"
} else {
  Write-Host "Backup saved to backups\$name (code and database)"
}