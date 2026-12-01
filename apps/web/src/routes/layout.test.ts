/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {APP_VERSION} from '@myoc/server/releases'
import {createCsrfToken, toSqlTimestamp} from '@myoc/server/session'
import {describe, expect, it, vi} from 'vitest'
import {queryOne, seedSession, seedUser, sha256Hex, useTestDatabase} from '../../../backend/src/test/d1'
import {handle} from '../hooks.server'
import {load} from './+layout.server'
import {load as loadSearchPage} from './search/+page.server'

useTestDatabase()

function navbarFor(token?: string) {
    const setCookie = vi.fn()
    const setHeaders = vi.fn()
    const event = {
        cookies: {get: (name: string) => (name === 'myoc_session' ? token : undefined), set: setCookie},
        request: new Request('https://example.test/site-policies'),
        setHeaders,
    }
    const data = load(event as unknown as Parameters<typeof load>[0])
    return {data, setCookie, setHeaders}
}

describe('shared SvelteKit navbar', () => {
    it('renders guest navigation without a session or Hono binding', async () => {
        const {data, setCookie, setHeaders} = navbarFor()

        await expect(data).resolves.toMatchObject({navbar: {viewer: null, appVersion: APP_VERSION, showVersionNotification: false}})
        expect(setCookie).not.toHaveBeenCalled()
        expect(setHeaders).toHaveBeenCalledExactlyOnceWith({'cache-control': 'private, no-store'})
    })

    it('renders guest navigation and preserves the cookie in an older preview without D1', async () => {
        await withEnv({...env, DB: undefined, MEDIA_PUBLIC_BASE_URL: undefined}, async () => {
            const {data, setCookie, setHeaders} = navbarFor('preview-session')

            await expect(data).resolves.toMatchObject({navbar: {viewer: null, showVersionNotification: false}})
            expect(setCookie).not.toHaveBeenCalled()
            expect(setHeaders).toHaveBeenCalledExactlyOnceWith({'cache-control': 'private, no-store'})
        })
    })

    it('shows a member’s fallback avatar and keeps a fresh session cookie', async () => {
        const token = 'member-session'
        await seedUser({id: 'member', username: 'member', lastSeenVersion: APP_VERSION})
        await seedSession({userId: 'member', token})

        const {data, setCookie} = navbarFor(token)

        await expect(data).resolves.toMatchObject({
            navbar: {
                viewer: {
                    username: 'member',
                    avatarUrl: expect.stringMatching(/^data:image\/svg\+xml/),
                    canModerateImages: false,
                },
                showVersionNotification: false,
            },
        })
        expect(setCookie).not.toHaveBeenCalled()
    })

    it('shows the moderator navigation and renews the browser cookie and D1 session', async () => {
        const token = 'moderator-session'
        const expiry = toSqlTimestamp(new Date(Date.now() + 28 * 86400_000))
        await seedUser({id: 'moderator', username: 'art_moderator', role: 'moderator', profilePhotoKey: 'avif-photo'})
        await seedSession({userId: 'moderator', token, expiresAt: expiry})

        const {data, setCookie} = navbarFor(token)
        await expect(data).resolves.toMatchObject({
            navbar: {
                viewer: {
                    username: 'art_moderator',
                    profileUrl: '/u/art_moderator',
                    avatarUrl: 'https://m.myoc.art/users/moderator/profile/avif-photo.avif',
                    csrfToken: await createCsrfToken(token),
                    canModerateImages: true,
                },
                showVersionNotification: true,
            },
        })
        expect(setCookie).toHaveBeenCalledExactlyOnceWith('myoc_session', token, {
            httpOnly: true,
            maxAge: 30 * 86400,
            path: '/',
            sameSite: 'lax',
            secure: true,
        })
        const session = await queryOne<{expires_at: string}>('SELECT expires_at FROM sessions WHERE session_hash = ?', [
            await sha256Hex(token),
        ])
        expect(session && session.expires_at > expiry).toBe(true)
    })
})

