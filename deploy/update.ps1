# Production update on the Windows server. Run as Administrator from any folder:
#   powershell -ExecutionPolicy Bypass -File C:\Users\Administrator\metrafinance\deploy\update.ps1
# Order matters on Windows: the app must be stopped before `npm ci` (running files are locked),
# and it is restarted from the ecosystem file (never `--update-env`, which would replace the
# TEMP fix with the current shell's environment).
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$env:PM2_HOME = 'C:\ProgramData\pm2\home'
Set-Location $root
git pull --ff-only
pm2 stop metra-hub
try {
  npm ci --no-audit --no-fund
  npm run build
  npm run db:migrate
  icacls $root /grant "*S-1-5-19:(OI)(CI)M" /T /Q | Out-Null
} finally {
  pm2 delete metra-hub
  pm2 start deploy\ecosystem.config.cjs
  pm2 save
}
Start-Sleep 10
(Invoke-WebRequest -UseBasicParsing http://127.0.0.1:3030/api/health).Content
