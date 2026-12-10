/** @type {import('knip').KnipConfig} */
export default {
    compilers: {
        css: (source) =>
            Array.from(
                source.matchAll(/^[ \t]*@(?:import|plugin)\s+(['"])([^'"]+)\1/gm),
                ([, , specifier]) => `import ${JSON.stringify(specifier)}`,
            ).join('\n'),
    },
    workspaces: {
        '.': {
            entry: ['scripts/*.mjs!'],
            project: ['scripts/*.{mjs,css}!'],
        },
        'apps/backend': {
            entry: ['scripts/*.mjs!'],
            project: ['src/**/*.{ts,tsx,css}!', 'scripts/*.mjs!'],
        },
        'apps/web': {
            entry: ['src/routes/**/+*.{ts,svelte}!'],
            project: ['src/**/*.{ts,svelte,css}!'],
            // svelte-check resolves this compiler by name when it runs with --tsgo.
            ignoreDependencies: ['@typescript/native'],
        },
        'packages/contracts': {
            project: ['src/**/*.{ts,css}!'],
        },
        'packages/server': {
            project: ['src/**/*.{ts,css}!'],
        },
        'packages/ui': {
            project: ['src/**/*.{ts,css}!'],
        },
        'apps/backend/containers/myoc-docker-sharp': {
            project: ['*.{mjs,css}!'],
        },
    },
    ignoreBinaries: ['py'],
}
