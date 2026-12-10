import {cloudflareTest, readD1Migrations} from '@cloudflare/vitest-plugin'
import {defineConfig} from 'vitest/config'

const runtimeProcess = (globalThis as typeof globalThis & {process?: {env: Record<string, string | undefined>}}).process
if (runtimeProcess) {
    runtimeProcess.env.WRANGLER_LOG ??= 'error'
    runtimeProcess.env.D1_REST_API_TOKEN = 'test-d1-token'
    runtimeProcess.env.PREVIEW_PROCESSOR_TOKEN = 'test-processor-token'
    runtimeProcess.env.RECENT_FEED_CURSOR_SECRET = 'test-cursor-secret'
}

export default defineConfig({
    plugins: [
        cloudflareTest(async () => ({
            main: './apps/backend/src/index.ts',
            miniflare: {
                compatibilityFlags: ['enable_nodejs_inspector_module'],
                bindings: {
                    TEST_MIGRATIONS: await readD1Migrations('./apps/backend/migrations'),
                },
            },
            remoteBindings: false,
            wrangler: {
                configPath: './apps/backend/wrangler.jsonc',
            },
        })),
    ],
    logLevel: 'error',
    test: {
        coverage: {
            exclude: ['apps/backend/src/test/**'],
            provider: 'istanbul',
        },
        include: [
            'scripts/**/*.test.mjs',
            'apps/backend/src/**/*.test.mjs',
            'apps/backend/src/**/*.test.ts',
            'apps/backend/src/**/*.test.tsx',
            'apps/web/src/**/*.test.ts',
        ],
        reporters: ['dot'],
        silent: 'passed-only',
    },
})
