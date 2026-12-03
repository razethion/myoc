/// <reference types="@cloudflare/vitest-plugin/types" />

import {
    getCachedHomePageDiscoverCharacters,
    getCachedHomePageGalleryImages,
    getCachedHomePageStats,
    getHomePageHeightChartCharacters,
} from '@myoc/server/homePage'
import {describe, expect, it} from 'vitest'

function dbStub(responses: {all?: unknown; first?: unknown}) {
    const statement = {
        all: async () => responses.all,
        first: async () => responses.first,
        bind: () => statement,
    }

    return {
        prepare: () => statement,
    } as unknown as D1Database
}

function cacheStub(entries: Record<string, unknown>) {
    return {
        get: async (key: string) => entries[key] ?? null,
        put: async () => {},
    } as unknown as KVNamespace
}

describe('home page shared data helpers', () => {
    it('treats missing D1 result sets as empty lists', async () => {
        const db = dbStub({all: {}})

        await expect(getCachedHomePageDiscoverCharacters(undefined, db)).resolves.toEqual([])
        await expect(getCachedHomePageGalleryImages(undefined, db, 'https://media.test')).resolves.toEqual([])
        await expect(getHomePageHeightChartCharacters(db)).resolves.toEqual([])
    })

    it('defaults missing discover preview fields', async () => {
        const db = dbStub({
            all: {
                results: [
                    {
                        id: 'c1',
                        user_id: 'u1',
                        name: 'Character',
                        profile_image_key: 'profile',
                        owner_username: 'owner',
                        image_count: 0,
                        preview_media_id: 'm1',
                        preview_image_key: 'img',
                        preview_thumbnail_image_key: null,
                        preview_thumbnail_content_type: 'image/webp',
                        preview_content_type: null,
                        preview_artist: null,
                    },
                ],
            },
        })

        await expect(getCachedHomePageDiscoverCharacters(undefined, db)).resolves.toEqual([
            {
                id: 'c1',
                userId: 'u1',
                name: 'Character',
                ownerUsername: 'owner',
                profileImageKey: 'profile',
                previewMediaId: 'm1',
                previewImageKey: 'img',
                previewThumbnailImageKey: null,
                previewThumbnailContentType: 'image/webp',
                previewContentType: 'image/png',
                previewArtist: '',
                imageCount: 0,
            },
        ])
    })

    it('defaults missing gallery metadata and keeps preview sources without originals', async () => {
        const db = dbStub({
            all: {
                results: [
                    {
                        id: 'm1',
                        user_id: 'u1',
                        character_id: 'c1',
                        sfw_image_key: null,
                        sfw_preview_image_key: 'preview',
                        sfw_preview_content_type: 'image/webp',
                        sfw_content_type: null,
                        sfw_width: 640,
                        sfw_height: 480,
                        sfw_preview_width: null,
                        sfw_preview_height: null,
                        sfw_artist: 'A',
                        character_name: null,
                        owner_username: null,
                    },
                ],
            },
        })

        const [image] = await getCachedHomePageGalleryImages(undefined, db, 'https://media.test')

        expect(image).toMatchObject({
            alt: 'character gallery art by A',
            fallbackSrc: null,
            height: 480,
            href: '/u/unknown/character',
            width: 640,
        })
    })

    it('falls back to zero for missing or malformed stats rows', async () => {
        await expect(getCachedHomePageStats(undefined, dbStub({first: null}))).resolves.toEqual({
            users: 0,
            characters: 0,
            mediaItems: 0,
        })
        await expect(getCachedHomePageStats(undefined, dbStub({first: {count: 'not-a-number'}}))).resolves.toEqual({
            users: 0,
            characters: 0,
            mediaItems: 0,
        })
    })

    it('ranks substring-only height chart names below exact and token matches', async () => {
        const db = dbStub({
            all: {
                results: [
                    {
                        id: 'c-sub',
                        name: 'Ivor',
                        user_id: 'u1',
                        username: 'owner',
                        height_chart_json:
                            '{"version":1,"height":{"meters":1.8},"image":{"key":"chart","contentType":"image/webp","naturalWidth":400,"naturalHeight":800},"calibration":{"headYPercent":8,"footYPercent":96,"footIsVirtual":false,"nameTagXPercent":50}}',
                    },
                    {
                        id: 'c-none',
                        name: 'Unrelated',
                        user_id: 'u1',
                        username: 'owner',
                        height_chart_json:
                            '{"version":1,"height":{"meters":1.8},"image":{"key":"chart","contentType":"image/webp","naturalWidth":400,"naturalHeight":800},"calibration":{"headYPercent":8,"footYPercent":96,"footIsVirtual":false,"nameTagXPercent":50}}',
                    },
                ],
            },
        })

        await expect(getHomePageHeightChartCharacters(db)).resolves.toEqual([
            {
                id: 'c-sub',
                name: 'Ivor',
                ownerUsername: 'owner',
                heightMeters: 1.8,
                image: {naturalHeight: 720, naturalWidth: 357, url: '/assets/home-height-ivo.webp'},
                calibration: {headYPercent: 8, footYPercent: 96, footIsVirtual: false, nameTagXPercent: 50},
            },
        ])
    })

    it('serves cached homepage lists that carry legitimate null fields', async () => {
        const discoverCharacter = {
            id: 'c1',
            userId: 'u1',
            name: 'Character',
            ownerUsername: 'owner',
            profileImageKey: 'profile',
            previewMediaId: 'm1',
            previewImageKey: 'img',
            previewThumbnailImageKey: null,
            previewContentType: null,
            previewArtist: 'A',
            imageCount: 3,
        }
        const galleryImage = {
            id: 'm1',
            alt: 'art',
            fallbackSrc: null,
            height: 10,
            href: '/u/owner/character',
            src: 'https://media.test/preview',
            width: 10,
        }
        const cache = cacheStub({
            'home:discover:v2': [discoverCharacter],
            'home:gallery:v1': [galleryImage, {...galleryImage, fallbackSrc: undefined, id: 'm2'}],
        })

        await expect(getCachedHomePageDiscoverCharacters(cache, dbStub({all: {}}))).resolves.toEqual([discoverCharacter])
        await expect(getCachedHomePageGalleryImages(cache, dbStub({all: {}}), 'https://media.test')).resolves.toEqual([
            galleryImage,
            {...galleryImage, fallbackSrc: undefined, id: 'm2'},
        ])
    })
})
