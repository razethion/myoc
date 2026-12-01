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
            project: ['scripts/*.mjs!', 'packages/ui/src/**/*.css!'],
        },
        'apps/backend': {
            entry: ['scripts/*.mjs!'],
            project: ['src/**/*.{ts,tsx}!', 'scripts/*.mjs!'],
        },
        'apps/web': {
            entry: ['src/routes/**/+*.{ts,svelte}!'],
            project: ['src/**/*.{ts,svelte,css}!'],
        },
        'packages/contracts': {
            project: ['src/**/*.ts!'],
        },
        'packages/ui': {
            project: ['src/**/*.css!'],
        },
        'apps/backend/containers/myoc-docker-sharp': {
            project: ['*.mjs!'],
        },
    },
    ignoreBinaries: ['py'],
}
