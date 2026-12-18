import {parseHTML} from 'linkedom'
import {render} from 'svelte/server'
import {describe, expect, it, vi} from 'vitest'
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

    it('tracks an accepted gallery job without editor callbacks after the settings controller closes', async () => {
        const data = {
            currentUser,
            character: {id: 'c', userId: 'u', name: 'C', profileImageKey: 'p', description: 'desc'},
            media: [],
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

        const track = vi.fn()
        const resume = vi.fn()
        const domWindow = globalThis.window as unknown as Record<string, unknown>
        const previousUploadCenter = domWindow.myocUploadCenter
        domWindow.myocUploadCenter = {track, resume}
        const file = new File([new Uint8Array([1, 2, 3, 4])], 'test.png', {type: 'image/png'})
        const fileInput = document.getElementById('gallery-image-sfw-file') as HTMLInputElement
        const nsfwFileInput = document.getElementById('gallery-image-nsfw-file') as HTMLInputElement
        Object.defineProperty(fileInput, 'files', {value: [file], configurable: true})
        Object.defineProperty(nsfwFileInput, 'files', {value: [], configurable: true})
        const originalFetch = globalThis.fetch
        const originalCreateImageBitmap = globalThis.createImageBitmap
        const originalXMLHttpRequest = globalThis.XMLHttpRequest
        globalThis.createImageBitmap = vi.fn(async () => ({width: 100, height: 100, close: vi.fn()})) as unknown as typeof createImageBitmap
        globalThis.XMLHttpRequest = class {
            upload = {} as {onprogress?: (event: {lengthComputable: boolean; loaded: number; total: number}) => void}
            status = 200
            responseText = '{}'
            open() {}
            setRequestHeader() {}
            send() {
                this.upload.onprogress?.({lengthComputable: true, loaded: 4, total: 4})
                ;(this as unknown as {onload?: () => void}).onload?.()
            }
        } as unknown as typeof XMLHttpRequest

        let resolveComplete: ((response: Response) => void) | undefined
        let markCompleteStarted: (() => void) | undefined
        const completeStarted = new Promise<void>((resolve) => {
            markCompleteStarted = resolve
        })
        globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input)
            if (url.endsWith('/media/chunked/init')) {
                return new Response(
                    JSON.stringify({mediaId: 'media-1', uploads: {sfw: {uploadId: 'upload-1', imageKey: 'key-1', chunkSize: 4}}}),
                    {
                        status: 200,
                        headers: {'content-type': 'application/json'},
                    },
                )
            }
            if (url.endsWith('/media/chunked/complete')) {
                markCompleteStarted?.()
                return await new Promise<Response>((resolveResponse) => {
                    resolveComplete = resolveResponse
                })
            }
            return await originalFetch(input, init)
        }) as typeof fetch

        let disposeController: (() => void) | undefined
        try {
            disposeController = initCharacterSettings({
                character: data.character,
                characterProfileBaseUrl: data.characterProfileBaseUrl,
                csrfToken: 'csrf',
                maxGalleryImagesPerRow: 5,
                galleryChunkSize: 5 * 1024 * 1024,
                media: data.media,
                galleryTabs: data.galleryTabs,
            })
            const uploadForm = document.getElementById('upload-image-form') as HTMLFormElement
            uploadForm.dispatchEvent(
                new (domWindow.Event as new (type: string, init?: EventInit) => Event)('submit', {bubbles: true, cancelable: true}),
            )
            await completeStarted
            disposeController?.()
            resolveComplete?.(
                new Response(JSON.stringify({job: {id: 'job-1', state: 'processing'}, statusUrl: '/api/image-uploads/job-1'}), {
                    status: 200,
                    headers: {'content-type': 'application/json'},
                }),
            )
            await new Promise((resolve) => setTimeout(resolve, 20))

            expect(track).toHaveBeenCalledOnce()
            const [payload, options] = track.mock.calls[0] as [
                {job: {id: string}; statusUrl: string},
                {label: string; csrfToken: string; [key: string]: unknown},
            ]
            expect(payload).toEqual(
                expect.objectContaining({job: expect.objectContaining({id: 'job-1'}), statusUrl: '/api/image-uploads/job-1'}),
            )
            expect(options).toEqual({label: 'Gallery image', csrfToken: 'csrf'})
            expect(options.onReady).toBeUndefined()
            expect(options.onFailed).toBeUndefined()
            expect(options.onSettled).toBeUndefined()
        } finally {
            disposeController?.()
            globalThis.fetch = originalFetch
            globalThis.createImageBitmap = originalCreateImageBitmap
            globalThis.XMLHttpRequest = originalXMLHttpRequest
            if (previousUploadCenter === undefined) delete domWindow.myocUploadCenter
            else domWindow.myocUploadCenter = previousUploadCenter
        }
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
