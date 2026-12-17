# MyOC

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare_Workers-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![TypeScript](https://img.shields.io/badge/typescript-6.0-3178c6?logo=typescript&logoColor=white&style=for-the-badge)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/node.js-24-5fa04e?logo=nodedotjs&logoColor=white&style=for-the-badge)](package.json)
[![License](https://img.shields.io/github/license/razethion/myoc?style=for-the-badge)](LICENSE)
[![Codecov](https://img.shields.io/codecov/c/github/razethion/myoc/master?logo=codecov&logoColor=white&style=for-the-badge)](https://codecov.io/gh/razethion/myoc)

MyOC is a high-resolution original-character gallery built on Cloudflare Workers. It gives character owners a focused
place to create profiles, organize characters into folders, upload character media, preserve full-resolution art, and
share clean profile or character links.

The app is intentionally gallery-first. It is not trying to be a social network, marketplace, custom website builder, or
general lore platform. See the product direction in the in-app `/product-vision` page and the source in
[apps/backend/src/views/pages/ProductVisionPage.tsx](apps/backend/src/views/pages/ProductVisionPage.tsx).

## Highlights

- **High-quality galleries**: uploads keep their original image bytes and format while also generating fast previews.
- **Character management**: users can create characters, folders, profile images, descriptions, gallery tabs, and custom
  gallery layouts.
- **Size charts**: characters can have calibrated height-chart images that are searchable and shareable.
- **Toyhou.se migration**: authenticated users can import character and gallery data from Toyhou.se.
- **Content controls**: SFW/NSFW media variants, blur assets, user display preferences, and image approval workflows are
  part of the product model.
- **Passkey support**: accounts can use WebAuthn passkeys, recovery phrases, and session controls.
- **Cloudflare-native operations**: D1 stores relational data, R2 stores media, KV caches derived views, and scheduled
  Worker jobs handle backup, cleanup, and leaderboard refresh work.

## Stack

- TypeScript, Hono, and `hono/jsx` for the Worker and server-rendered UI.
- Tailwind CSS 4 and daisyUI 5 for styling.
- Cloudflare Workers, D1, R2, KV, Images, and Cron Triggers for runtime infrastructure.
- Vitest with `@cloudflare/vitest-pool-workers` for Worker-aware tests.
- Biome, TypeScript, Knip, and Semgrep for quality checks.

## Getting Started

### Requirements

- Node.js `>=24 <25`
- npm 11
- Wrangler access to the Cloudflare account when running the full Worker locally or deploying

### Install

```sh
git clone https://github.com/razethion/myoc.git
cd myoc
npm ci
cp .dev.vars.example .dev.vars
```

Authenticate Wrangler if you are running the full Worker locally or deploying:

```sh
npx wrangler login
```

Prepare local D1 and R2 data from the selected production galleries:

```sh
npm run db:prepare:local
```

Start the development server:

```sh
npm run dev
```

Wrangler prints the local URL, usually `http://localhost:5173`. Use `npm run dev -- --local` to use local R2 bindings.

`npm run db:prepare:local` reads four production galleries. It clears local D1 and the remote `myoc-dev` R2 bucket before
copying the selected content. It uses your existing `wrangler login` session and the R2 credentials in `.dev.vars`.
The remote media copy uses native R2 `CopyObject`. The command then copies those objects into Wrangler's local R2 state
for `--local` mode. GitHub deployments use per-PR R2 buckets.
Configure `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` as secrets in the GitHub `development` environment.

The production profiles are view-only. The only development login is:

| Username | Email               | Password      |
|----------|---------------------|---------------|
| `demo`   | `demo@example.test` | `password123` |

### Try It

Open the local site and sign in with a seeded account:

```text
http://127.0.0.1:5173/login
```

Useful local routes:

- `/` - homepage, search, discovery, and public gallery previews
- `/characters` - signed-in character and folder management
- `/settings` - profile, social links, passkeys, recovery, and sessions
- `/migrate` - Toyhou.se migration flow
- `/search` - user and character search
- `/leaderboard` - leaderboard view
- `/size-chart` - character size-chart comparison
- `/whats-new` - release notes from [apps/backend/src/lib/releases.ts](apps/backend/src/lib/releases.ts)

Example read-only API request:

```sh
curl "http://127.0.0.1:5173/api/search?type=characters&q=raz"
```

## Development

Admins can start thumbnail regeneration from `/admin/admin-options`. This job replaces user profile, folder, and
character profile thumbnails with AVIF images. It runs separately from character media preview regeneration.
It uses the saved cropped image before compression. If that source is missing, it first saves the current thumbnail
under a retained-original key and uses those bytes for this run and later runs. A new image upload supplies a new cropped source.
The current thumbnail stays available until its replacement is ready. A concurrent user upload takes precedence.

Administrative regeneration jobs use `IMAGE_PROCESSING_QUEUE`. Upload work uses the dedicated
`IMAGE_UPLOAD_QUEUE`, so the web Worker can dispatch uploads without access to the administrative queue.
The backend consumes `IMAGE_UPLOAD_QUEUE` and forwards verified upload failure reports to `IMAGE_PROCESSING_DLQ`.
Queue messages identify the job type; they do not select a container. Uploads and both regeneration jobs share the
container pool.

In Admin Options, **Repair missing or non-AVIF previews and blurs** limits media preview regeneration to variants
with a missing preview key or a stored preview format other than AVIF. NSFW variants also qualify when their blur key
is missing or their stored blur format is not AVIF. The full regeneration action remains available.
Both actions reuse any active media preview regeneration job with its original mode.

To rebuild `/recent`, open Admin Options and select **Run Recent Page Regeneration**.
The job starts a background workflow and reports its status in Job History. Starting it again reuses an active run.
The rebuild repairs missing or corrupt feed objects. While it runs, `/recent` shows a limited first page from the database
with the same approval and NSFW rules. Pagination resumes when the generated feed is ready.

Each environment uses one public `MEDIA_BUCKET`. Media keeps its existing keys. Feed objects use `recent-feed/`.
Upload sources use `image-staging/` or `image-sources/`. Retained thumbnail originals use `thumbnail-originals/`.
Media does not use customer-key encryption.

Database backups go only to the private `myoc-db-bak` bucket through `DB_BACKUP_BUCKET`.
They keep their `d1/` prefix and do not use customer-key encryption.
No backup job writes to the media bucket or copies other data to a backup destination.
PR previews have no backup bucket binding or backup schedule. A backup request without that binding fails before export.

If an earlier deployment used separate buckets or queues, finish its image jobs before switching configurations.
Keep database backups in `myoc-db-bak`. Do not copy backups into the media bucket.
Preserve media object keys. Rebuild the recent feed under `recent-feed/` with the existing backfill command.
Verify the copies and the new jobs before retiring old remote resources. This refactor does not delete remote resources.

Common commands:

```sh
npm run build
npm run typecheck
npm run lint
npm run test
npm run coverage
npm run deadcode
npm run semgrep
npm run ci
```

## Repository Guide

| Path                                                   | Purpose                                                  |
|--------------------------------------------------------|----------------------------------------------------------|
| [`apps/backend`](./apps/backend)                       | Hono Worker, D1 migrations, assets, and container code. |
| [`apps/web`](./apps/web)                               | SvelteKit entry Worker and migrated pages.              |
| [`packages/contracts`](./packages/contracts)           | Schemas and types shared by both Workers.               |
| [`packages/ui`](./packages/ui)                         | Styles shared by Hono and SvelteKit.                    |
| [`scripts`](./scripts)                                 | Local utility scripts.                                  |
| [`.github`](./.github)                                 | Issue templates and CI and deployment workflows.       |

## Project Documents

- [Contributing](./CONTRIBUTING.md)
- [Code of Conduct](./CODE_OF_CONDUCT.md)
- [Support](./SUPPORT.md)
- [Security](./SECURITY.md)
- [Contributor License Agreement](./CLA.md)
- [License](./LICENSE)

## License

MyOC is licensed under [GPL-3.0-only](LICENSE).
