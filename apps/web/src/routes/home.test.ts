/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {beforeEach, describe, expect, it} from 'vitest'
import {seedAuthenticatedUser, seedCharacter, seedMedia, seedUser, useTestDatabase} from '../../../backend/src/test/d1'
import {load} from './+page.server'

useTestDatabase()

const mediaBaseUrl = 'https://media.test'
const approvedAt = '2026-01-02 00:00:00'
const updatedAt = '2026-01-01 00:00:00'

function fakeCache() {
    const entries = new Map<string, string>()

    return {
        entries,
        cache: {
            get: async (key: string, type: string) => {
                const value = entries.get(key)
                return value === undefined ? null : type === 'json' ? JSON.parse(value) : value
            },
            put: async (key: string, value: string) => {
                entries.set(key, value)
            },
        },
    }
}

type HomeData = Exclude<Awaited<ReturnType<typeof load>>, void>

function loadPage(cache: unknown, session?: string): Promise<HomeData> {
    const cookies: Record<string, string> = {}
    if (session) cookies.myoc_session = session

    const event = {
        cookies: {get: (name: string) => cookies[name], set: () => {}},
        request: new Request('https://example.test/', {headers: session ? {cookie: `myoc_session=${session}`} : {}}),
        url: new URL('/', 'https://example.test'),
    }

    return withEnv({...env, CACHE: cache, MEDIA_PUBLIC_BASE_URL: mediaBaseUrl}, () =>
        load(event as unknown as Parameters<typeof load>[0]),
    ) as Promise<HomeData>
}

function heightChartJson(meters: number): string {
    return JSON.stringify({
        version: 1,
        height: {meters},
        image: {key: `chart-${meters}`, contentType: 'image/webp', naturalWidth: 400, naturalHeight: 800},
        calibration: {headYPercent: 8, footYPercent: 96, footIsVirtual: false, nameTagXPercent: 50},
    })
}

async function seedDiscoverCharacter(id: string) {
    await seedUser({id: `owner-${id}`, username: `owner_${id.replaceAll('-', '_')}`})
    await seedCharacter({id, userId: `owner-${id}`, name: `Gallery ${id}`, profileImageKey: 'profile', updatedAt})

    for (let index = 1; index <= 5; index += 1) {
        await seedMedia({
            id: `${id}-media-${index}`,
            userId: `owner-${id}`,
            characterId: id,
            sfwImageKey: `${id}-sfw-${index}`,
            sfwPreviewImageKey: `${id}-preview-${index}`,
            sfwReviewStatus: 'approved',
            sfwApprovedAt: approvedAt,
            sfwHomepageAllowed: true,
            updatedAt,
        })
    }
}

beforeEach(async () => {
    await seedUser({id: 'razeth', username: 'razeth'})
    await seedCharacter({
        id: 'ivo',
        userId: 'razeth',
        name: 'Ivo',
        profileImageKey: 'ivo-profile',
        heightChartJson: heightChartJson(1.85),
    })
    await seedCharacter({
        id: 'luxor',
        userId: 'razeth',
        name: 'Luxor',
        profileImageKey: 'luxor-profile',
        heightChartJson: heightChartJson(2.1),
    })
})

