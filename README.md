# Contribution Cloud

Open [Contribution Cloud](https://github-contribution-cloud.reflective.ink/) or go straight to a GitHub username, for example [/namin](https://github-contribution-cloud.reflective.ink/namin). Anyone can view a saved cloud without a token. If there’s no snapshot yet, the page offers to generate one with that username filled in. The bundled example is the fallback for `/namin` until a new scan replaces it.

Use **your own token** for either scan. Leave **GitHub username** blank for your account, or enter another person’s username (`octocat` or `@octocat`). The token authorizes GitHub API calls. The selected account supplies the stars, contributor ID and fork topics. A profile with no visible public stars won’t yield a cloud.

**Generate and publish** saves a public snapshot at `/username` and opens that page. **Copy link** shares it. **Regenerate** updates the same URL. Only matching public repositories appear, but publishing your own cloud can disclose that you starred those projects even if you have a [private GitHub profile](https://docs.github.com/en/rest/activity/starring#list-repositories-starred-by-a-user). A snapshot reflects visibility at scan time. Later changes on GitHub do not automatically update it.

The app follows the selection rule in `gen.py`. It checks the selected user’s **public starred repositories** and keeps ones where GitHub lists that user among the first 30 contributors. This can miss unstarred projects and contributions to large projects. Topics from a public same-name personal fork fill in missing upstream topics. The app filters singletons after collecting all pages. The Languages view uses each repository’s primary language.

## Exploring the topic cloud

Clouds open in **Topics** by default. If none of the repositories have topics, the viewer opens in **Languages**.

Each topic appears once. Topics that often occur on the same repositories pull closer together. Hover over an overlap to see the shared count or select it to see the repositories. In the bundled example, **LLMs ∩ Dafny ∩ Verification** has seven projects.

You can also select topics one at a time in the cloud or list. Highlighted topics narrow the result further. A dimmed topic starts a new selection. Select a chosen topic again to remove it, or press Escape to clear the selection.

The layout uses the number of shared repositories and the fraction of each topic they represent. It checks that each shared region has at least one project with all the topics there. The drawing is approximate. Circle areas and distances are visual cues, and some combinations only appear through selection. **Size by** changes the bubble sizes while the connections still use shared projects. Everything runs locally on the snapshot, including in downloaded HTML.

## Exploring the repository map

**Map** starts with one point per repository. Projects that share tags pull toward one another. A translucent outline surrounds the projects with a given tag and can split into several islands. A point inside three outlines belongs to all three topics. Look for the points to count shared projects. The area of an overlap depends on the layout.

The map starts with the 5–10 most common topics, depending on the available space. Select a point to bring its tags into view and explore them in the sidebar. Select multiple labels to find shared projects. **All topics** opens the full index. Choose any combination there, then press **Map** to see it. The strip below the map holds repositories without topic data.

Switch between **Map** and **Topics** to compare the same selection. Point size starts with contributions. Switch to stars or uniform points without changing the layout. The same map works offline in downloaded HTML.

## Run locally

Use Node.js 22.19 or newer and npm.

```sh
npm ci
npm run dev
```

Open the localhost address printed by Wrangler. The example and all automated tests work without GitHub or Cloudflare credentials. A new scan requires a token and a network connection to GitHub. Use the back arrow to start over. **Download HTML** saves the interactive snapshot, including public repository descriptions and contribution counts. It works offline. The **Make your own cloud** link in the viewer and downloaded file opens the official site.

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

Only `public/` is served as static content. The Worker uses the `ASSETS` binding for profile URLs and creates the required D1 tables and indexes on first use. The official custom domain is managed on Cloudflare.

## Shared cache

Each request processes one page of 20 stars. For each page the Worker looks up the selected username (`GET /users/{username}`) or the token owner (`GET /user`) and fetches that account’s current stars. The Worker checks public visibility before reading the cache. It fetches missing contributor lists serially, then writes them as one batch. Each account’s matches and fork topics are resolved separately. Changing users reuses cached results, including lists that did not match the first user.

D1 stores one `contributors` row per public repository with its numeric GitHub ID, up to 30 pairs of contributor ID and count, and an expiration time. Entries expire after 24 hours. Neither the token nor the complete star list is stored.

The displayed cache count covers contributor lists. Scans still make requests for identity, stars and public fork metadata. Cold scans can take several minutes. A contributor cache failure falls back to GitHub. Check [D1 quotas](https://developers.cloudflare.com/d1/platform/pricing/) before opening a high-traffic deployment.

## Saved clouds and recovery

The Worker writes each scan page’s public matches, selected account ID and login, pagination and counts to `cloud_pages`. It verifies the account and page sequence for each continuation. Only the Worker supplies project data. The final page and the switch to the new version in `clouds` commit together. The public `GET /api/cloud/{username}` reads that version case-insensitively. Incomplete scans, profiles with no visible stars and scans where every repository was unavailable leave any previous cloud in place. A completed check with zero matches saves a summary.

Published snapshots last until replaced. Hourly cleanup removes expired contributor entries and pages from abandoned or superseded scans older than 24 hours. If a scan stalls or hits a GitHub rate limit, keep the tab open and re-enter your token when prompted to resume from the last confirmed page. A failed final write leaves the result available for download and another save attempt. Closing the tab loses the resume point. Completed clouds survive a reload.

## Verify

`npm test` runs Node tests and the Worker in a local Miniflare runtime with real D1 SQL and simulated GitHub responses. It covers repository clustering, SVG contour membership, topic placement, multi-topic intersections, profile routes, publication, interrupted scans, retries, rollback, cross-account reuse, expiry, visibility checks, pagination, fork topics and the offline export. `npm run check` also runs a Wrangler deployment dry run.

## License

[MIT](LICENSE) © 2026 Nada Amin
