# Vercel Deployment Guide (Free Tier)

## Prerequisites
- Vercel account (free)
- GitHub account with this repo
- Neon.tech or Vercel Postgres account (free tier)

## Steps

### 1. Install Vercel CLI
```bash
npm install -g vercel
```

### 2. Login to Vercel
```bash
vercel login
```

### 3. Link to GitHub Repository
```bash
cd /path/to/gtm-engine
vercel link --project gtm-engine --yes
# Or create a new project interactively:
# vercel --confirm
```

### 4. Create Database (one-time)

**Neon.tech (Recommended):**
1. Visit https://console.neon.tech
2. Create new project → "Serverless PostgreSQL"
3. Copy connection string (starts with `postgresql://`)

**Vercel Postgres (Alternative):**
1. Visit https://vercel.com/postgresql/new
2. Create database (free tier: 100MB storage)
3. Copy connection string

### 5. Set Environment Variables
```bash
# Production environment variables
vercel env add DATABASE_URL "<your-postgres-connection-string>" --environment production --scope <your-vercel-username>
vercel env add NEXT_PUBLIC_GTM_URL "https://your-domain.vercel.app" --environment production --scope <your-vercel-username>
vercel env add GTM_INGEST_KEY "your-secret-key-here" --environment production --scope <your-vercel-username>
vercel env add ADMIN_EMAILS "your-email@example.com" --environment production --scope <your-vercel-username>
```

### 6. Deploy to Production
```bash
vercel --prod
```

### 7. Update DNS (optional)
After deployment, you can:
1. Go to Vercel Dashboard → <project> → Settings → Domains
2. Add your custom domain (e.g., gtm-engine.com)
3. Update CNAME/A records in your DNS provider

## Database URL Format (Neon/Vercel)
```
postgresql://username:password@host:5432/database?sslmode=require
```

## After Deployment

1. Visit the Vercel URL (https://your-project-name.vercel.app)
2. Run `/gtm-setup` in Claude Code to complete setup
3. The app auto-migrates the database on first visit

## Troubleshooting

**Build Errors:**
- Check environment variables are set correctly
- Verify DATABASE_URL format (include `sslmode=require`)

**Database Connection Issues:**
- Neon allows only 20 connections - restart function if blocked
- Check firewall rules if using self-hosted Postgres

**Reset Deployment:**
```bash
vercel --force
```