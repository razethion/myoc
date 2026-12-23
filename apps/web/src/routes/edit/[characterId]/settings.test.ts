/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {isHttpError, isRedirect} from '@sveltejs/kit'
import {render} from 'svelte/server'
import {describe, expect, it} from 'vitest'
import {seedAuthenticatedUser, seedCharacter, seedMedia, seedUser, useTestDatabase} from '../../../../../backend/src/test/d1'
import {load} from './+page.server'
import Page from './+page.svelte'
import type {PageData} from './$types'

useTestDatabase()

const mediaBaseUrl = 'https://media.test'

function loadSettingsPage(characterId: string, session?: string): Promise<PageData> {
    const cookies: Record<string, string> = {}
    if (session) {
        cookies.myoc_session = session
    }

    const event = {
        cookies: {get: (name: string) => cookies[name], set: () => {}},
        params: {characterId},
        request: new Request(`https://app.test/edit/${characterId}`, {
            headers: session ? {cookie: `myoc_session=${session}`} : {},
        }),
        url: new URL(`/edit/${characterId}`, 'https://app.test'),
    }

    return withEnv({...env, MEDIA_PUBLIC_BASE_URL: mediaBaseUrl}, () =>
        load(event as unknown as Parameters<typeof load>[0]),
    ) as Promise<PageData>
}

async function seedSettingsCharacter(): Promise<void> {
    const db = env.DB
    await seedAuthenticatedUser({id: 'current-user', username: 'demo'}, 'session-token', db)
    await seedCharacter(
        {
            id: 'character-1',
            userId: 'current-user',
            name: 'RAZETH',
            profileImageKey: 'profile-image-key',
            description: 'Character description.',
        },
        db,
    )
    await seedMedia(
        {
            id: 'media-1',
            userId: 'current-user',
            characterId: 'character-1',
            sfwImageKey: 'sfw-image-key',
            sfwPreviewImageKey: 'sfw-preview-key',
            sfwPreviewWidth: 320,
            sfwPreviewHeight: 240,
            nsfwImageKey: null,
        },
        db,
    )
    await seedMedia(
        {
            id: 'media-2',
            userId: 'current-user',
            characterId: 'character-1',
            sfwImageKey: 'imported-image-key',
            sfwPreviewImageKey: null,
            nsfwImageKey: 'nsfw-image-key',
            nsfwPreviewImageKey: 'nsfw-preview-key',
            nsfwPreviewWidth: 320,
            nsfwPreviewHeight: 240,
        },
        db,
    )
}

