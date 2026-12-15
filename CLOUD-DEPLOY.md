# Deploy KickBlerp with account verification

KickBlerp runs on Node.js with SQLite or Turso (libSQL). Render can deploy the existing GitHub branch and Cloudflare R2 can keep media independent of the web service filesystem. Configure the providers before publishing this version.

## Configure the existing Render service

- Set the build command to `npm ci`, the start command to `npm start`, and the health-check path to `/api/health`.
- Use Node.js 22 or later. The included Render Blueprint selects Node.js 24.
- Keep the existing `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET` to preserve the existing database and media.
- Set `NODE_ENV=production`, `PUBLIC_BASE_URL` to the exact HTTPS site origin, and `ALLOW_ACCOUNTS=1` for normal multi-user operation. Render is recognized as a trusted proxy. On another host use `TRUST_PROXY=1` only when a controlled reverse proxy sets and sanitizes the forwarded headers.
- Keep a strong `SESSION_SECRET` and set a separate `OTP_SECRET`. Each must be at least 32 characters. Generate a distinct `TOKEN_ENCRYPTION_KEY` of exactly 64 hexadecimal characters. Keep the same encryption key across deployments, database restores, and application instances.
- Set `OWNER_EMAIL` to the verified email that should have access to the server-owner controls.
- Set `EMAIL_FROM` and either `BREVO_API_KEY` or `RESEND_API_KEY` before starting production account mode. When both keys are set, KickBlerp uses Brevo.
- Configure Google and Kick as described below. Each integration becomes available when its client credentials are configured.
- Choose `ALLOW_ACCOUNTS=0` with a strong `MOD_PASSCODE` only for a dedicated single-studio installation without user accounts. Verified multi-user mode and moderator passcode mode are distinct production configurations.

Run this command separately for each new secret and put the result directly in the hosting provider's secret settings.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

For a new installation, create a Turso database, assign a read/write database token, and give an R2 Object Read & Write token access to the specific media bucket. Leave `R2_PUBLIC_BASE_URL` empty to serve R2 media through KickBlerp. Share OBS overlay URLs only with the people who need them. Those URLs grant access to the overlay by design, and uploaded media URLs used by OBS are unlisted bearer links.

## Configure transactional email

### Brevo Free with an existing mailbox

1. Choose Brevo's Free plan and finish account verification. Verify an address you control under **Settings → Senders, Domains & IPs → Senders**. Brevo can send transactional messages from its managed domain when you use a verified Gmail address.
2. Open **Settings → SMTP & API → API Keys & MCP** and create a restricted key with permission to send transactional email. Save it directly in Render as `BREVO_API_KEY`. Set `EMAIL_FROM` to the verified sender email or `KickBlerp <your-verified-address@gmail.com>`.
3. Check that transactional sending is active and deliver a test email to a mailbox other than the sender. The 300 sends per day are shared across the account. If the provider queues messages past the daily limit, an OTP may expire before delivery.

