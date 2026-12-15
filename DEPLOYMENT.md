# Node portal deployment

The portal must be served by this Node application so privileged GitHub requests stay on the server. Do not deploy `index.html` alone to a static host for private-vault access or GitHub writes.

## Required configuration

Set these as environment variables in the hosting provider's secret/configuration settings. Do not commit real values or place them in client-side JavaScript.

| Variable | Purpose |
| --- | --- |
| `APP_ORIGIN` | Exact public origin, for example `https://portal.example.com` (no path or trailing slash) |
| `HOST` | Interface for the host to bind; typically `0.0.0.0` on a managed Node host |
| `PORT` | Port provided by the hosting platform |
| `GITHUB_OAUTH_CLIENT_ID` | GitHub OAuth App client ID |
| `GITHUB_OAUTH_CLIENT_SECRET` | GitHub OAuth App client secret |
| `GITHUB_ALLOWED_USER` | Allowed GitHub login; defaults to `snghee` |
| `GITHUB_TOKEN` | Fine-grained token used only by the server |
| `OBSIDIAN_VAULT` | Optional local vault path for the local-file API |

Create a GitHub OAuth App and set its callback URL to:

```text
https://portal.example.com/auth/github/callback
```

Give the server-side fine-grained token access only to `snghee/Obsidian` and `snghee/private_vault`. Grant **Contents: Read and write** on `Obsidian` and **Contents: Read-only** on `private_vault`. The app limits private-vault reads to `my_token/` and writes/deletes to Markdown files in `Obsidian`.

The server accepts only the configured portal host and same-origin state-changing requests. In production (`NODE_ENV=production`), it refuses to start unless `APP_ORIGIN` uses HTTPS and all GitHub OAuth/token credentials are present; authentication cookies are then `Secure`. The default local configuration binds to `127.0.0.1`.

## Start and test

```bash
npm ci
npm test
npm start
```

OAuth sessions are held in memory for up to eight hours and are cleared when the server restarts. Users must sign in as the configured allowed GitHub account before using private-vault or write/delete features.
