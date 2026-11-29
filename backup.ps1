param([string]$name = "backup-" + (Get-Date -Format "yyyyMMdd-HHmm"))
New-Item -ItemType Directory -Force -Path "backups\$name" | Out-Null
robocopy backend "backups\$name\backend" /E /XD node_modules /NFL /NDL /NJH /NJS
robocopy public  "backups\$name\public"  /E /NFL /NDL /NJH /NJS
pg_dump -U postgres -d deploy_portal -f "backups\$name\db-backup.sql"
Write-Host "Backup saved to backups\$name"