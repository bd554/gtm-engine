# Test Migration and Seed Script
# Run this to verify the database setup works locally

Write-Host "Testing GTM Engine Migration and Seed..." -ForegroundColor Cyan

# Set env vars for local testing
$env:DATABASE_URL = ""  # Empty = use PGlite
$env:ADMIN_EMAILS = "bd@infiniteitindia.com"

# Run migration
Write-Host "`n[1/2] Running migrations..." -ForegroundColor Yellow
npx tsx scripts/migrate.ts

if ($LASTEXITCODE -ne 0) {
    Write-Host "ERROR: Migration failed!" -ForegroundColor Red
    exit 1
}

Write-Host "✓ Migrations completed successfully" -ForegroundColor Green

# Run seed
Write-Host "`n[2/2] Running seed..." -ForegroundColor Yellow
npx tsx scripts/seed.ts

if ($LASTEXITCODE -ne 0) {
    Write-Host "ERROR: Seed failed!" -ForegroundColor Red
    exit 1
}

Write-Host "✓ Seed completed successfully" -ForegroundColor Green

# Start dev server briefly to test
Write-Host "`nStarting dev server to test..." -ForegroundColor Cyan
Write-Host "Visit http://localhost:3000/api/health" -ForegroundColor Yellow
Write-Host "Press Ctrl+C to stop" -ForegroundColor Gray

npm run dev

# Cleanup on exit
trap {
    Write-Host "`nShutting down..." -ForegroundColor Cyan
}