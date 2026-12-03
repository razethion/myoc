/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {type RecentMediaRow, recentMediaItemFromRow} from '@myoc/server/recentFeed'
import {getRecentMediaPage, getRecentMediaState, InvalidRecentFeedCursorError, resetRecentFeedHeadCache} from '@myoc/server/recentFeedQuery'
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

    it('stores the allow-unapproved preference', async () => {
        await seedAuthenticatedUser({id: 'pref-user-4', username: 'pref_user_4', showUnapprovedMedia: false}, 'pref-session-4')

        const response = await callPost('{"showUnapproved": true}', {
            session: 'pref-session-4',
            csrf: await createCsrfToken('pref-session-4'),
        })
        expect(response.status).toBe(200)
        await expect(response.json()).resolves.toEqual({ok: true, showUnapproved: true})

        const user = await queryOne<{show_unapproved_media: number}>('SELECT show_unapproved_media FROM users WHERE id = ?', [
            'pref-user-4',
        ])
        expect(user?.show_unapproved_media).toBe(1)
    })
})

function brokenDb(): D1Database {
    return {
        prepare: () => {
            throw new Error('database exploded')
        },
    } as unknown as D1Database
}

describe('SvelteKit recent media failure paths', () => {
    async function callWith(handler: FeedGet, path: string, bindings: Record<string, unknown>): Promise<Response> {
        const url = new URL(path, 'https://example.test')
        const response = await withEnv({...feedEnv, ...bindings}, () => handler({cookies: cookieJar({}), request: new Request(url), url}))
        expect(response).toBeInstanceOf(Response)
        return response as Response
    }

    it('rethrows unexpected page failures', async () => {
        await expect(
            callWith(getPage as unknown as FeedGet, '/api/recent-media?nsfw=false&unapproved=true', {DB: brokenDb()}),
        ).rejects.toThrow('database exploded')
    })

    it('serves state defaults for a signed-in account without query settings', async () => {
        await seedAuthenticatedUser({id: 'state-user', username: 'state_user', displayNsfwMedia: true}, 'state-session')

        const response = await callGet(getState, '', {myoc_session: 'state-session'})
        expect(response.status).toBe(200)
        await expect(response.json()).resolves.toMatchObject({head: null, newCount: 0})
    })

    it('rejects state cursors that fail signature decoding', async () => {
        const response = await callGet(getState, '?cursor=r1.abc.***')
        expect(response.status).toBe(400)
    })

    it('rethrows unexpected state failures', async () => {
        await expect(
            callWith(getState as unknown as FeedGet, '/api/recent-media/state?nsfw=false&unapproved=true', {DB: brokenDb()}),
        ).rejects.toThrow('database exploded')
    })

    it('returns 503 when the state database is unbound', async () => {
        const response = await callWith(getState as unknown as FeedGet, '/api/recent-media/state?nsfw=false&unapproved=true', {
            DB: undefined,
        })
        expect(response.status).toBe(503)
    })
})

describe('SvelteKit recent media preference failure paths', () => {
    async function callPost(body: string, session: string, csrf: string): Promise<Response> {
        const url = new URL('/api/users/me/recent-media-preference', 'https://example.test')
        const request = new Request(url, {
            method: 'POST',
            headers: {'content-type': 'application/json', cookie: `myoc_session=${session}`, 'x-csrf-token': csrf},
            body,
        })
        return (await withEnv(feedEnv, () =>
            postPreference({
                cookies: {get: (name: string) => (name === 'myoc_session' ? session : undefined), set: () => {}},
                request,
                url,
            } as unknown as Parameters<typeof postPreference>[0]),
        )) as Response
    }

    it('rejects oversized request bodies with 413', async () => {
        await seedAuthenticatedUser({id: 'big-user', username: 'big_user'}, 'big-session')

        const response = await callPost('x'.repeat(1024 * 1024 + 1), 'big-session', await createCsrfToken('big-session'))
        expect(response.status).toBe(413)
    })

    it('treats malformed JSON as a missing body', async () => {
        await seedAuthenticatedUser({id: 'junk-user', username: 'junk_user'}, 'junk-session')

        const response = await callPost('not json', 'junk-session', await createCsrfToken('junk-session'))
        expect(response.status).toBe(400)
    })
})

