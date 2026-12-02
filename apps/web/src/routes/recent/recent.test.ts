/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {resetRecentFeedHeadCache} from '@myoc/server/recentFeedQuery'
import {beforeEach, describe, expect, it} from 'vitest'
import {seedAuthenticatedUser, seedCharacter, seedMedia, seedUser, useTestDatabase} from '../../../../backend/src/test/d1'
import {load} from './+page.server'

useTestDatabase()
const cursorSecret = 'test-secret-with-at-least-thirty-two-characters'
const feedEnv = {...env, RECENT_FEED_CURSOR_SECRET: cursorSecret}

function loadPage(bindings: Record<string, unknown> = {}, session?: string) {
    const cookies: Record<string, string> = {}
    if (session) cookies.myoc_session = session
    const event = {
        cookies: {get: (name: string) => cookies[name], set: () => {}},
        request: new Request('https://example.test/recent', {headers: session ? {cookie: `myoc_session=${session}`} : {}}),
        url: new URL('/recent', 'https://example.test'),
    }
    return withEnv({...feedEnv, ...bindings}, () => load(event as unknown as Parameters<typeof load>[0]))
}

beforeEach(async () => {
    resetRecentFeedHeadCache()
    await seedUser({id: 'recent-user'})
    await seedCharacter({id: 'recent-character', userId: 'recent-user'})
    await seedMedia({
        id: 'recent-media',
        userId: 'recent-user',
        characterId: 'recent-character',
        sfwImageKey: 'sfw-key',
        sfwPreviewImageKey: 'sfw-preview',
        sfwReviewStatus: 'pending',
        createdAt: '2026-08-25 12:00:00',
        updatedAt: '2026-08-25 12:00:00',
    })
})

describe('SvelteKit recent page', () => {
    it('loads the first feed page for a guest with default visibility', async () => {
        const data = await loadPage({})

        expect(data).toMatchObject({
            csrfToken: null,
            page: {items: [{id: 'recent-media'}], nextCursor: null},
            showNsfw: false,
            showUnapproved: true,
            signedIn: false,
        })
    })

    it('applies the signed-in user visibility settings', async () => {
        await seedAuthenticatedUser(
            {id: 'viewer', username: 'viewer', displayNsfwMedia: true, showUnapprovedMedia: false},
            'recent-session',
        )

        const data = await loadPage({}, 'recent-session')

        expect(data).toMatchObject({
            csrfToken: expect.any(String),
            page: {items: []},
            showNsfw: true,
            showUnapproved: false,
            signedIn: true,
        })
    })

    it('shows the unavailable page when the database is unbound', async () => {
        await expect(loadPage({DB: undefined})).rejects.toMatchObject({status: 503})
    })

    it('shows the unavailable page when the cursor secret is missing', async () => {
        await expect(loadPage({RECENT_FEED_CURSOR_SECRET: undefined})).rejects.toMatchObject({status: 503})
    })
})
