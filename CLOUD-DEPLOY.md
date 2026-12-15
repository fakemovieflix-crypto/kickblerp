# KickBlerp Free Cloud Deployment Guide ($0/month)

Run KickBlerp 24/7 in the cloud with **permanent sound storage** and **zero PC / ngrok dependency**:
- **Cloudflare R2** -> 10 GB free storage + unlimited free bandwidth for all uploaded sounds & GIFs.
- **Turso (libSQL)** -> Free cloud SQLite database for rewards, Kick tokens, settings, and redemption history.
- **Render (Free Web Service)** -> Hosts KickBlerp at `https://your-app.onrender.com` for free.

---

## Step 1: Create your free Turso Database
1. Go to https://turso.tech and sign up free with GitHub.
2. Click **Create Database** (e.g., name: `kickblerp`, pick a region close to you/Render).
3. Copy the **Database URL** (starts with `libsql://...`) -> this is `TURSO_DATABASE_URL`.
4. Click **Create Token** (Read & Write, never expires) -> this is `TURSO_AUTH_TOKEN`.

---

## Step 2: Create your free Cloudflare R2 Storage
1. Log in to https://dash.cloudflare.com -> in the left menu open **R2 Object Storage**.
   *(Cloudflare asks for a $0 payment verification method once; R2 gives 10 GB storage and unlimited egress free every month.)*
2. Click **Create bucket** -> name it `kickblerp-sounds` -> click **Create bucket**.
3. Open **R2 Overview** -> click **Manage R2 API Tokens** -> **Create API Token**.
4. Choose **Object Read & Write**, select your `kickblerp-sounds` bucket (or all buckets), and click **Create API Token**.
5. Copy these values right away:
   - **Account ID** (from R2 Overview or the endpoint URL `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`) -> `R2_ACCOUNT_ID`
   - **Access Key ID** -> `R2_ACCESS_KEY_ID`
   - **Secret Access Key** -> `R2_SECRET_ACCESS_KEY`
   - Bucket name (`kickblerp-sounds`) -> `R2_BUCKET`
6. *(Optional)* In the bucket **Settings** -> **Public Development URL (`r2.dev`)** -> click **Enable**. If enabled, paste that URL as `R2_PUBLIC_BASE_URL` (e.g. `https://pub-xxxx.r2.dev`). Even if you leave `R2_PUBLIC_BASE_URL` blank, KickBlerp streams audio seamlessly via `/media/r2/...`.

---

## Step 3: Upload KickBlerp to a Private GitHub Repo
1. Create a **Private** repository on https://github.com (e.g. `kickblerp-cloud`).
2. Upload/push the `C:\Users\REFLEX\.gemini\antigravity\scratch\kickblerp` folder (the `.gitignore` file automatically keeps `.env`, `data/`, and `node_modules/` private on your PC).

---

## Step 4: Deploy Free on Render
1. Sign up free at https://render.com with your GitHub account.
2. Click **New +** -> **Web Service** (or **Blueprint** since `render.yaml` is already included) -> select your private `kickblerp-cloud` repo.
3. Confirm settings:
   - **Runtime**: Node
   - **Build Command**: `npm install`
   - **Start Command**: `node server.mjs`
   - **Plan**: Free ($0/month)
4. Add these **Environment Variables** in Render:
   - `PUBLIC_BASE_URL` = `https://your-app-name.onrender.com` *(exact URL Render gives you, no trailing `/`)*
   - `SESSION_SECRET` = `<any-long-random-text>`
   - `MOD_PASSCODE` = *(leave blank so users sign up / log in with Email + Password to get separate isolated dashboards; only set this if you want a single-passcode shared dashboard instead)*
   - `TURSO_DATABASE_URL` = `libsql://...`
   - `TURSO_AUTH_TOKEN` = `...`
   - `R2_ACCOUNT_ID` = `...`
   - `R2_ACCESS_KEY_ID` = `...`
   - `R2_SECRET_ACCESS_KEY` = `...`
   - `R2_BUCKET` = `kickblerp-sounds`
   - `R2_PUBLIC_BASE_URL` = `https://pub-xxxx.r2.dev` *(optional)*
   - `KICK_CLIENT_ID` = `<your Kick App Client ID>`
   - `KICK_CLIENT_SECRET` = `<your Kick App Client Secret>`
5. Click **Deploy Web Service** and wait ~2 minutes. Open `/api/health` — you should see `{"ok":true,"db":"turso","storage":"r2"}`.

---

## Step 5: Connect Kick & Your Friend's OBS Once
1. Go to https://kick.com/settings/developer -> edit your Kick App:
   - **Redirect URL**: `https://your-app-name.onrender.com/api/auth/kick/callback`
   - **Webhook URL**: `https://your-app-name.onrender.com/api/webhooks/kick`
2. Open `https://your-app-name.onrender.com` -> enter your `MOD_PASSCODE` to unlock the Moderator Studio.
3. Copy your **Friend Connect Link** from the Kick & Hosting Guide and send it to your streamer friend so they authorize once.
4. Send your friend the updated OBS Browser Source URL (`https://your-app-name.onrender.com/overlay/...`) or `kickblerp-obs.html` once. Every future sound upload, GIF, trim, and reward edit happens on Cloudflare R2 + Turso automatically — you will never need ngrok or your PC turned on again!

---

## Free Tip: Prevent Render Free Tier Sleep During Streams
Render's free plan sleeps after 15 minutes with no HTTP traffic. To keep OBS & Kick webhooks instant 24/7 for free:
1. Create a free account at https://uptimerobot.com.
2. Add an **HTTP(s) Monitor** pointing to `https://your-app-name.onrender.com/api/health` every **5 minutes**.
