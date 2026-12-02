# Vercel Debug Guide for 404 Issue

## Quick Diagnosis Steps

### 1. Check Build Logs
Go to Vercel → Your Project → Deployments → Latest deployment → "View" → "Logs"

Look for:
- ✅ `npm run vercel-build`
- ✅ `Migrations applied to DATABASE_URL`
- ✅ `Admin ensured: bd@infiniteitindia.com`
- ✅ `Build completed successfully`

### 2. Check Environment Variables
Vercel → Settings → Environment Variables

Verify ALL are present:
- `DATABASE_URL` - Your Neon connection string
- `ADMIN_EMAILS` - `bd@infiniteitindia.com`
- `INGEST_API_KEY` - the generated key
- `CRON_SECRET` - the generated key
- `APP_URL` - your Vercel URL

### 3. Check Neon Database
Go to Neon dashboard → Check if tables exist:
- Should have `users`, `channels`, `playbook`, etc.
- Admin user should exist for `bd@infiniteitindia.com`

---

## Common Fixes

### Fix 1: Redeploy with Correct Build Command
In Vercel → Settings → General
- Build Command: `npm run vercel-build`
- Output Directory: `.next`
- Install Command: `npm install`

### Fix 2: Re-add Missing Environment Variables
Sometimes Vercel loses env vars during deploy. Double-check and re-add any missing ones.

### Fix 3: Manual Database Setup
If redeploys fail, you can:
1. Go to Neon dashboard → Queries
2. Run the migration SQL manually from `drizzle/0000_init.sql`
3. Then seed manually

---

## Health Check Endpoints

### Public Health Check:
```
GET /api/health
```
Returns: `{"ok":true,"db":true,...}`

### Context Endpoint (requires INGEST_API_KEY header):
```
GET /api/agent/context
Header: x-api-key: YOUR_INGEST_KEY
```

### Login:
```
POST /api/auth/login
Body: {"email":"bd@infiniteitindia.com"}
```
Returns: Login link to click

---

## If Still 404

1. **Check for typos in DATABASE_URL** - should start with `postgresql://`
2. **Verify Neon project allows connections** - check "Connection string" in Neon
3. **Ensure your Vercel project is linked to the correct branch**

Let me know what the build logs show!