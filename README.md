# KickBlerp — Unlimited Free Kick Sound Alerts & Channel Points

A self-hostable, multi-user **Blerp alternative** built specifically for **Kick** streamers and viewers — **100% free with unlimited sound uploads, unlimited channel point rewards, TTS, chat commands, and OBS Studio Browser Source integration**.

## Features
- **Unlimited Custom Sounds**: Upload unlimited MP3, WAV, OGG, WebM, M4A, AAC, or FLAC files (plus custom alert GIFs/images) or import direct audio URLs. Includes 12 built-in synthesized WAV starter sound effects ready out-of-the-box.
- **Kick Channel Point Rewards Integration**: Official **Kick Public API v1** & **OAuth 2.1 with PKCE** (`id.kick.com/oauth/authorize`). Create, edit, enable/disable, and sync rewards directly with your Kick channel.
- **Real-Time Redemptions (Webhooks + Polling Fallback)**:
  - Verifies official `Kick-Event-Signature` RSA-SHA256 webhooks (`channel.reward.redemption.updated` and `chat.message.sent`).
  - Also includes an automatic background poller for pending redemptions when running on `localhost` without a public HTTPS webhook URL.
- **OBS Studio Browser Source Overlay**: Unique `/overlay/<key>` URL per streamer with sequential queue or chaos/overlap mode, master volume, cooldowns, Text-to-Speech (TTS), and live skip/pause/clear controls.
- **Shareable Viewer Soundboard**: Public `/u/<slug>` page where viewers can preview all your enabled Channel Point sound alerts.
- **Multi-User Ready**: Every Kick streamer who signs in with OAuth gets their own dashboard, rewards, sounds, overlay URL, and public soundboard.

## Quick Start (Windows / Mac / Linux)
Requires **Node.js 22+** (zero `npm install` needed — uses built-in `node:sqlite`, `node:http`, and `fetch`).

```bash
node server.mjs
```

Then open **http://localhost:3456** in your browser.

## Connecting to Live Kick Accounts
1. Create a free app at **https://kick.com/settings/developer** with scopes:
   `user:read`, `channel:read`, `channel:rewards:read`, `channel:rewards:write`, `events:subscribe`.
2. Set your Redirect URI to `http://localhost:3456/api/auth/kick/callback` (or your HTTPS domain).
3. Click **Kick App Setup** in the top bar (or copy `.env.example` to `.env`) and enter your Client ID & Client Secret.
4. Click **Connect with Kick**.
5. Copy your **OBS Browser Source URL** from the *OBS Browser Source* tab and add it as a Browser Source in OBS Studio (1920×1080, *Control audio via OBS* checked).