describe('GET /edit/:characterId', () => {
    it('renders the character settings page from live character gallery data', async () => {
        await seedSettingsCharacter()
        const db = env.DB
        await db
            .prepare(
                `INSERT INTO character_gallery_tabs (id, character_id, user_id, name, sort_order, created_at, updated_at)
         VALUES ('tab-1', 'character-1', 'current-user', 'Poses', 0, '2026-06-14 00:00:00', '2026-06-14 00:00:00')`,
            )
            .run()
        await db
            .prepare(
                `INSERT INTO character_gallery_rows (id, character_id, user_id, tab_id, sort_order, force_full_width, created_at, updated_at)
         VALUES ('row-1', 'character-1', 'current-user', 'tab-1', 0, 1, '2026-06-14 00:00:00', '2026-06-14 00:00:00')`,
            )
            .run()
        await db
            .prepare(
                `INSERT INTO character_gallery_row_media (row_id, media_id, sort_order)
         VALUES ('row-1', 'media-1', 0)`,
            )
            .run()

        const data = await loadSettingsPage('character-1', 'session-token')

        expect(data.character).toMatchObject({
            id: 'character-1',
            name: 'RAZETH',
            profileImageKey: 'profile-image-key',
            description: 'Character description.',
        })
        expect(data.media).toHaveLength(2)
        expect(data.media[0]).toMatchObject({
            id: 'media-1',
            sfwImageUrl: `${mediaBaseUrl}/characters/current-user/character-1/media/media-1/sfw/sfw-image-key.png`,
            sfwPreviewImageUrl: `${mediaBaseUrl}/characters/current-user/character-1/media/media-1/sfw/preview/sfw-preview-key.webp`,
            nsfwImageUrl: null,
            nsfwPreviewImageUrl: null,
        })
        expect(data.media[1]).toMatchObject({
            id: 'media-2',
            sfwImageUrl: `${mediaBaseUrl}/characters/current-user/character-1/media/media-2/sfw/imported-image-key.png`,
            nsfwImageUrl: `${mediaBaseUrl}/characters/current-user/character-1/media/media-2/nsfw/nsfw-image-key.png`,
            nsfwPreviewImageUrl: `${mediaBaseUrl}/characters/current-user/character-1/media/media-2/nsfw/preview/nsfw-preview-key.webp`,
        })
        expect(data.galleryTabs).toHaveLength(1)
        expect(data.galleryTabs[0]).toMatchObject({
            id: 'tab-1',
            name: 'Poses',
            rows: [
                {id: 'row-1', mediaIds: ['media-1'], forceFullWidth: true},
                {mediaIds: ['media-2'], forceFullWidth: false},
            ],
        })

        const {body, head} = render(Page, {props: {data: {...data, csrfToken: 'csrf-token'} as PageData}})
        expect(head).toContain('RAZETH Settings | MyOC')
        expect(body).toContain('RAZETH')
        expect(body).toContain('Character description.')
        expect(body).toContain('description...">Character description.</textarea>')
        expect(body).toContain('id="character-settings-form"')
        expect(body).toContain('View Character')
        expect(body).toContain('href="/u/demo/RAZETH"')
        expect(body).toContain('href="/edit/character-1/height-chart"')
        expect(body).toContain('Back to Characters')
        expect(body).toContain('Delete Character')
        expect(body).toContain('src="https://media.test/characters/current-user/character-1/profile/profile-image-key.webp"')
        expect(body).toContain('id="all-media-pool"')
        expect(body).toContain('id="gallery-tag-tabs"')
        expect(body).toContain('data-character-settings-toast-region')
        expect(body).toContain('id="gallery-image-sfw-file"')
        expect(body).toContain('id="gallery-image-nsfw-file"')
        expect(body).toContain('id="bulk-gallery-image-files"')
        expect(body).toContain('id="bulk-upload-progress-modal"')
        expect(body).toContain('id="gallery-tag-modal"')
        expect(body).toContain('id="rename-gallery-tag-modal"')
        expect(body).toContain('Maximum 200 MB and 200,000,000 pixels per image.')
        expect(body).toContain('receive an sRGB color-space chunk.')
        expect(body).toContain('maxlength="255"')
        expect(body).toContain('255 characters max')
        expect(body).toContain("You'll be able to crop the image before uploading.")
        expect(body).toContain('converted to 512x512 WebP')
        expect(body).toContain('data-character-profile-cropper')
        expect(body).toContain('id="delete-character-modal"')
        expect(body).toContain('Type the character name to continue.')
        expect(body).toContain('I understand this deletion is permanent.')
        expect(body).toContain('I confirm I want to delete this character.')
        expect(body).toContain('id="bulk-upload-images"')
        expect(body).toContain('Bulk Upload')
        expect(body).toContain('id="move-active-gallery-tab-left"')
        expect(body).toContain('id="move-active-gallery-tab-right"')
        expect(body).toContain('id="rename-active-gallery-tab"')
        expect(body).toContain('id="delete-active-gallery-tab"')
        expect(body).toContain('Delete Tab')
        expect(body).toContain('id="edit-image-artist-modal"')
        expect(body).toContain('Remove SFW Image')
        expect(body).toContain('Remove NSFW Image')
        expect(body).toContain('Move active tab left')
        expect(body).toContain('Rename active tab')
        expect(body).not.toContain('class="tooltip')
        expect(body).not.toContain('Save Changes when gallery layout has validation issues')
        expect(body).not.toContain('data-current-user-id="current-user"')
        expect(body).not.toContain('data-character-id="character-1"')
        expect(body).not.toContain('/api/characters/character-1/media')
        expect(body).not.toContain('Uploads are processed in the background.')
        expect(body).not.toContain('background upload center')
        expect(body).not.toContain("type='submit'")
    })

    it('uses the SFW image when an animated SFW preview is unavailable', async () => {
        await seedAuthenticatedUser({id: 'current-user', username: 'demo'}, 'session-token')
        await seedCharacter({id: 'character-1', userId: 'current-user', name: 'Animate'})
        await seedMedia({
            id: 'media-1',
            userId: 'current-user',
            characterId: 'character-1',
            sfwImageKey: 'animated-sfw-key',
            sfwContentType: 'image/gif',
            sfwPreviewImageKey: 'animated-sfw-preview-key',
            sfwPreviewAnimated: false,
            nsfwImageKey: 'animated-nsfw-key',
            nsfwContentType: 'image/gif',
            nsfwPreviewImageKey: 'animated-nsfw-preview-key',
            nsfwPreviewAnimated: true,
        })
        await seedMedia({
            id: 'media-2',
            userId: 'current-user',
            characterId: 'character-1',
            sfwImageKey: null,
            sfwPreviewImageKey: null,
            nsfwImageKey: 'nsfw-gif-key',
            nsfwContentType: 'image/gif',
            nsfwPreviewImageKey: 'nsfw-gif-preview-key',
            nsfwPreviewAnimated: false,
        })

        const data = await loadSettingsPage('character-1', 'session-token')

        expect(data.media[0]).toMatchObject({
            sfwImageUrl: `${mediaBaseUrl}/characters/current-user/character-1/media/media-1/sfw/animated-sfw-key.gif`,
            sfwPreviewImageUrl: null,
            nsfwImageUrl: `${mediaBaseUrl}/characters/current-user/character-1/media/media-1/nsfw/animated-nsfw-key.gif`,
            nsfwPreviewImageUrl: `${mediaBaseUrl}/characters/current-user/character-1/media/media-1/nsfw/preview/animated-nsfw-preview-key.webp`,
        })
        expect(data.media[1]).toMatchObject({
            sfwImageUrl: null,
            sfwPreviewImageUrl: null,
            nsfwImageUrl: `${mediaBaseUrl}/characters/current-user/character-1/media/media-2/nsfw/nsfw-gif-key.gif`,
            nsfwPreviewImageUrl: null,
        })
    })

    it('requires a session', async () => {
        await expect(loadSettingsPage('character-1')).rejects.toSatisfy(isRedirect)
    })

    it('hides characters owned by other accounts', async () => {
        await seedAuthenticatedUser({id: 'current-user', username: 'demo'}, 'session-token')
        await seedUser({id: 'other-user', username: 'other'})
        await seedCharacter({id: 'other-character', userId: 'other-user'})

        await expect(loadSettingsPage('other-character', 'session-token')).rejects.toSatisfy(isHttpError)
    })
})
