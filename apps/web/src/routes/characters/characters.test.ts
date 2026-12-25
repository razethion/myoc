/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {isRedirect} from '@sveltejs/kit'
import {render} from 'svelte/server'
import {describe, expect, it} from 'vitest'
import {seedAuthenticatedUser, seedCharacter, seedFolder, seedMedia, seedUser, useTestDatabase} from '../../../../backend/src/test/d1'
import {load as loadSettings} from '../edit/[characterId]/+page.server'
import {load as loadHeightChart} from '../edit/[characterId]/height-chart/+page.server'
import {load as loadCharacters} from './+page.server'
import CharacterStudioPage from './+page.svelte'

const db = useTestDatabase()
const mediaBaseUrl = 'https://media.test'

type LoaderEvent = {
    cookies: {get: (name: string) => string | undefined; set: () => void}
    params?: Record<string, string>
    url: URL
}

function loadWith<E>(
    load: (event: E) => unknown,
    path: string,
    params: Record<string, string>,
    session?: string,
): Promise<Record<string, unknown>> {
    const url = new URL(path, 'https://example.test')
    const cookies: Record<string, string> = {}
    if (session) cookies.myoc_session = session

    const event: LoaderEvent = {
        cookies: {get: (name: string) => cookies[name], set: () => {}},
        params,
        url,
    }

    return withEnv({...env, DB: db, MEDIA_PUBLIC_BASE_URL: mediaBaseUrl}, () => load(event as never)) as Promise<Record<string, unknown>>
}

function loadWithoutDatabase<E>(
    load: (event: E) => unknown,
    path: string,
    params: Record<string, string>,
): Promise<Record<string, unknown>> {
    const url = new URL(path, 'https://example.test')
    const event: LoaderEvent = {
        cookies: {get: () => undefined, set: () => {}},
        params,
        url,
    }

    return withEnv({...env, DB: undefined, MEDIA_PUBLIC_BASE_URL: mediaBaseUrl}, () => load(event as never)) as Promise<
        Record<string, unknown>
    >
}

async function expectRedirect(run: () => unknown, location: string): Promise<void> {
    try {
        await run()
        throw new Error('Expected a redirect')
    } catch (error) {
        expect(isRedirect(error)).toBe(true)
        expect((error as {location: string}).location).toBe(location)
    }
}