[Brevo Free limits](https://help.brevo.com/hc/en-us/articles/208580669-FAQs-What-are-the-limits-of-the-Free-plan) · [Sender setup](https://help.brevo.com/hc/en-us/articles/208836149-Create-a-new-sender-From-name-and-From-email) · [Sender address replacement](https://help.brevo.com/hc/en-us/articles/14925263522578-Comply-with-Gmail-Yahoo-and-Microsoft-s-requirements-for-email-senders)

### Resend with a domain you control

1. In Resend, verify a sending domain and publish the DNS records Resend supplies. Use a verified domain for delivery to Gmail, Outlook, and other external destinations.
2. Create a sending API key. Store it as `RESEND_API_KEY`. Set `EMAIL_FROM` to an address on the verified domain, such as `KickBlerp <accounts@your-domain.example>`.
3. On a staging instance, verify delivery to a mailbox you control and test registration, one resend, password reset, and the post-reset notification. Check the Resend dashboard for delivery or bounce details.

The Resend sandbox sender is suitable for its permitted test recipients. The application stores keyed code digests, enforces five-minute expiry and a 60-second resend cooldown, and never logs the codes. Recovery requests display the same message for existing and unknown addresses.

[Resend verified domains](https://resend.com/docs/dashboard/domains/introduction) · [Resend send-email API](https://resend.com/docs/api-reference/emails/send-email)

## Configure Google sign-in

1. Set up the OAuth consent screen in Google Cloud and create an OAuth client of type **Web application**. Add the accounts you will use as test users while the consent screen is in testing.
2. Add the exact authorized redirect URI for each environment. Use `https://kickblerp.onrender.com/api/auth/google/callback` in production and `http://localhost:3456/api/auth/google/callback` when developing locally on that origin.
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. The callback is derived from `PUBLIC_BASE_URL`; `GOOGLE_REDIRECT_URI` can explicitly specify the same application origin and callback path.
4. Test new-user sign-up, returning sign-in, and the dashboard’s **Link Google** action from an existing verified account.

Google-authenticated Gmail and Workspace addresses can activate a new account after the server verifies the ID token. For a third-party mailbox that Google does not host, verify the mailbox through KickBlerp first and then use **Link Google**. Existing email accounts always use explicit dashboard linking with the matching Google email.

[Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) · [Google ID token verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)

## Configure Kick linking

1. Create or open the application in the [Kick Developer Portal](https://kick.com/settings/developer). Store the client ID and secret as `KICK_CLIENT_ID` and `KICK_CLIENT_SECRET`.
2. Set its production callback to `https://kickblerp.onrender.com/api/auth/kick/callback` and its webhook to `https://kickblerp.onrender.com/api/webhooks/kick`. For local OAuth, use the exact localhost callback `http://localhost:3456/api/auth/kick/callback`. An optional `KICK_REDIRECT_URI` must match the application origin and callback path.
3. Approve the scopes used by the existing features. These are `user:read`, `channel:read`, `channel:rewards:read`, `channel:rewards:write`, and `events:subscribe`.
4. Sign in to KickBlerp, choose **Link Kick Account**, approve on Kick, and confirm that the dashboard displays the linked channel. Test reward sync, an OBS alert, reconnect, and disconnect on staging.
5. Existing links retain their channel data and OBS URL. Select **Reconnect Kick Account** if Kick rejects the stored authorization or a token has expired. Disconnecting clears local credentials and attempts provider revocation; if the provider cannot confirm it, review authorized apps in Kick.

[Kick App Setup](https://docs.kick.com/getting-started/kick-apps-setup.md) · [Kick OAuth 2.1](https://docs.kick.com/getting-started/generating-tokens-oauth2-flow) · [Kick scopes](https://docs.kick.com/getting-started/scopes.md)

## Back up, migrate, and deploy

1. Back up the current Turso database or SQLite file before the upgrade. Keep the backup and the encryption key protected. Historic backups can contain plaintext Kick tokens from older versions.
2. Test against a staging copy with its own credentials and encryption key. Install dependencies with `npm ci`, then run `npm run migrate` using the staging configuration. Migrations also run automatically at startup.
3. Run `npm test`. Tests cover the application’s HTTP flows and use doubles for email and OAuth. Real provider credentials are not required for the test suite.
4. Configure Render's production environment before the first rollout. Deploy the tested commit to the existing service and check `/api/health`, provider delivery, Google login, and a real Kick link and alert from a test account. To run migrations separately, run `npm run migrate` with the same environment as that service.
5. Tell existing users to sign in with their existing password and complete email verification. Old sessions are retired, successful legacy password logins upgrade to Argon2id, and existing records are preserved. Users who no longer have their old password can recover it through their mailbox.
6. Older application versions cannot read encrypted Kick credentials. Plan a forward fix if a rollback is needed after migration and preserve the current database and encryption key. Never restore over newer production data without a separate recovery decision.

### Database changes

The migration adds verification and update timestamps and an authentication version to `users`, introduces external identities, challenge and OAuth state tables, and adds indexes for case-insensitive unique email addresses and session lookup. New sessions are stored as digests. The accounts table retains its legacy non-null password column for an additive migration; an empty value represents an OAuth-only account. Kick link, sync, reconnect and token-version fields are additive columns on `streamers`. The migration encrypts legacy Kick tokens in place without recreating the database. Conflicting emails introduced outside KickBlerp must be resolved before the unique index can be created.

### Local development

Copy `.env.example` to `.env`, choose `PUBLIC_BASE_URL=http://localhost:3456`, and leave production/proxy mode off unless you are testing a trusted HTTPS proxy. Run `npm ci`, `npm test`, and `npm start`. Use `DATA_DIR` to select a disposable database for authentication tests. With no external database configured the app uses SQLite. If a local encryption key comes from `data/.kick-token-key`, keep that file with the database backup. Use its existing value as `TOKEN_ENCRYPTION_KEY` if moving that encrypted database to a configured environment.