describe('SvelteKit home page', () => {
    it('serves stats, discover galleries, approved gallery media, and the height chart preview to guests', async () => {
        await seedDiscoverCharacter('discover-1')

        const {cache, entries} = fakeCache()
        const data = await loadPage(cache)

        expect(data.stats).toEqual({users: 2, characters: 3, mediaItems: 5})
        expect(data.discoverCharacters).toEqual([
            expect.objectContaining({
                id: 'discover-1',
                name: 'Gallery discover-1',
                ownerUsername: 'owner_discover_1',
                imageCount: 5,
            }),
        ])
        expect(data.galleryImages).toHaveLength(5)
        for (const image of data.galleryImages) {
            expect(image.alt).toBe('Gallery discover-1 gallery art by an unknown artist')
            expect(image.href).toBe('/u/owner_discover_1/Gallery%20discover-1')
            expect(image.src).toMatch(
                new RegExp(
                    '^' +
                        mediaBaseUrl.replace('\\.', '\\\\.') +
                        '/characters/owner-discover-1/discover-1/media/discover-1-media-\\d/sfw/preview/discover-1-preview-\\d\\.webp$',
                ),
            )
        }
        expect(data.heightChartCharacters.map((character: HomeData['heightChartCharacters'][number]) => character.id)).toEqual([
            'ivo',
            'luxor',
        ])
        expect(data.siteUrl).toBe('https://example.test')
        expect(entries.has('home:stats:v1')).toBe(true)
        expect(entries.has('home:discover:v2')).toBe(true)
        expect(entries.has('home:gallery:v1')).toBe(true)
    })

    it('reuses the KV cached stats snapshot on later requests', async () => {
        const {cache, entries} = fakeCache()

        const first = await loadPage(cache)
        expect(first.stats.users).toBe(1)

        await seedUser({id: 'late-user', username: 'late_user'})

        const second = await loadPage(cache)
        expect(second.stats.users).toBe(1)
        expect(entries.has('home:stats:v1')).toBe(true)
    })

    it('ignores malformed cached stats and recomputes from the database', async () => {
        const {cache, entries} = fakeCache()
        entries.set('home:stats:v1', JSON.stringify({users: 'many'}))

        const data = await loadPage(cache)

        expect(data.stats).toEqual({users: 1, characters: 2, mediaItems: 0})
    })

    it('skips discover characters without enough approved homepage media', async () => {
        await seedUser({id: 'owner-partial', username: 'owner_partial'})
        await seedCharacter({id: 'partial', userId: 'owner-partial', name: 'Partial', profileImageKey: 'p', updatedAt})
        for (let index = 1; index <= 4; index += 1) {
            await seedMedia({
                id: `partial-media-${index}`,
                userId: 'owner-partial',
                characterId: 'partial',
                sfwImageKey: `partial-sfw-${index}`,
                sfwReviewStatus: 'approved',
                sfwApprovedAt: approvedAt,
                sfwHomepageAllowed: true,
                updatedAt,
            })
        }

        const {cache} = fakeCache()
        const data = await loadPage(cache)

        expect(data.discoverCharacters).toEqual([])
    })

    it('ignores malformed height chart rows for the preview targets', async () => {
        await seedCharacter({
            id: 'broken-ivo',
            userId: 'razeth',
            name: 'Ivo Broken',
            profileImageKey: 'broken',
            heightChartJson: '{not json',
        })

        const {cache} = fakeCache()
        const data = await loadPage(cache)

        expect(data.heightChartCharacters.map((character: HomeData['heightChartCharacters'][number]) => character.id)).toEqual([
            'ivo',
            'luxor',
        ])
    })

    it('redirects signed-in visitors to the recent feed', async () => {
        await seedAuthenticatedUser({id: 'viewer', username: 'viewer'}, 'home-session')

        const {cache} = fakeCache()

        await expect(loadPage(cache, 'home-session')).rejects.toMatchObject({
            status: 303,
            location: '/recent',
        })
    })

    it('recomputes stats when the cache is unbound or failing', async () => {
        const data = await loadPage(undefined)
        expect(data.stats).toEqual({users: 1, characters: 2, mediaItems: 0})

        const throwing = {
            get: async () => {
                throw new Error('kv down')
            },
            put: async () => {},
        }
        await expect(loadPage(throwing)).resolves.toMatchObject({stats: {users: 1, characters: 2, mediaItems: 0}})
    })

    it('recomputes malformed cached discover and gallery lists', async () => {
        const {cache, entries} = fakeCache()
        entries.set('home:discover:v2', '[null]')
        entries.set('home:gallery:v1', '[null]')

        const data = await loadPage(cache)
        expect(data.discoverCharacters).toEqual([])
        expect(data.galleryImages).toEqual([])
    })

    it('breaks height chart candidate ties deterministically', async () => {
        await seedCharacter({
            id: 'ivo-two',
            userId: 'razeth',
            name: 'Ivo Two',
            profileImageKey: 'ivo2',
            heightChartJson: heightChartJson(1.9),
        })
        await seedCharacter({
            id: 'ivo-three',
            userId: 'razeth',
            name: 'Ivo Three',
            profileImageKey: 'ivo3',
            heightChartJson: heightChartJson(1.7),
        })

        const {cache} = fakeCache()
        const data = await loadPage(cache)

        expect(data.heightChartCharacters.map((character: HomeData['heightChartCharacters'][number]) => character.id)).toEqual([
            'ivo',
            'luxor',
        ])
    })
})
