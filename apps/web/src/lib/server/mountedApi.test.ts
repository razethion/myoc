/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {NON_HTML_CONTENT_SECURITY_POLICY} from '@myoc/server/securityHeaders'
import {expect, it} from 'vitest'
import {handleApiRequest} from './mountedApi'

function eventFor(path: string, init: RequestInit = {}) {
    return {
        request: new Request(`https://myoc.art${path}`, init),
        platform: undefined,
    } as never
}

it('rejects unauthenticated character API requests served by the SvelteKit Worker', async () => {
    await withEnv({...env}, async () => {
        const response = await handleApiRequest(
            eventFor('/api/characters', {method: 'POST', body: '{}', headers: {'content-type': 'application/json'}}),
        )

        expect(response.status).toBe(401)
        expect(response.headers.get('content-security-policy')).toBe(NON_HTML_CONTENT_SECURITY_POLICY)
        expect(await response.json()).toEqual({error: 'Authentication required'})
    })
})

it('rejects unauthenticated image upload status requests served by the SvelteKit Worker', async () => {
    await withEnv({...env}, async () => {
        const response = await handleApiRequest(eventFor('/api/image-uploads/j1'))

        expect(response.status).toBe(401)
        expect(await response.json()).toEqual({error: 'Authentication required'})
    })
})

it('rejects unauthenticated batch status requests served by the SvelteKit Worker', async () => {
    await withEnv({...env}, async () => {
        const response = await handleApiRequest(eventFor('/api/image-upload-batches/b1'))

        expect(response.status).toBe(401)
        expect(await response.json()).toEqual({error: 'Authentication required'})
    })
})

it('returns not found for an unknown character sub-route', async () => {
    await withEnv({...env}, async () => {
        const response = await handleApiRequest(eventFor('/api/characters/does-not-exist'))

        expect(response.status).toBe(404)
    })
})
