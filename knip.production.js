import config from './knip.js'

/** @type {import('knip').KnipConfig} */
export default {
    ...config,
    workspaces: {
        ...config.workspaces,
        '.': {
            entry: [...config.workspaces['.'].entry, '!scripts/*.test.mjs!'],
            project: [...config.workspaces['.'].project, '!scripts/*.test.mjs!'],
        },
        'apps/backend': {
            ...config.workspaces['apps/backend'],
            project: [...config.workspaces['apps/backend'].project, '!src/**/*.test.{ts,tsx}!', '!src/test/**!'],
        },
        'apps/backend/containers/myoc-docker-sharp': {
            ...config.workspaces['apps/backend/containers/myoc-docker-sharp'],
            entry: ['server.mjs!'],
        },
    },
    tags: ['-@internal'],
}
