/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {resetRecentFeedHeadCache} from '@myoc/server/recentFeedQuery'
import {createCsrfToken} from '@myoc/server/session'
import {beforeEach, describe, expect, it} from 'vitest'
import {queryOne, seedAuthenticatedUser, seedCharacter, seedMedia, seedUser, useTestDatabase} from '../../../../../backend/src/test/d1'
import {POST as postPreference} from '../users/me/recent-media-preference/+server'
import {GET as getPage} from './+server'
import {GET as getState} from './state/+server'

const _db = useTestDatabase()
const cursorSecret = 'test-secret-with-at-least-thirty-two-characters'
const feedEnv = {...env, RECENT_FEED_CURSOR_SECRET: cursorSecret}

function cookieJar(cookies: Record<string, string>) {
    return {
        get: (name: string) => cookies[name],
        set: () => {},
    }
}

type FeedGet = (event: {cookies: unknown; request: Request; url: URL}) => Response | Promise<Response>

async function callGet(handler: typeof getPage | typeof getState, query: string, cookies: Record<string, string> = {}): Promise<Response> {
    const run = handler as unknown as FeedGet
    const url = new URL(`/api/recent-media${query}`, 'https://example.test')
    const headers: Record<string, string> = {}
    if (cookies.myoc_session) {
        headers.cookie = `myoc_session=${cookies.myoc_session}`
    }
    const request = new Request(url, {headers})
    const response = await withEnv(feedEnv, () => run({cookies: cookieJar(cookies), request, url}))
    expect(response).toBeInstanceOf(Response)
    return response as Response
}

async function seedUpload(options: {id: string; createdAt: string; approved?: boolean; nsfwOnly?: boolean}): Promise<void> {
    const {id, createdAt, approved = false, nsfwOnly = false} = options

    await seedMedia({
        id,
        userId: 'user-1',
        characterId: 'character-1',
        sfwImageKey: nsfwOnly ? null : `${id}-sfw`,
        sfwPreviewImageKey: nsfwOnly ? null : `${id}-sfw-preview`,
        sfwReviewStatus: approved ? 'approved' : 'pending',
        sfwApprovedAt: approved ? createdAt : null,
        nsfwImageKey: nsfwOnly ? `${id}-nsfw` : null,
        nsfwPreviewImageKey: nsfwOnly ? `${id}-nsfw-preview` : null,
        nsfwReviewStatus: approved ? 'approved' : 'pending',
        nsfwApprovedAt: approved ? createdAt : null,
        createdAt,
        updatedAt: createdAt,
    })
}

beforeEach(async () => {
    resetRecentFeedHeadCache()
    await seedUser({id: 'user-1'})
    await seedCharacter({id: 'character-1', userId: 'user-1'})
})

