# the-website-dev

GitHub-OAuth-protected content manager for the public main-site repository.

## Architecture
- The main repository `aiden12910-12910/the-website` owns `content.json`.
- The main site's `public/js/site-content.js` reads `./content.json` directly. The main site does not call this Dev Worker to display content.
- This Worker authenticates developers through GitHub OAuth and a verified-email allowlist.
- After authentication, the Worker uses a separate fine-grained GitHub token stored as the Cloudflare secret `GITHUB_REPO_TOKEN` to read and update only the main repository's `content.json`.
- The token is never returned to the browser or placed in public files.
- The old main-site Worker token used by Issues and the existing Dev Mode Action controls is independent and must not be changed.

## New repository token
Create a **new fine-grained personal access token**. Do not reuse or replace the existing main-site token.
- Resource owner: the account that owns the main repository.
- Repository access: **Only select repositories** → `the-website`.
- Repository permissions: **Contents: Read and write**.
- Do not grant Issues, Actions, Administration, or other permissions in this first version.

Add it to Cloudflare Workers & Pages → `the-website-dev` → Settings → Variables and Secrets as secret `GITHUB_REPO_TOKEN`.

The Worker only uses this token after the GitHub OAuth session passes the verified-email allowlist check. The token stays server-side.

## OAuth and Turnstile
Keep the existing GitHub OAuth App and Turnstile configuration:
- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET` (secret)
- `AUTH_SECRET` (secret)
- `TURNSTILE_SITE_KEY`
- `TURNSTILE_SECRET` (secret)
- `DEVELOPER_EMAILS` (verified GitHub emails allowed to enter)
- Optional `GITHUB_CALLBACK_URL` = `https://the-website-dev.plat1num.dpdns.org/auth/github/callback`

OAuth requests only `read:user user:email` and are used for identity verification, not repository writes. Repository writes use the separate `GITHUB_REPO_TOKEN`.

## Cloudflare bindings
Only `AUTH_KV` remains for short-lived OAuth state. `CONTENT_KV` is no longer used. Keep its existing namespace intact until the new flow is verified; it can be detached later.

## Content editing
The admin reads and writes repository `aiden12910-12910/the-website`, branch `main`, file `public/content.json`. Save creates a normal commit. If the main site is connected to GitHub for deployment, its existing integration handles deployment. This project does not add or enable a new deployment trigger.

The migration JSON remains available as a fallback import source during transition. The main site's local `content.json` is the source of truth.

## GitHub Actions (prepared, not enabled)
Action-dispatch helper and workflow examples are stored under `templates/` as examples only. They are not imported by the Worker, no Actions API route is registered, and they are not active workflows. Do not enable them until explicitly requested.

The main site's existing Dev Mode panel, Issues submission, and Clear GitHub Issues Action activation are not modified. Keep its existing Worker token and configuration unchanged.

## Deployment and verification
1. Add `GITHUB_REPO_TOKEN` as a Cloudflare Worker secret.
2. Keep the existing OAuth, Turnstile, `AUTH_SECRET`, developer allowlist, and `AUTH_KV` configuration.
3. Deploy this Worker.
4. Sign in with an allowlisted GitHub account.
5. Confirm the editor loads `content.json` from the main repository, make a harmless test edit, save, and verify the GitHub commit.
6. Merge the main-site content PR before using the GitHub-backed editor.

Never put the new token in `public/`, browser JavaScript, HTML, or Git.
