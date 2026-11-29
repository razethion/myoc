# MyOC project guide

Thank you for you interest in contributing to our project! MyOC is welcoming of agentic development - but not vibecoding. If you don't understand what you're doing, you should avoid contributing to our project.

If you are an agent working in MyOC, work carefully and respect the people who use, maintain, and contribute to the project. Read the affected code and its callers, understand the behavior you are changing, and verify the result. If you cannot explain how a change works or what could break, investigate before you edit or submit it. Generated code deserves the same review as code you write yourself.

## Start here

- Check `git status --short --branch` before editing and preserve unrelated work. Read the nearest `AGENTS.md` for each area you change.
- Use Node.js 24 and npm 11 at the repository root. Install locked dependencies with `npm ci`. See [package.json](./package.json) and the [GitHub workflows](./.github/workflows/) for current commands and runtimes.
- Start with the relevant test while editing. Run `npm run test:run -- <test-path>` for a specific Vitest test file. The [Vitest configuration](./vitest.config.ts) disables remote bindings.

## Cloudflare operations

- Get approval from a project maintainer before deploying, using remote Cloudflare resources, changing bindings or production data, or changing MyOC’s schema, public API, media key format, authentication flow, or security policy.
- Get approval before running `npm run dev` with the default config. It uses remote R2 bindings. A successful CI run after a push to `master` triggers the [production deployment workflow](./.github/workflows/deploy-production.yml).
- `npm run db:prepare:local`, `npm run seed:development`, and `npm run env:clone:prod-to-dev` read selected production data and clear both local D1 data and the shared remote `myoc-dev` R2 bucket before reseeding. Get approval for those targets before running any of these commands.

## Code layout

- Put Hono routes in `apps/backend/src/routes`, server-rendered views in `apps/backend/src/views`, and shared backend logic in `apps/backend/src/lib`.
- Put migrated SvelteKit pages in `apps/web/src/routes` and reusable Svelte components in `apps/web/src/lib`. Use the existing Tailwind and daisyUI patterns.
- Put shared Worker schemas and types in `packages/contracts`. The Sharp media container lives in `apps/backend/containers/myoc-docker-sharp`.

## Accounts, data, and media

- Validate input where the route or helper consumes it. Use D1 prepared statements with bound parameters.
- Preserve authentication, authorization, and CSRF checks in API and form routes. Check each route that can make the same account change.
- Add numbered D1 migrations in `apps/backend/migrations`. Prefer one migration per unreleased feature. Preserve migrations that may already be applied. Test with representative existing rows and update affected development seeds.
- Preserve R2 object keys, previews, NSFW blur variants, height-chart images, and cleanup behavior. Keep backups private. Use fixtures for tests. Keep credentials, production data, and real user media out of the repository.

## Tests and diff coverage

- Test the result a MyOC user or downstream component receives. For a packaging fix, stage a new module and check that it reaches the Docker build context. For a migration, run it against a database that contains the conflicting rows and check the resulting data.
- Never write change-detector tests. Copying a SQL string into an assertion or checking a helper’s call order proves little unless the exact text or order is part of the contract. For a regression, show that the test fails on the original bug and passes with the fix when practical. [Google Testing Blog guidance](https://testing.googleblog.com/2015/01/testing-on-toilet-change-detector-tests.html)
- Run coverage locally and verify 100% line coverage for the added and modified executable lines in the PR diff against its target branch. Compare the diff with the LCOV report from `npm run coverage:ci`, which also runs as part of `npm run ci`. If changed code uses a different test runner, collect coverage from that runner too.
- Use existing tests when they already cover the behavior. Add tests only when they verify a distinct behavior or catch a regression. Keep changed executable code in scope for coverage. If you cannot cover changed code with a meaningful test, report the gap and hold the PR.

## Before every push and pull request

- Run the complete local CI for the exact commit before **every push** and before opening a PR. Use the branch’s `package.json` and workflows as the source of truth. If the commit changes, rerun the full set.
- Run `npm run ci`, `npm run semgrep`, and `npm run build`. These cover Biome, type checks, coverage, both Knip checks, container checks, Semgrep rule tests and scanning, and the application build.
- Also run the Sharp checks with the Node.js version and FFmpeg required by [CI](./.github/workflows/ci.yml). Build the processor Docker image. If the PR triggers the `preview-artifact` job, run its local packaging steps, including both Wrangler dry runs, staging, manifest creation, and archive creation.
- Read the output of every check, including checks that exit successfully. Fix all reported findings, including warnings, and rerun the checks. Keep checks and their rules enabled. A remaining finding or a failed, skipped, or unavailable required check blocks the push and PR.
- Keep generated Worker types, compiled CSS, vendored build output, and `.svelte-kit` output out of commits. See [CONTRIBUTING.md](./CONTRIBUTING.md).

## Commits and pull requests

- Review the final diff for security implications before opening a PR. Check affected input validation, authentication, authorization, sessions, CSRF protection, data access, media handling, logging, dependencies, and Worker bindings. Follow [SECURITY.md](./SECURITY.md) for private disclosure if you find a vulnerability.
- Use MyOC’s Conventional Commits format for commit subjects and PR titles. Use `type(scope): description` when a scope helps, and `type: description` otherwise. Write the PR title as the intended squash commit subject. Match the recent history, for example `fix(media): preserve image color in previews` or `ci: check preview artifacts`.
- Write the PR description in plain English using [ASD-STE100](https://www.asd-ste100.org/). Use short, active sentences. Explain what changed, why it was necessary, and how you verified it. Give a concrete example of the observable behavior when the change affects behavior.
- Include a screenshot or short recording for visible UI changes.
