import {parseHTML} from 'linkedom'
import {render} from 'svelte/server'
import {describe, expect, it} from 'vitest'
import {initCharacterManagement} from '#lib/character/characterManagement.mjs'
import {initCharacterSettings} from '#lib/character/characterSettings.mjs'
import {initHeightChartEditor} from '#lib/character/heightChartEditor.mjs'
import {initUploadCenter} from '#lib/character/uploadCenter.mjs'
import SettingsPage from '../edit/[characterId]/+page.svelte'
import HeightPage from '../edit/[characterId]/height-chart/+page.svelte'
import ManagementPage from './+page.svelte'

function installDom(html: string): void {
    const parsed = parseHTML(html) as unknown as {window: Record<string, unknown>; document: Document}
    const domWindow = parsed.window
    const domDocument = parsed.document
    const globalTest = globalThis as unknown as Record<string, unknown>
    globalTest.window = domWindow
    globalTest.document = domDocument
    domWindow.fetch = async () => new Response('{}', {headers: {'content-type': 'application/json'}})
    globalTest.fetch = domWindow.fetch
}

const currentUser = {
    id: 'u',
    username: 'demo',
    csrfToken: 'csrf',
    email: 'demo@example.test',
    role: 'user' as const,
    bio: '',
    displayNsfwMedia: false,
    showUnapprovedMedia: true,
    sessionId: 's',
    authenticatedAt: null,
    lastSeenVersion: null,
    profilePhotoKey: null,
}

describe('character studio client controllers', () => {
    it('initializes and disposes the management page controller', () => {
        const data = {
            currentUser,
            folders: [{id: 'f', name: 'F', parentFolderId: null, folderImageKey: null, folderImageUrl: null, sortOrder: 0}],
            characters: [
                {
                    id: 'c',
                    name: 'C',
                    profileImageKey: 'p',
                    profileImageUrl: 'https://media.example/c.webp',
                    folderId: null,
                    sortOrder: 0,
                },
            ],
            placements: [{folderId: 'f', characterId: 'c', sortOrder: 0}],
            uploadedImageCount: 1,
            mediaBaseUrl: 'https://media.example',
        }
        const {body} = render(ManagementPage, {props: {data: data as never}})
        installDom(`<!doctype html><html><head></head><body>${body}</body></html>`)

        const disposeUploadCenter = initUploadCenter()
        const disposeController = initCharacterManagement({
            csrfToken: 'csrf',
            folders: data.folders,
            characters: data.characters,
            placements: data.placements,
            initialSelectedFolderId: 'f',
        })

        expect(() => disposeController?.()).not.toThrow()
        expect(() => disposeUploadCenter?.()).not.toThrow()
    })

    it('initializes and disposes the settings page controller', () => {
        const data = {
            currentUser,
            character: {id: 'c', userId: 'u', name: 'C', profileImageKey: 'p', description: 'desc'},
            media: [
                {
                    id: 'm',
                    sfwImageKey: 's',
                    nsfwImageKey: null,
                    sfwPreviewImageKey: null,
                    sfwPreviewContentType: 'image/webp',
                    sfwPreviewAnimated: false,
                    nsfwPreviewImageKey: null,
                    nsfwPreviewContentType: 'image/webp',
                    nsfwPreviewAnimated: false,
                    nsfwBlurImageKey: null,
                    nsfwBlurContentType: 'image/webp',
                    sfwContentType: 'image/png',
                    nsfwContentType: null,
                    sfwArtist: '',
                    nsfwArtist: '',
                    sfwWidth: 100,
                    sfwHeight: 80,
                    sfwPreviewWidth: null,
                    sfwPreviewHeight: null,
                    nsfwWidth: null,
                    nsfwHeight: null,
                    nsfwPreviewWidth: null,
                    nsfwPreviewHeight: null,
                    sfwImageUrl: 'https://media.example/s.png',
                    sfwPreviewImageUrl: null,
                    nsfwImageUrl: null,
                    nsfwPreviewImageUrl: null,
                },
            ],
            galleryTabs: [],
            mediaBaseUrl: 'https://media.example',
            profileImageUrl: 'https://media.example/p.webp',
            characterProfileBaseUrl: '/u/demo/',
            characterViewUrl: '/u/demo/C',
            maxGalleryImagesPerRow: 5,
            galleryChunkSize: 5 * 1024 * 1024,
        }
        const {body} = render(SettingsPage, {props: {data: data as never}})
        installDom(`<!doctype html><html><head></head><body>${body}</body></html>`)

        const disposeUploadCenter = initUploadCenter()
        const disposeController = initCharacterSettings({
            character: data.character,
            characterProfileBaseUrl: data.characterProfileBaseUrl,
            csrfToken: 'csrf',
            maxGalleryImagesPerRow: 5,
            galleryChunkSize: 5 * 1024 * 1024,
            media: data.media,
            galleryTabs: data.galleryTabs,
        })

        expect(() => disposeController?.()).not.toThrow()
        expect(() => disposeUploadCenter?.()).not.toThrow()
    })

    it('initializes and disposes the height chart page controller', () => {
        const data = {
            currentUser,
            character: {id: 'c', userId: 'u', name: 'C', heightChart: null},
            mediaBaseUrl: 'https://media.example',
            directUploadFileMaxBytes: 100,
            galleryChunkSize: 5 * 1024 * 1024,
            maxImageFileBytes: 200_000_000,
        }
        const {body} = render(HeightPage, {props: {data: data as never}})
        installDom(`<!doctype html><html><head></head><body>${body}</body></html>`)

        const disposeController = initHeightChartEditor({
            character: data.character,
            csrfToken: 'csrf',
            directUploadFileMaxBytes: 100,
            galleryChunkSize: 5 * 1024 * 1024,
            maxImageFileBytes: 200_000_000,
        })

        expect(() => disposeController?.()).not.toThrow()
    })
})
