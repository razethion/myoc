/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {describe, expect, it} from 'vitest'
import {seedCharacter, seedUser, useTestDatabase} from '../../../../backend/src/test/d1'
import {GET} from '../api/search/+server'
import {load} from './+page.server'

const db = useTestDatabase()

const mediaBaseUrl = 'https://preview-media.r2.dev'
const searchEnv = {...env, HONO: undefined, MEDIA_PUBLIC_BASE_URL: mediaBaseUrl}

function loadPage(query: string) {
    const url = new URL('/search', 'https://example.test')
    url.searchParams.set('q', query)
    return load({url} as Parameters<typeof load>[0])
}

async function loadApi(params: URLSearchParams, bindings: {DB?: D1Database} = {}): Promise<Response> {
    const url = new URL('/api/search', 'https://example.test')
    url.search = params.toString()
    const response = await withEnv({...searchEnv, ...bindings}, () => GET({url} as Parameters<typeof GET>[0]))
    expect(response).toBeInstanceOf(Response)
    return response as Response
}

describe('SvelteKit search', () => {
    it('loads the first results and pages users and characters from D1 with Hono unbound', async () => {
        for (let index = 1; index <= 10; index += 1) {
            const suffix = String(index).padStart(2, '0')
            await seedUser({id: `user-${suffix}`, username: `raven_${suffix}`, profilePhotoKey: 'avif-avatar'})
            await seedCharacter({id: `character-${suffix}`, userId: `user-${suffix}`, name: `Raven ${suffix}`, profileImageKey: 'avif-art'})
        }

        const initial = await withEnv(searchEnv, () => loadPage('  ｒａｖｅｎ  '))
        expect(initial).toMatchObject({
            results: {
                query: 'raven',
                wasTruncated: false,
                users: {total: 10, nextOffset: 4, hasMore: true, items: ['01', '02', '03', '04'].map((id) => ({id: `user-${id}`}))},
                characters: {
                    total: 10,
                    nextOffset: 8,
                    hasMore: true,
                    items: expect.arrayContaining([expect.objectContaining({id: 'character-08'})]),
                },
            },
        })

        const users = await loadApi(new URLSearchParams({type: 'users', q: 'raven', offset: '4'}))
        expect(users.status).toBe(200)
        expect(users.headers.get('Content-Type')).toBe('application/json; charset=UTF-8')
        expect(users.headers.get('Content-Security-Policy')).toContain("default-src 'none'")
        await expect(users.json()).resolves.toMatchObject({
            type: 'users',
            query: 'raven',
            wasTruncated: false,
            total: 10,
            nextOffset: 8,
            hasMore: true,
            items: ['05', '06', '07', '08'].map((id) => ({
                id: `user-${id}`,
                profilePhotoUrl: `${mediaBaseUrl}/users/user-${id}/profile/avif-avatar.avif`,
                profileUrl: `/u/raven_${id}`,
                characterCount: 1,
            })),
        })

        const characters = await loadApi(new URLSearchParams({type: 'characters', q: 'raven', offset: '8'}))
        expect(characters.status).toBe(200)
        await expect(characters.json()).resolves.toMatchObject({
            type: 'characters',
            query: 'raven',
            wasTruncated: false,
            total: 10,
            nextOffset: null,
            hasMore: false,
            items: ['09', '10'].map((id) => ({
                id: `character-${id}`,
                profileImageUrl: `${mediaBaseUrl}/characters/user-${id}/character-${id}/profile/avif-art.avif`,
                characterUrl: `/u/raven_${id}/Raven%20${id}`,
            })),
        })
    })

    it('shows empty first results for a blank query', async () => {
        const empty = {items: [], total: 0, nextOffset: 0, hasMore: false}

        await expect(withEnv(searchEnv, () => loadPage('   '))).resolves.toEqual({
            results: {query: '', wasTruncated: false, users: empty, characters: empty},
        })
    })

    it('offers the page at the offset limit and stops after it', async () => {
        await seedUser({id: 'cap-owner', username: 'cap_owner'})
        await db
            .prepare(
                `WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < 1010)
                 INSERT INTO characters (id, size_chart_id, user_id, name, profile_image_key)
                 SELECT 'cap-' || n, randomblob(6), 'cap-owner', printf('CapFixture %04d', n), 'fixture' FROM numbers`,
            )
            .run()

        const penultimate = await loadApi(new URLSearchParams({type: 'characters', q: 'CapFixture', offset: '992'}))
        expect(penultimate.status).toBe(200)
        await expect(penultimate.json()).resolves.toMatchObject({total: 1010, hasMore: true, nextOffset: 1000})

        const last = await loadApi(new URLSearchParams({type: 'characters', q: 'CapFixture', offset: '1000'}))
        expect(last.status).toBe(200)
        await expect(last.json()).resolves.toMatchObject({
            total: 1010,
            hasMore: false,
            nextOffset: null,
            items: Array.from({length: 8}, (_, index) => ({id: `cap-${1001 + index}`})),
        })
    })

    it.each([
        ['-1', 0],
        ['10abc', 0],
        ['9'.repeat(400), 0],
        ['999999', 1000],
    ])('preserves the normalized offset for a blank query with offset %s', async (offset, nextOffset) => {
        const response = await loadApi(new URLSearchParams({type: 'users', offset}))

        expect(response.status).toBe(200)
        await expect(response.json()).resolves.toEqual({
            type: 'users',
            query: '',
            wasTruncated: false,
            items: [],
            total: 0,
            nextOffset,
            hasMore: false,
        })
    })

    it.each(['', 'type=folders'])('returns 400 for an invalid search type in %j', async (query) => {
        const response = await loadApi(new URLSearchParams(query))

        expect(response.status).toBe(400)
        await expect(response.json()).resolves.toEqual({error: 'Search type must be users or characters'})
    })

    it('returns 503 when the search database is unbound', async () => {
        await expect(withEnv({...searchEnv, DB: undefined}, () => loadPage('raven'))).rejects.toMatchObject({status: 503})

        const response = await loadApi(new URLSearchParams({type: 'users', q: 'raven'}), {DB: undefined})
        expect(response.status).toBe(503)
        await expect(response.json()).resolves.toEqual({error: 'The search service is unavailable.'})
    })
})
