# Couchlist

A shared movie and TV watchlist for your household, built for phones.

**Status:** early. You can share lists, search for and add movies and shows, import a pasted list, and mark
things as watched. You can filter by the services you have and by length, sort, and drag titles into a
shared order. It installs to a phone's home screen, and lists open offline.

It runs on Cloudflare's free tier: a Worker (Hono) serves the API and a React app, and data lives in D1.

## How access works

- Anyone in `ALLOWED_EMAILS` can sign in with Google and create lists.
- Everyone else needs an invite link, which works once and expires after 7 days.
- Invited people become admins of that list. They can rename it and invite others.
- Only the owner can remove people or delete the list.

## Deploy

Pushes to `main` are tested, then deployed by GitHub Actions. Until the `production` environment has any
settings, the deploy step skips itself.

### 1. Google sign-in

In the [Google Cloud console](https://console.cloud.google.com/auth/clients):

1. Create a project and set up the consent screen with an **External** audience.
2. Create an OAuth client of type **Web application**.
3. Add this authorised redirect URI: `https://YOUR-APP-HOST/api/auth/callback/google`
4. Under **Audience**, publish the app. In testing mode, only people you add by hand can sign in.

The app only asks for name, email address and profile picture.

### 2. Cloudflare API token

Create a [custom token](https://dash.cloudflare.com/profile/api-tokens) with:

| Scope | Permission | Access |
|---|---|---|
| Account | Workers Scripts | Edit |
| Account | D1 | Edit |
| Zone | Workers Routes | Edit |

Limit it to your account and the one zone (domain) the app lives on. The zone permission isn't needed
for a `workers.dev` address.

### 3. GitHub environment

In the repository, go to **Settings → Environments** and create `production`. Limit its deployment branches
to `main`, then add:

| Kind | Name | Value |
|---|---|---|
| Variable | `APP_URL` | `https://YOUR-APP-HOST`, with no path |
| Secret | `CLOUDFLARE_API_TOKEN` | From step 2 |
| Secret | `CLOUDFLARE_ACCOUNT_ID` | Shown in the Cloudflare dashboard |
| Secret | `GOOGLE_CLIENT_ID` | From step 1 |
| Secret | `GOOGLE_CLIENT_SECRET` | From step 1 |
| Secret | `TMDB_TOKEN` | The long **API Read Access Token** from your [TMDB API settings](https://www.themoviedb.org/settings/api) |
| Secret | `BETTER_AUTH_SECRET` | Output of `openssl rand -base64 32` |
| Secret | `ALLOWED_EMAILS` | Comma-separated emails, or `*` to let anyone sign up |

Then run the **CI** workflow from the Actions tab. The first run creates the D1 database and the custom domain.

## Develop

Needs Node 22 or newer.

```sh
npm ci
cp .dev.vars.example .dev.vars   # then fill it in
npm run dev                      # http://localhost:5173
```

To sign in locally, use a separate Google OAuth client with the redirect URI
`http://localhost:5173/api/auth/callback/google`.

```sh
npm test            # Worker tests against a real local D1
npm run typecheck
```

Database changes go in a new numbered file in `migrations/`. They're applied before the new code is live,
so each one must also work with the previous version.

## Offline

- The service worker (`public/sw.js`) keeps the app itself and the posters you've seen.
- List data is saved in `localStorage` (`src/app/offline.ts`) and refreshed whenever the app is opened.
- Marking as watched, editing notes, reordering and removing work offline and sync later. If two people change the same title, the last
  change to sync wins. Everything else needs a connection.

## Data

This product uses the TMDB API but is not endorsed or certified by TMDB. Streaming availability comes from
JustWatch. Each title's details are refreshed about once a week. TMDB is free for non-commercial use only.

## License

[MIT](LICENSE)