describe('shared recent feed guards', () => {
    function toB64Url(bytes: Uint8Array): string {
        let binary = ''
        for (const byte of bytes) {
            binary += String.fromCharCode(byte)
        }
        return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
    }

    it('rejects oversized cursors', async () => {
        await expect(getRecentMediaPage({...feedEnv} as never, {cursor: 'x'.repeat(600)})).rejects.toBeInstanceOf(
            InvalidRecentFeedCursorError,
        )
    })

    it('rejects signed cursors whose payload is not a valid object', async () => {
        const payload = toB64Url(new TextEncoder().encode('not-json'))
        const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(cursorSecret), {name: 'HMAC', hash: 'SHA-256'}, false, [
            'sign',
        ])
        const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload))

        await expect(
            getRecentMediaPage({...feedEnv} as never, {cursor: `r1.${payload}.${toB64Url(new Uint8Array(signature))}`}),
        ).rejects.toBeInstanceOf(InvalidRecentFeedCursorError)
    })

    it('coerces malformed new counts to zero', async () => {
        await seedUpload({id: 'count-a', createdAt: '2026-08-25 12:00:00', approved: true})
        await seedUpload({id: 'count-b', createdAt: '2026-08-25 11:00:00', approved: true})

        const page = await getRecentMediaPage({...feedEnv} as never, {limit: 1, showNsfw: false, showUnapproved: true})
        expect(page.nextCursor).toBeTruthy()

        const fakeDb = {
            prepare: () => ({
                bind: () => ({
                    first: async () => ({count: 'not-a-number'}),
                }),
            }),
        } as unknown as D1Database

        const state = await getRecentMediaState(
            {DB: fakeDb, MEDIA_PUBLIC_BASE_URL: feedEnv.MEDIA_PUBLIC_BASE_URL, RECENT_FEED_CURSOR_SECRET: cursorSecret},
            {cursor: page.nextCursor, showNsfw: false, showUnapproved: true},
        )
        expect(state.newCount).toBe(0)
    })

    it('treats a missing count row as zero new items', async () => {
        await seedUpload({id: 'count-c', createdAt: '2026-08-25 12:00:00', approved: true})
        await seedUpload({id: 'count-d', createdAt: '2026-08-25 11:00:00', approved: true})

        const page = await getRecentMediaPage({...feedEnv} as never, {limit: 1, showNsfw: false, showUnapproved: true})
        expect(page.nextCursor).toBeTruthy()

        const fakeDb = {
            prepare: () => ({
                bind: () => ({
                    first: async () => null,
                }),
            }),
        } as unknown as D1Database

        const state = await getRecentMediaState(
            {DB: fakeDb, MEDIA_PUBLIC_BASE_URL: feedEnv.MEDIA_PUBLIC_BASE_URL, RECENT_FEED_CURSOR_SECRET: cursorSecret},
            {cursor: page.nextCursor, showNsfw: false, showUnapproved: true},
        )
        expect(state.newCount).toBe(0)
        expect(state.head).toBeNull()
    })

    it('clamps missing dimensions and blank uploader initials', () => {
        const base: RecentMediaRow = {
            id: 'row-1',
            user_id: 'u',
            character_id: 'c',
            sfw_image_key: 'sfw',
            sfw_preview_image_key: 'sfw-preview',
            sfw_preview_content_type: 'image/webp',
            sfw_preview_animated: 0,
            sfw_content_type: 'image/png',
            sfw_width: 0,
            sfw_height: 0,
            sfw_preview_width: null,
            sfw_preview_height: null,
            sfw_review_status: 'approved',
            sfw_approved_at: '2026-08-25 12:00:00',
            nsfw_image_key: null,
            nsfw_preview_image_key: null,
            nsfw_preview_content_type: 'image/webp',
            nsfw_preview_animated: 0,
            nsfw_content_type: null,
            nsfw_width: null,
            nsfw_height: null,
            nsfw_preview_width: null,
            nsfw_preview_height: null,
            nsfw_review_status: 'pending',
            nsfw_approved_at: null,
            created_at: '2026-08-25 12:00:00',
            updated_at: '2026-08-25 12:00:00',
            character_name: 'Character',
            character_profile_image_key: 'profile',
            owner_username: ' ',
            owner_profile_photo_key: null,
        }

        const item = recentMediaItemFromRow(base, 'https://media.test', false, true)

        expect(item.width).toBe(1)
        expect(item.height).toBe(1)
        expect(item.user.initial).toBe('U')
        expect(item.user.avatarUrl).toBeNull()
    })

    it('refuses rows whose selected variant is missing keys', () => {
        const row = {
            id: 'bad-row',
            user_id: 'u',
            character_id: 'c',
            sfw_image_key: null,
            sfw_preview_image_key: null,
            sfw_preview_content_type: 'image/webp',
            sfw_preview_animated: 0,
            sfw_content_type: null,
            sfw_width: null,
            sfw_height: null,
            sfw_preview_width: null,
            sfw_preview_height: null,
            sfw_review_status: 'pending',
            sfw_approved_at: null,
            nsfw_image_key: null,
            nsfw_preview_image_key: null,
            nsfw_preview_content_type: 'image/webp',
            nsfw_preview_animated: 0,
            nsfw_content_type: null,
            nsfw_width: null,
            nsfw_height: null,
            nsfw_preview_width: null,
            nsfw_preview_height: null,
            nsfw_review_status: 'pending',
            nsfw_approved_at: null,
            created_at: '2026-08-25 12:00:00',
            updated_at: '2026-08-25 12:00:00',
            character_name: 'Character',
            character_profile_image_key: 'profile',
            owner_username: 'owner',
            owner_profile_photo_key: null,
        } satisfies RecentMediaRow

        expect(() => recentMediaItemFromRow(row, 'https://media.test', false, true)).toThrow('ineligible')
    })
})
