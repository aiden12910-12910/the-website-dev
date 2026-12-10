# the-website-dev

A separate, public administration project for the-website. It uses GitHub OAuth (no password and no email-sending provider), Cloudflare Turnstile, Workers, and Workers KV.

## Free-only design

- GitHub OAuth App: free.
- Cloudflare Workers Free: used for OAuth callback and authenticated JSON API.
- Cloudflare Workers KV Free: two namespaces for short-lived OAuth state and saved JSON.
- Cloudflare Turnstile: free.
- Cloudflare DNS: free plan.
- No paid email API, paid database, paid authentication provider, or paid Worker plan is required.

Cloudflare free quotas and product terms can change. Stay on the Workers Free plan and do not enable paid add-ons. If Cloudflare asks for a payment method or upgrade, stop rather than proceeding.

## 1. Create the GitHub repository

Create a public repository named `the-website-dev` under your account. Upload the contents of this folder to the repository root. Do not upload secrets.

## 2. Create two KV namespaces

In Cloudflare Dashboard, open Workers & Pages > KV and create:
- `THE_WEBSITE_DEV_AUTH`
- `THE_WEBSITE_DEV_CONTENT`

Copy each namespace ID into `wrangler.jsonc`, replacing the two `REPLACE_WITH_...` placeholders.

## 3. Create GitHub OAuth App

Open GitHub Settings > Developer settings > OAuth Apps > New OAuth App.
- Application name: `the-website-dev`
- Homepage URL: `https://YOUR-ADMIN-HOSTNAME`
- Authorization callback URL: `https://YOUR-ADMIN-HOSTNAME/auth/github/callback`

Save the Client ID and generate a Client Secret.

## 4. Create Cloudflare Turnstile widget

Create a Turnstile widget and allow only your admin hostname. Copy its Site Key and Secret Key.

Set the public Site Key in `public/admin.js` by replacing `window.DEV_TURNSTILE_SITE_KEY` with the actual public key. This key is not secret. Set the Secret Key as a Worker secret.

## 5. Configure Worker variables and secrets

Set these Worker secrets (never commit them):
- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `TURNSTILE_SECRET`
- `AUTH_SECRET` (a long random value; use a password manager to generate it)

Set this Worker plaintext variable:
- `DEVELOPER_EMAILS` = newline-separated allowlist of developer email addresses. Example:
  `first@example.com`
  `second@example.com`

Optional:
- `GITHUB_CALLBACK_URL` = exact callback URL above. If omitted, the Worker derives it from the request hostname.

The Worker asks GitHub for the user's email list and accepts only an email that GitHub marks `verified` and that matches the allowlist. The email address does not need to receive a separate one-time code.

## 6. Deploy on the free plan

Install Node.js and Wrangler locally, authenticate with `npx wrangler login`, then run:
- `npx wrangler deploy`

Deploying a Worker with KV bindings and static assets may require creating the Worker in your Cloudflare account first. Keep the account on the Free plan. Do not add a payment method or select Workers Paid.

## 7. Attach the subdomain

In Cloudflare Workers & Pages, open the deployed Worker > Settings > Domains & Routes and add your subdomain, for example `dev.YOUR-DOMAIN`. The domain must already be active in the same Cloudflare account. Use the exact hostname you configured in GitHub OAuth and Turnstile.

## 8. Security and behavior

- Turnstile is checked by the Worker before GitHub OAuth begins.
- OAuth state is random, stored in KV, and expires after 10 minutes.
- The Worker retrieves GitHub verified email addresses and checks the allowlist.
- The Worker issues an HMAC-signed 24-hour session.
- The Worker stores the signed session in an HttpOnly, Secure, SameSite=Lax cookie. The browser stores only a verification marker and timestamp in localStorage. The timestamp is only a local cache/expiry hint; the Worker validates the cookie signature and expiry on every content API request.
- JSON GET and PUT are protected by Worker-side authorization.
- `More Info` can be marked with `lockedLast: true`; the editor keeps it last.
- GitHub Issues remains a single content item.

## Main website integration

The integration branch adds a public, read-only endpoint:

- `GET https://the-website-dev.plat1num.dpdns.org/api/public-content`
- It reads the `content` key from `CONTENT_KV`.
- Browser CORS is restricted to `https://the-website.plat1num.dpdns.org`.
- Only `GET` and `OPTIONS` are supported. The existing `/api/content` GET/PUT remains protected by the developer session.
- The main website loads announcements, promotion cards, game links, and navigation from this endpoint. Its complex How to Use, Issues, and More Info markup stays in the main site's HTML and can be repositioned through `settings.layout`.

### Initial content bootstrap

The original 44 items are stored in `migration/legacy-content.json`; the matching static asset at `public/migration/legacy-content.json` is served by the Worker. Keep these two files synchronized when changing the initial seed.

If the `content` key is missing from `CONTENT_KV`, the first GET to either `/api/public-content` or the authenticated `/api/content` automatically seeds that key from the static migration asset. Existing KV content is never overwritten by this bootstrap.

The admin's **Import original site content** button also reads `/migration/legacy-content.json`, then requires **Save to Worker** to persist manual changes. Do not clear the `CONTENT_KV` namespace.

- Add Cloudflare WAF/rate-limiting rules where available on your account. Turnstile and the platform's default DDoS protection do not replace authorization or careful rate limiting.
- Do not put any secret in `public/`, `admin.js`, migration JSON, or GitHub.


## Required production Worker variables

- `GITHUB_CLIENT_ID` (plain-text variable)
- `GITHUB_CLIENT_SECRET` (secret)
- `DEVELOPER_EMAILS` (plain-text variable; one verified GitHub email per line)
- `AUTH_SECRET` (secret; long random value)
- `TURNSTILE_SITE_KEY` (plain-text variable)
- `TURNSTILE_SECRET` (secret)
- `GITHUB_CALLBACK_URL` (optional plain-text variable; if set, use `https://the-website-dev.plat1num.dpdns.org/auth/github/callback`)

The Worker exposes the public Turnstile Site Key through `/api/config`. The Secret Key remains server-side. Protected content API requests authenticate using the `twd_session` HttpOnly cookie; the browser does not store a bearer session token.