describe('SvelteKit and legacy route dispatch', () => {
    function dispatch(request: Request, routeId: string | null, resolve: Parameters<typeof handle>[0]['resolve'] = vi.fn()) {
        const event = {request, url: new URL(request.url), route: {id: routeId}} as Parameters<typeof handle>[0]['event']

        return handle({event, resolve})
    }

    async function dispatchWithEnv(bindings: Record<string, unknown>, ...args: Parameters<typeof dispatch>): Promise<Response> {
        const response = await withEnv({...env, ...bindings}, () => dispatch(...args))
        expect(response).toBeInstanceOf(Response)
        return response as Response
    }

    it('gets only search results from the legacy API', async () => {
        const collection = {items: [], total: 0, nextOffset: null, hasMore: false}
        const results = {query: 'dragon', wasTruncated: false, users: collection, characters: collection}
        const fetch = vi.fn(async () =>
            Response.json({
                shell: {viewer: null, appVersion: APP_VERSION, showVersionNotification: false, importantRelease: false},
                results,
            }),
        )
        const event = {url: new URL('https://example.test/search?q=dragon')}

        const data = await withEnv({...env, HONO: {fetch}}, () => loadSearchPage(event as Parameters<typeof loadSearchPage>[0]))

        expect(data).toEqual({results})
        expect(fetch).toHaveBeenCalledExactlyOnceWith('https://example.test/api/search/page?q=dragon', {
            headers: {accept: 'application/json'},
        })
    })

    it('returns the legacy search error status to SvelteKit', async () => {
        const fetch = vi.fn(async () => new Response('Try again later', {status: 429}))
        const event = {url: new URL('https://example.test/search?q=dragon')}

        await expect(
            withEnv({...env, HONO: {fetch}}, () => loadSearchPage(event as Parameters<typeof loadSearchPage>[0])),
        ).rejects.toMatchObject({
            status: 429,
            body: {message: 'Could not load the search page.'},
        })
    })

    it('returns 503 when search has no legacy service binding', async () => {
        const event = {url: new URL('https://example.test/search')}

        await expect(
            withEnv({...env, HONO: undefined}, () => loadSearchPage(event as Parameters<typeof loadSearchPage>[0])),
        ).rejects.toMatchObject({status: 503})
    })

    it('returns 502 when the legacy service sends invalid search data', async () => {
        const fetch = vi.fn(async () => Response.json({results: []}))
        const event = {url: new URL('https://example.test/search')}

        await expect(
            withEnv({...env, HONO: {fetch}}, () => loadSearchPage(event as Parameters<typeof loadSearchPage>[0])),
        ).rejects.toMatchObject({status: 502})
    })

    it('serves a matched page with its configured preview avatar origin and nonce', async () => {
        const request = new Request('https://example.test/site-policies')
        const resolve = vi.fn(
            async () =>
                new Response('Site Policies', {
                    headers: {'Content-Security-Policy': "script-src 'nonce-demo'; img-src 'self' data:"},
                }),
        )

        const response = await dispatchWithEnv({MEDIA_PUBLIC_BASE_URL: 'https://media-preview.r2.dev'}, request, '/site-policies', resolve)

        expect(await response.text()).toBe('Site Policies')
        expect(response.headers.get('Content-Security-Policy')).toBe(
            "script-src 'nonce-demo'; img-src 'self' data: https://media-preview.r2.dev",
        )
        expect(response.headers.get('X-Frame-Options')).toBe('DENY')
    })

    it.each([
        ['https://m.myoc.art', "img-src 'self' https://m.myoc.art"],
        ['https://m.myoc.art', "default-src 'self'"],
        ['http://media.example.test', "img-src 'self'"],
    ])('preserves an existing policy when media %s does not require a new directive', async (mediaUrl, policy) => {
        const request = new Request('http://example.test/color')
        const resolve = vi.fn(async () => new Response('Color', {headers: {'Content-Security-Policy': policy}}))

        const response = await dispatchWithEnv({MEDIA_PUBLIC_BASE_URL: mediaUrl}, request, '/color', resolve)

        expect(response.headers.get('Content-Security-Policy')).toBe(policy)
        expect(response.headers.get('Strict-Transport-Security')).toBeNull()
    })

    it('keeps the framework headers on a matched data request without a CSP', async () => {
        const request = new Request('https://example.test/color/__data.json')
        const resolve = vi.fn(async () => Response.json({type: 'data'}))

        const response = await dispatch(request, '/color', resolve)

        expect(await response.json()).toEqual({type: 'data'})
        expect(response.headers.get('Content-Security-Policy')).toBeNull()
        expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    })

    it('forwards an unmatched form submission with its cookies and body', async () => {
        const request = new Request('https://example.test/logout', {
            method: 'POST',
            body: 'csrfToken=fixture',
            headers: {cookie: 'myoc_session=fixture'},
        })
        const fetch = vi.fn(async (url: string, init: RequestInit) => {
            const forwarded = new Request(url, init)
            expect(forwarded.method).toBe('POST')
            expect(forwarded.headers.get('cookie')).toBe('myoc_session=fixture')
            expect(await forwarded.text()).toBe('csrfToken=fixture')
            return new Response(null, {status: 302, headers: {location: '/'}})
        })

        const response = await dispatchWithEnv({HONO: {fetch}}, request, null)

        expect(fetch).toHaveBeenCalledOnce()
        expect(response.status).toBe(302)
        expect(response.headers.get('location')).toBe('/')
    })

    it('returns 503 for an unmatched route without the legacy service binding', async () => {
        const request = new Request('https://example.test/login')

        const response = await dispatchWithEnv({HONO: undefined}, request, null)

        expect(response.status).toBe(503)
    })
})