describe('SvelteKit recent media API', () => {
    it('serves the requested feed variant with JSON policy headers', async () => {
        await seedUpload({id: 'approved-media', createdAt: '2026-08-25 12:00:00', approved: true})
        await seedUpload({id: 'pending-media', createdAt: '2026-08-25 11:00:00'})

        const response = await callGet(getPage, '?nsfw=false&unapproved=true')
        expect(response.status).toBe(200)
        expect(response.headers.get('Content-Type')).toBe('application/json; charset=UTF-8')
        expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'none'")
        await expect(response.json()).resolves.toMatchObject({
            items: [{id: 'approved-media'}, {id: 'pending-media'}],
            nextCursor: null,
            head: expect.any(String),
        })

        const approvedOnly = await callGet(getPage, '?nsfw=false&unapproved=false')
        await expect(approvedOnly.json()).resolves.toMatchObject({items: [{id: 'approved-media'}]})
    })

    it('uses account defaults for a signed-in user when query settings are absent', async () => {
        await seedAuthenticatedUser({id: 'u2', username: 'nsfw_user', displayNsfwMedia: true, showUnapprovedMedia: false}, 's2')
        await seedUpload({id: 'nsfw-upload', createdAt: '2026-08-25 12:00:00', approved: true, nsfwOnly: true})

        const response = await callGet(getPage, '', {myoc_session: 's2'})
        expect(response.status).toBe(200)
        await expect(response.json()).resolves.toMatchObject({items: [{id: 'nsfw-upload'}]})
    })

    it('rejects invalid queries and stale cursors with 400', async () => {
        const invalid = await callGet(getPage, '?limit=0')
        expect(invalid.status).toBe(400)
        await expect(invalid.json()).resolves.toEqual({error: 'Recent media query is invalid'})

        const stale = await callGet(getPage, '?cursor=r1.bm90LXZhbGlk.aW52YWxpZA')
        expect(stale.status).toBe(400)
        await expect(stale.json()).resolves.toEqual({error: 'Recent media cursor is invalid'})
    })

    it('returns 503 when the database is unbound', async () => {
        const url = new URL('/api/recent-media', 'https://example.test')
        const response = (await withEnv({...feedEnv, DB: undefined}, () =>
            getPage({cookies: cookieJar({}), request: new Request(url), url} as unknown as Parameters<typeof getPage>[0]),
        )) as Response

        expect(response.status).toBe(503)
        await expect(response.json()).resolves.toEqual({error: 'The recent media service is unavailable.'})
    })

    it('reports feed state with no-store caching', async () => {
        await seedUpload({id: 'state-media', createdAt: '2026-08-25 12:00:00', approved: true})

        const response = await callGet(getState, '?nsfw=false&unapproved=true')
        expect(response.status).toBe(200)
        expect(response.headers.get('Cache-Control')).toBe('no-store')
        await expect(response.json()).resolves.toMatchObject({head: expect.any(String), newCount: 0})

        const invalid = await callGet(getState, '?nsfw=maybe')
        expect(invalid.status).toBe(400)
    })
})

describe('SvelteKit recent media preference API', () => {
    async function callPost(body: string, init: {session?: string; csrf?: string} = {}): Promise<Response> {
        const cookies: Record<string, string> = {}
        const headers: Record<string, string> = {'content-type': 'application/json'}
        if (init.session) {
            cookies.myoc_session = init.session
            headers.cookie = `myoc_session=${init.session}`
        }
        if (init.csrf) {
            headers['x-csrf-token'] = init.csrf
        }
        const url = new URL('/api/users/me/recent-media-preference', 'https://example.test')
        const request = new Request(url, {method: 'POST', headers, body})
        const response = await withEnv(feedEnv, () =>
            postPreference({cookies: cookieJar(cookies), request, url} as unknown as Parameters<typeof postPreference>[0]),
        )
        expect(response).toBeInstanceOf(Response)
        return response as Response
    }

    it('requires authentication', async () => {
        const response = await callPost('{"showUnapproved": false}')
        expect(response.status).toBe(401)
        await expect(response.json()).resolves.toEqual({error: 'Authentication required'})
    })

    it('rejects a session without a matching CSRF token', async () => {
        await seedAuthenticatedUser({id: 'pref-user', username: 'pref_user'}, 'pref-session')

        const response = await callPost('{"showUnapproved": false}', {session: 'pref-session', csrf: 'wrong'})
        expect(response.status).toBe(403)
        await expect(response.json()).resolves.toEqual({error: 'Invalid CSRF token'})
    })

    it('rejects an invalid body with 400', async () => {
        await seedAuthenticatedUser({id: 'pref-user-2', username: 'pref_user_2'}, 'pref-session-2')

        const response = await callPost('{"showUnapproved": "nope"}', {
            session: 'pref-session-2',
            csrf: await createCsrfToken('pref-session-2'),
        })
        expect(response.status).toBe(400)
        await expect(response.json()).resolves.toEqual({error: 'Recent media preference is invalid'})
    })

    it('stores the preference for the signed-in user', async () => {
        await seedAuthenticatedUser({id: 'pref-user-3', username: 'pref_user_3', showUnapprovedMedia: true}, 'pref-session-3')

        const response = await callPost('{"showUnapproved": false}', {
            session: 'pref-session-3',
            csrf: await createCsrfToken('pref-session-3'),
        })
        expect(response.status).toBe(200)
        await expect(response.json()).resolves.toEqual({ok: true, showUnapproved: false})

        const user = await queryOne<{show_unapproved_media: number}>('SELECT show_unapproved_media FROM users WHERE id = ?', [
            'pref-user-3',
        ])
        expect(user?.show_unapproved_media).toBe(0)
    })
})
