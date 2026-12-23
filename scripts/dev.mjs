import {spawn} from 'node:child_process'
import {readFile, rm, writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'

const projectRoot = resolve(import.meta.dirname, '..')
const backendConfigPath = resolve(projectRoot, 'apps/backend/wrangler.jsonc')
const backendDevConfigPath = resolve(projectRoot, 'apps/backend/wrangler.hono-dev.jsonc')
const webConfigPath = resolve(projectRoot, 'apps/web/wrangler.jsonc')
const webDevConfigPath = resolve(projectRoot, 'apps/web/wrangler.web-dev.jsonc')
const legacyTypesPath = resolve(projectRoot, 'worker-configuration.d.ts')
const wranglerRunnerPath = resolve(projectRoot, 'scripts/run-wrangler.mjs')
const npmCliPath = process.env.npm_execpath
const devArgs = process.argv.slice(2)

if (!npmCliPath) {
    throw new Error('Run this script through npm.')
}

const runNode = (args) =>
    new Promise((resolveExitCode, reject) => {
        const child = spawn(process.execPath, args, {
            cwd: projectRoot,
            stdio: 'inherit',
        })

        child.once('error', reject)
        child.once('exit', (code) => resolveExitCode(code ?? 1))
    })

const buildExitCode = await runNode([npmCliPath, 'run', 'build'])

if (buildExitCode !== 0) {
    process.exitCode = buildExitCode
} else {
    await rm(legacyTypesPath, {force: true})

    const backendConfig = JSON.parse(await readFile(backendConfigPath, 'utf8'))
    delete backendConfig.containers

    const webConfig = JSON.parse(await readFile(webConfigPath, 'utf8'))

    // Wrangler only applies --local to the first worker in a multi-worker session.
    if (devArgs.some((arg) => ['--local', '--local=true', '-l'].includes(arg))) {
        for (const bucket of backendConfig.r2_buckets) {
            bucket.remote = false
        }
        for (const bucket of webConfig.r2_buckets ?? []) {
            bucket.remote = false
        }
    }

    await writeFile(backendDevConfigPath, `${JSON.stringify(backendConfig, null, 2)}\n`)
    await writeFile(webDevConfigPath, `${JSON.stringify(webConfig, null, 2)}\n`)

    try {
        process.exitCode = await runNode([
            wranglerRunnerPath,
            'dev',
            '--config',
            'apps/web/wrangler.web-dev.jsonc',
            '--config',
            'apps/backend/wrangler.hono-dev.jsonc',
            '--persist-to',
            '.wrangler/state',
            '--env-file',
            '.dev.vars',
            ...devArgs,
        ])
    } finally {
        await rm(backendDevConfigPath, {force: true})
        await rm(webDevConfigPath, {force: true})
    }
}
