# the-website-dev

GitHub-OAuth-protected developer control center for the main website repository.

## What this console does

The console manages the GitHub repository `aiden12910-12910/the-website` and reads Cloudflare Worker deployment history for the main site.

- **Actions:** discover workflows automatically, view recent runs, trigger workflows, enable/disable workflows, cancel runs, re-run failed runs, inspect jobs and logs.
- **Deployments:** inspect Cloudflare Worker deployment history and reapply the currently active Worker version.
- **Repository:** list branches and recent commits.
- **Pull Requests:** list, create, close, reopen and merge pull requests. Merging requires typing the exact confirmation phrase `MERGE #<number>`.
- **Issues:** list, create, close and reopen issues.
- **System Status:** check GitHub repository, Actions and Cloudflare API access.

The content editor and all `/api/html` and `/api/content` editing endpoints have been removed. This Worker does not read or write the main site's `public/index.html`, `content.json`, or page content.

## Architecture

- This is a Cloudflare Worker with static assets in `public/`.
- GitHub OAuth and the verified-email allowlist gate all console access.
- `AUTH_KV` stores short-lived OAuth state only.
- The repository token is stored only as a Cloudflare Worker secret and is never returned to browser code.
- The main website remains an independent Cloudflare Worker named `the-website`.
- The main repository currently has a `clear-issues.yml` workflow with `workflow_dispatch`; no GitHub Actions source-deployment workflow was found.
- The main site's `wrangler.jsonc` configures a Worker entry point and static assets. Cloudflare deployment history is therefore queried directly from the Cloudflare Workers API.

## Existing authentication settings

Keep the existing Worker secrets/configuration:

- `AUTH_SECRET`
- `DEVELOPER_EMAILS`
- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `TURNSTILE_SECRET`
- `TURNSTILE_SITE_KEY`
- `GITHUB_CALLBACK_URL` (optional; if set, use `https://the-website-dev.plat1num.dpdns.org/auth/github/callback`)

Keep the existing `AUTH_KV` binding. `CONTENT_KV` is not used and is not required.

## Update GitHub token permissions

The existing `GITHUB_REPO_TOKEN` is currently documented as Contents-only. The new console needs additional least-privilege permissions on **only** the `the-website` repository.

Create/update a fine-grained token with:

- **Repository access:** Only select repositories → `the-website`.
- **Metadata:** Read-only.
- **Contents:** Read-only (used for repository metadata/commit and branch browsing).
- **Actions:** Read and write (workflow discovery, dispatch, enable/disable, run cancellation/retry, job and log inspection).
- **Issues:** Read and write (list/create/close/reopen).
- **Pull requests:** Read and write (list/create/close/reopen/merge).

Store it as the Worker secret `GITHUB_REPO_TOKEN`. Do not paste the token into chat, HTML, JavaScript, GitHub files, or public variables.

If a GitHub operation returns 403, check the permission named in the API error and add only that missing permission.

## Cloudflare deployment access

To read deployment history and reapply the currently active Worker version, add these as Worker secrets:

- `CLOUDFLARE_API_TOKEN`: an API token scoped to the account containing the main `the-website` Worker, with **Workers Scripts Read** and **Workers Scripts Write** permissions.
- `CLOUDFLARE_ACCOUNT_ID`: the account ID containing the main `the-website` Worker.

The account ID is not a credential, but is stored as a secret here to keep all Worker configuration values in one place.

The console's deployment action creates a new Cloudflare deployment using the version allocation of the latest deployment. It **does not rebuild source code** and is labelled “Reapply active version” in the UI. A true source rebuild/redeploy pipeline is not currently present in the main repository; adding one would require a separate reviewed change to the main repository and a build/deploy workflow.

Without the two Cloudflare secrets, the rest of the GitHub console remains usable and the deployment page reports that Cloudflare access is not configured.

## Security and operation notes

- All API routes except public configuration and OAuth callbacks require a valid developer session.
- Write routes require a same-origin request.
- Merge requires the exact phrase `MERGE #<number>` and an authenticated session.
- Destructive repository administration, secret management, repository deletion, and branch deletion are intentionally not exposed.
- No Cloudflare secret, KV binding, deployment, or existing PR is changed by preparing this branch.
- Do not enable or deploy this branch until the PR has been reviewed and merged by the repository owner.

## Local development

```bash
npm install
npm run dev
```

The Worker uses the existing Wrangler configuration in `wrangler.jsonc`.
