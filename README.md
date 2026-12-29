# Contribution Cloud

Generate an interactive map of your GitHub projects, then download a standalone HTML file. Try the bundled example from [@namin](https://github.com/namin/namin) without a token.

The app follows the selection rule in `gen.py`. It checks your **public starred repositories** and keeps ones where GitHub lists you among the first 30 contributors. This can miss unstarred projects and contributions to large projects. Topics from a public same-name personal fork fill in missing upstream topics. The app filters singletons after collecting all pages. The Languages view uses each repository’s primary language.

## Run locally

Use Node.js 22.19 or newer and npm.

```sh
npm ci
npm run dev
```

Open the localhost address printed by Wrangler. The example and all automated tests work without GitHub or Cloudflare credentials. Generating your own cloud requires a token and a network connection to GitHub. Use the back arrow to start over. **Download HTML** saves the full interactive snapshot, including public repository descriptions and contribution counts. Anyone who receives the file can read this data.

## Token handling

- Only use a deployment whose operator you trust. The browser passes your token in the Authorization header of each same-origin scan request. The Cloudflare Worker reads it to call GitHub. A deployment operator who changes the code could capture it.
- Use a short-lived [fine-grained token](https://github.com/settings/personal-access-tokens/new) with public repositories (read-only), read access to [Starring](https://docs.github.com/en/rest/activity/starring#list-repositories-starred-by-a-user) under account permissions and read-only [Metadata](https://docs.github.com/en/rest/repos/repos#list-repository-contributors). No write access is required.
- The app clears the input on submit. It keeps the token in memory during the scan, skips HTTP caching for scan requests, and never writes it to browser storage, D1, logs or downloaded HTML. Keep request headers out of proxy logs and monitoring. The Worker has no deployment-wide GitHub secret.
- For a public service where visitors should not have to paste credentials, consider [GitHub App authorization](https://docs.github.com/en/rest/authentication/keeping-your-api-credentials-secure).

## Deploy to Cloudflare

```sh
npm run check
npx wrangler login
npm run deploy
```

This deploys a [Worker and static assets](https://developers.cloudflare.com/workers/static-assets/). The `CONTRIBUTORS` binding in `wrangler.jsonc` points to the existing `github-contribution-cloud-cache` D1 database. Keep its ID for updates to this deployment. To deploy under a different Cloudflare account, remove `database_id` for [automatic provisioning](https://developers.cloudflare.com/workers/wrangler/configuration/#automatic-provisioning) or replace it with the ID of a database in that account.

Only `public/` is served as static content. The Worker creates its table and index on first use.

## Shared cache

Each request processes one page of 20 stars. GitHub identifies the token owner and supplies the current starred repositories on every page. The Worker checks public visibility before reading the cache. It fetches missing contributor lists serially, then writes them as one batch. Each account’s matches and fork topics are resolved separately. Changing users reuses cached results, including lists that did not match the first user.

D1 stores one row per public repository with its numeric GitHub ID, up to 30 pairs of contributor ID and count, and an expiration time. Entries expire after 24 hours. An hourly trigger removes expired rows in batches of up to 5,000. No token, list of stars, scan history or finished cloud is saved. The demo is an explicit static snapshot.

The displayed cache count covers contributor lists. Scans still make requests for identity, stars and public fork metadata. Cold scans can take several minutes. On a GitHub rate limit the app stops and reports when to retry if known. Rerunning uses completed cache entries. If D1 is unavailable, the scan uses GitHub directly and indicates limited caching. Check [D1 quotas](https://developers.cloudflare.com/d1/platform/pricing/) before opening a high-traffic deployment.

## Verify

`npm test` runs Node tests and the Worker in a local Miniflare runtime with real D1 SQL and simulated GitHub responses. It verifies cross-account reuse, expiry and cleanup, visibility checks, pagination, fork topics, error handling and safe embedding of repository text. `npm run check` also runs a Wrangler deployment dry run.
