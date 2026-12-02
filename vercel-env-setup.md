# Adding Environment Variables to Vercel

## Step 1: Navigate to Environment Variables

```
Vercel Dashboard → Your Project → Settings → Environment Variables
```

## Step 2: Add Each Variable

Click "Add Variable" and enter:

### Production Variables

| Name | Value |
|------|-------|
| `APP_URL` | `https://your-project-name.vercel.app` |
| `ADMIN_EMAILS` | `bd@infiniteitindia.com` |
| `INGEST_API_KEY` | `5A35785B8557E6D5486DDC5E15CA6F9F144843BC921D54E91BA00A8DFA72875E` |
| `CRON_SECRET` | `40896A2C96D0BD0721C5333D08EF5B60231DD5E61043FCCBFD421FC8230733DE` |
| `DATABASE_URL` | `postgresql://...` (from Neon dashboard) |

**For `APP_URL`:** After adding other vars, check your project's "Settings → General" page for the actual URL. Replace the placeholder above.

## Step 3: Get Missing Keys

Before clicking Save, you need:

### Resend API Key (Required)
1. Go to https://resend.com
2. Sign up → Verify your domain
3. Dashboard → API Keys → Create API Key
4. Add variable: Name=`RESEND_API_KEY`, Value=`re_...`

### LLM API Key (Required)
Choose one:

**Option A: Claude (Anthropic)**
- https://console.anthropic.com
- API Keys → Create Key
- Add variable: `ANTHROPIC_API_KEY`

**Option B: Gemini (Google)**
- https://makersuite.google.com/app/apikey
- Add variable: `ANTHROPIC_API_KEY` (Vercel passes it as this name)

**Option C: OpenRouter**
- https://openrouter.ai/settings/api-keys
- Add variable: `ANTHROPIC_API_KEY`

## Step 4: Save and Redeploy

1. Click "Save" on all variables
2. Go to "Deployments" tab
3. Click "Redeploy" on latest successful deployment
4. Wait for new build to complete

## Step 5: Verify

Check "Deployments" → Click deployment → "Logs"
Look for:
- ✅ Database connection successful
- ❌ No DATABASE_URL errors
- ❌ No missing environment variable warnings