describe('SvelteKit character studio pages', () => {
    it('redirects guests to login for all three pages', async () => {
        await expectRedirect(() => loadWith(loadCharacters, '/characters', {}), '/login')
        await expectRedirect(() => loadWith(loadSettings, '/edit/char-1', {characterId: 'char-1'}), '/login')
        await expectRedirect(() => loadWith(loadHeightChart, '/edit/char-1/height-chart', {characterId: 'char-1'}), '/login')
    })

    it('returns 503 when the database binding is missing before redirecting guests', async () => {
        await expect(loadWithoutDatabase(loadCharacters, '/characters', {})).rejects.toMatchObject({status: 503})
        await expect(loadWithoutDatabase(loadSettings, '/edit/char-1', {characterId: 'char-1'})).rejects.toMatchObject({status: 503})
        await expect(loadWithoutDatabase(loadHeightChart, '/edit/char-1/height-chart', {characterId: 'char-1'})).rejects.toMatchObject({
            status: 503,
        })
    })

    it('loads folders, characters, placements and uploaded image count for the studio', async () => {
        await seedAuthenticatedUser({id: 'owner', username: 'owner'}, 'session-token')
        await seedFolder({id: 'folder-1', name: 'Featured', userId: 'owner', folderImageKey: 'folder-icon'})
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner', folderId: 'folder-1', sortOrder: 1})
        await db
            .prepare(
                `INSERT INTO character_folder_placements (user_id, folder_id, character_id, sort_order, created_at, updated_at)
                 VALUES ('owner', 'folder-1', 'char-1', 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00')`,
            )
            .run()
        await seedMedia({id: 'media-1', userId: 'owner', characterId: 'char-1', sfwImageKey: 'sfw', nsfwImageKey: 'nsfw'})

        const data = await loadWith(loadCharacters, '/characters', {}, 'session-token')

        expect(data).toMatchObject({
            csrfToken: expect.any(String),
            uploadedImageCount: 2,
            folders: [
                {
                    id: 'folder-1',
                    name: 'Featured',
                    folderImageUrl: `${mediaBaseUrl}/characters/owner/folders/folder-1/image/folder-icon.webp`,
                },
            ],
            characters: [
                {
                    id: 'char-1',
                    name: 'Aster',
                    profileImageUrl: `${mediaBaseUrl}/characters/owner/char-1/profile/char-1-profile.webp`,
                },
            ],
            placements: [{folderId: 'folder-1', characterId: 'char-1', sortOrder: 0}],
        })

        const {head, body} = render(CharacterStudioPage, {props: {data: data as never}})
        expect(head).toContain('<title>Character Management | MyOC</title>')
        expect(body).toContain('Character Studio.')
        expect(body).toContain('create-character-modal')
        expect(body).toContain('data-upload-center')
    })

    it('renders the character settings data with gallery tabs and media URLs', async () => {
        await seedAuthenticatedUser({id: 'owner', username: 'owner'}, 'session-token')
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner', description: 'A small dragon'})
        await seedMedia({
            id: 'media-1',
            userId: 'owner',
            characterId: 'char-1',
            sfwImageKey: 'sfw-key',
            nsfwImageKey: 'nsfw-key',
            sfwPreviewImageKey: 'sfw-preview',
            nsfwPreviewImageKey: 'nsfw-preview',
            sfwArtist: 'Artist',
            sfwWidth: 800,
            sfwHeight: 600,
        })

        const data = await loadWith(loadSettings, '/edit/char-1', {characterId: 'char-1'}, 'session-token')

        expect(data).toMatchObject({
            username: 'owner',
            mediaBaseUrl,
            character: {id: 'char-1', name: 'Aster', description: 'A small dragon'},
            media: [
                {
                    id: 'media-1',
                    sfwImageKey: 'sfw-key',
                    nsfwImageKey: 'nsfw-key',
                    sfwArtist: 'Artist',
                    sfwPreviewImageKey: 'sfw-preview',
                    nsfwPreviewImageKey: 'nsfw-preview',
                    sfwImageUrl: `${mediaBaseUrl}/characters/owner/char-1/media/media-1/sfw/sfw-key.png`,
                    nsfwImageUrl: `${mediaBaseUrl}/characters/owner/char-1/media/media-1/nsfw/nsfw-key.png`,
                    sfwPreviewImageUrl: `${mediaBaseUrl}/characters/owner/char-1/media/media-1/sfw/preview/sfw-preview.webp`,
                    nsfwPreviewImageUrl: `${mediaBaseUrl}/characters/owner/char-1/media/media-1/nsfw/preview/nsfw-preview.webp`,
                },
            ],
            galleryTabs: [expect.objectContaining({rows: [expect.objectContaining({mediaIds: ['media-1']})]})],
        })
    })

    it('loads height chart data with an absolute height-chart image URL', async () => {
        await seedAuthenticatedUser({id: 'owner', username: 'owner'}, 'session-token')
        const heightChart = JSON.stringify({
            version: 1,
            height: {meters: 1.8},
            image: {key: 'chart-key', contentType: 'image/avif', naturalWidth: 400, naturalHeight: 800},
            calibration: {headYPercent: 4, footYPercent: 96, footIsVirtual: false, nameTagXPercent: 55},
        })
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner', heightChartJson: heightChart})

        const data = await loadWith(loadHeightChart, '/edit/char-1/height-chart', {characterId: 'char-1'}, 'session-token')

        expect(data).toMatchObject({
            character: {
                id: 'char-1',
                name: 'Aster',
                heightChart: {
                    height: {meters: 1.8},
                    image: {
                        key: 'chart-key',
                        url: `${mediaBaseUrl}/characters/owner/char-1/height-chart/chart-key.avif`,
                    },
                },
            },
        })
    })

    it('returns a scoped 404 for another owner character and missing character', async () => {
        await seedAuthenticatedUser({id: 'owner', username: 'owner'}, 'session-token')
        await seedUser({id: 'other', username: 'other'})
        await seedCharacter({id: 'char-other', name: 'Other', userId: 'other'})

        await expect(loadWith(loadSettings, '/edit/char-other', {characterId: 'char-other'}, 'session-token')).rejects.toMatchObject({
            status: 404,
        })
        await expect(
            loadWith(loadHeightChart, '/edit/char-other/height-chart', {characterId: 'char-other'}, 'session-token'),
        ).rejects.toMatchObject({status: 404})

        await expect(loadWith(loadSettings, '/edit/missing', {characterId: 'missing'}, 'session-token')).rejects.toMatchObject({
            status: 404,
        })
    })
})
