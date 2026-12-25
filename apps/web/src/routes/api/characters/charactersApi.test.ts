/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {createCsrfToken} from '@myoc/server/session'
import {describe, expect, it, vi} from 'vitest'
import {
    queryOne,
    seedAuthenticatedUser,
    seedCharacter,
    seedFolder,
    seedMedia,
    seedUser,
    useTestDatabase,
} from '../../../../../backend/src/test/d1'
import {createAvifBytes, createPngDataUrl, createPngFile} from '../../../../../backend/src/test/imageFixtures'
import {createMockR2Bucket} from '../../../../../backend/src/test/mockR2'
import {GET as getImageUploadBatch} from '../image-upload-batches/[batchId]/+server'
import {POST as createImageUpload} from '../image-uploads/+server'
import {DELETE as cancelImageUpload, GET as getImageUpload} from '../image-uploads/[jobId]/+server'
import {POST as retryImageUpload} from '../image-uploads/[jobId]/retry/+server'
import type {POST as CreateCharacterHandler} from './+server'
import {POST as createCharacter} from './+server'
import {DELETE as deleteCharacter, PATCH as updateCharacter} from './[id]/+server'
import {POST as createFolder} from './folders/+server'
import {PUT as saveFolderPlacements} from './folders/[id]/placements/+server'
import {POST as updateFolderTree} from './folders/tree/+server'

const db = useTestDatabase()
const mediaBaseUrl = 'https://media.test'
const sessionToken = 'session-token'

function createBackendService(options: {previewWidth?: number; previewHeight?: number} = {}) {
    const requests: Array<{url: string; init?: RequestInit}> = []
    const previewWidth = options.previewWidth ?? 512
    const previewHeight = options.previewHeight ?? 512
    const fetcher = {
        fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(String(input))
            requests.push({url: url.href, init})

            if (url.pathname === '/api/internal/image-processing') {
                return Response.json({ok: true})
            }

            if (url.pathname === '/api/internal/image-processing/admit') {
                return Response.json({token: 'admission-token'})
            }

            if (url.pathname.startsWith('/api/internal/image-queue/')) {
                return Response.json({ok: true}, {status: 202})
            }

            if (url.pathname.endsWith('/images/square') || url.pathname.endsWith('/images/blur')) {
                return new Response(createAvifBytes(512, 512) as unknown as BodyInit, {headers: {'content-type': 'image/avif'}})
            }

            if (url.pathname.endsWith('/images/preview') || url.pathname.endsWith('/images/height-chart')) {
                return new Response(createAvifBytes(previewWidth, previewHeight) as unknown as BodyInit, {
                    headers: {
                        'content-type': 'image/avif',
                        'x-preview-animated': 'false',
                        'x-preview-height': String(previewHeight),
                        'x-preview-width': String(previewWidth),
                    },
                })
            }

            return new Response(null, {status: 404})
        }),
    }
    return {fetcher, requests}
}

function testEnv(overrides: Record<string, unknown> = {}) {
    return {
        ...env,
        DB: db,
        MEDIA_BUCKET: createMockR2Bucket(),
        MEDIA_PUBLIC_BASE_URL: mediaBaseUrl,
        IMAGE_UPLOAD_ASYNC_ENABLED: 'true',
        HONO: createBackendService().fetcher,
        IMAGE_UPLOAD_NETWORK_RATE_LIMITER: {limit: vi.fn(async () => ({success: true}))},
        IMAGE_UPLOAD_ACCOUNT_RATE_LIMITER: {limit: vi.fn(async () => ({success: true}))},
        ...overrides,
    }
}

type EventInput = {
    method?: string
    path: string
    body?: BodyInit
    headers?: Record<string, string>
    params?: Record<string, string>
    sessionToken?: string
    csrfToken?: string
}

async function call(
    handler: (event: never) => Response | Promise<Response>,
    input: EventInput,
    bindings?: Record<string, unknown>,
): Promise<Response> {
    const url = new URL(input.path, 'https://example.test')
    const headers = new Headers(input.headers)
    if (input.sessionToken) headers.set('cookie', `myoc_session=${input.sessionToken}`)
    if (input.csrfToken) headers.set('x-csrf-token', input.csrfToken)
    const request = new Request(url, {method: input.method ?? 'GET', headers, body: input.body})
    const cookies: Record<string, string> = {}
    if (input.sessionToken) cookies.myoc_session = input.sessionToken
    const event = {
        cookies: {
            get: (name: string) => cookies[name],
            set: (name: string, value: string) => {
                cookies[name] = value
            },
        },
        params: input.params ?? {},
        request,
        url,
    }

    const response = await withEnv(testEnv(bindings), () => handler(event as never))
    expect(response).toBeInstanceOf(Response)
    return response as Response
}

async function seedOwner(): Promise<string> {
    await seedAuthenticatedUser({id: 'owner', username: 'owner'}, sessionToken)
    return await createCsrfToken(sessionToken)
}

describe('SvelteKit character API routes', () => {
    it('requires authentication and a valid CSRF token for unsafe requests', async () => {
        await seedOwner()
        const folderPayload = JSON.stringify({name: 'Featured'})

        const guest = await call(createFolder, {
            method: 'POST',
            path: '/api/characters/folders',
            body: folderPayload,
            headers: {'content-type': 'application/json'},
        })
        expect(guest.status).toBe(401)
        await expect(guest.json()).resolves.toEqual({error: 'Authentication required'})

        const missingCsrf = await call(createFolder, {
            method: 'POST',
            path: '/api/characters/folders',
            body: folderPayload,
            headers: {'content-type': 'application/json'},
            sessionToken,
        })
        expect(missingCsrf.status).toBe(403)
        await expect(missingCsrf.json()).resolves.toEqual({error: 'Invalid CSRF token'})

        const wrongCsrf = await call(createFolder, {
            method: 'POST',
            path: '/api/characters/folders',
            body: folderPayload,
            headers: {'content-type': 'application/json'},
            sessionToken,
            csrfToken: 'not-the-right-token',
        })
        expect(wrongCsrf.status).toBe(403)
        expect(await queryOne<{count: number}>('SELECT COUNT(*) AS count FROM character_folders')).toMatchObject({count: 0})
    })

    it('creates characters with a profile image using backend image processing and R2 bindings', async () => {
        const csrfToken = await seedOwner()
        const mediaBucket = createMockR2Bucket()
        const backend = createBackendService()
        const bindings = {MEDIA_BUCKET: mediaBucket, HONO: backend.fetcher}

        const response = await call(
            createCharacter as typeof CreateCharacterHandler,
            {
                method: 'POST',
                path: '/api/characters',
                body: JSON.stringify({name: 'Aster', folderId: 'root', profileImageData: createPngDataUrl(512, 512)}),
                headers: {'content-type': 'application/json'},
                sessionToken,
                csrfToken,
            },
            bindings,
        )

        expect(response.status).toBe(201)
        const body = (await response.json()) as {character: {id: string; name: string; profileImageKey: string; profileImageUrl: string}}
        expect(body.character.name).toBe('Aster')
        expect(body.character.profileImageKey).toMatch(/^avif-/)
        expect(body.character.profileImageUrl).toBe(
            `${mediaBaseUrl}/characters/owner/${body.character.id}/profile/${body.character.profileImageKey}.avif`,
        )
        expect(
            await queryOne('SELECT name, profile_image_key AS profileImageKey FROM characters WHERE id = ?', [body.character.id]),
        ).toEqual({
            name: 'Aster',
            profileImageKey: body.character.profileImageKey,
        })
        expect(vi.mocked(mediaBucket.put)).toHaveBeenCalledWith(
            `characters/owner/${body.character.id}/profile/${body.character.profileImageKey}.avif`,
            expect.any(Uint8Array),
            expect.objectContaining({httpMetadata: expect.objectContaining({contentType: 'image/avif'})}),
        )
        const imageRequests = backend.requests.filter((request) => request.url.includes('/images/'))
        expect(imageRequests).toHaveLength(1)
        expect(imageRequests[0]?.url).toMatch(/^https:\/\/myoc-backend\/api\/internal\/image-processing\/[0-3]\/images\/square$/)
        expect(new Headers(imageRequests[0]?.init?.headers).get('authorization')).toBeNull()
    })

    it('returns renewal admission status and Retry-After for an expired character profile image admission', async () => {
        const csrfToken = await seedOwner()
        const mediaBucket = createMockR2Bucket()
        let admissionCalls = 0
        let imageCalls = 0
        const backendFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(String(input))
            if (url.pathname === '/api/internal/image-processing') {
                return Response.json({ok: true})
            }
            if (url.pathname === '/api/internal/image-processing/admit') {
                admissionCalls += 1
                if (admissionCalls === 1) {
                    return Response.json({token: 'expired-admission-token'})
                }
                expect(new Headers(init?.headers).get('x-image-renewal')).toBe('expired-admission-token')
                return Response.json({error: 'Too many image processing requests'}, {status: 429, headers: {'retry-after': '60'}})
            }
            if (url.pathname.includes('/images/square')) {
                imageCalls += 1
                expect(new Headers(init?.headers).get('x-image-admission')).toBe('expired-admission-token')
                return Response.json({error: 'Invalid image processing admission'}, {status: 403})
            }
            throw new Error(`Unexpected backend request: ${url.pathname}`)
        })

        const response = await call(
            createCharacter as typeof CreateCharacterHandler,
            {
                method: 'POST',
                path: '/api/characters',
                body: JSON.stringify({name: 'Aster', folderId: 'root', profileImageData: createPngDataUrl(512, 512)}),
                headers: {'content-type': 'application/json'},
                sessionToken,
                csrfToken,
            },
            {MEDIA_BUCKET: mediaBucket, HONO: {fetch: backendFetch}},
        )

        expect(response.status).toBe(429)
        expect(response.headers.get('retry-after')).toBe('60')
        expect(admissionCalls).toBe(2)
        expect(imageCalls).toBe(1)
        await expect(response.json()).resolves.toEqual({error: 'Image processing admission could not be renewed'})
        expect(await queryOne<{count: number}>('SELECT COUNT(*) AS count FROM characters WHERE name = ?', ['Aster'])).toMatchObject({
            count: 0,
        })
    })

    it('saves an uploaded height chart image through backend image processing', async () => {
        const csrfToken = await seedOwner()
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner'})
        const mediaBucket = createMockR2Bucket()
        const backend = createBackendService({previewWidth: 100, previewHeight: 200})
        const form = new FormData()
        form.set(
            'heightChartJson',
            JSON.stringify({
                version: 1,
                height: {meters: 1.8288},
                image: null,
                calibration: {
                    headYPercent: 4.567,
                    footYPercent: 94.321,
                    footIsVirtual: false,
                    nameTagXPercent: 52.345,
                },
            }),
        )
        form.set('heightChartImage', createPngFile(100, 200))

        const response = await call(
            (await import('./[id]/height-chart/+server')).PUT,
            {
                method: 'PUT',
                path: '/api/characters/char-1/height-chart',
                params: {id: 'char-1'},
                body: form,
                sessionToken,
                csrfToken,
            },
            {MEDIA_BUCKET: mediaBucket, HONO: backend.fetcher},
        )

        expect(response.status).toBe(200)
        await expect(response.json()).resolves.toMatchObject({
            heightChart: {
                height: {meters: 1.8288},
                image: {contentType: 'image/avif', naturalWidth: 100, naturalHeight: 200},
            },
        })
        const imageRequests = backend.requests.filter((request) => request.url.includes('/images/'))
        expect(imageRequests).toHaveLength(1)
        expect(imageRequests[0]?.url).toMatch(/^https:\/\/myoc-backend\/api\/internal\/image-processing\/[0-3]\/images\/height-chart$/)
        expect(new Headers(imageRequests[0]?.init?.headers).get('authorization')).toBeNull()
        expect(new Headers(imageRequests[0]?.init?.headers).get('x-image-admission')).toBe('admission-token')
        expect(imageRequests[0]?.init?.body).toBeInstanceOf(ReadableStream)
        expect(imageRequests[0]?.init).toMatchObject({duplex: 'half'})
        expect(vi.mocked(mediaBucket.put)).toHaveBeenCalledWith(
            expect.stringMatching(/^characters\/owner\/char-1\/height-chart\/.+\.avif$/),
            expect.any(Uint8Array),
            expect.objectContaining({httpMetadata: expect.objectContaining({contentType: 'image/avif'})}),
        )
    })

    it('falls back to the previous backend height-chart handler when internal image processing is unavailable', async () => {
        const csrfToken = await seedOwner()
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner'})
        const form = new FormData()
        form.set(
            'heightChartJson',
            JSON.stringify({
                version: 1,
                height: {meters: 1.5},
                image: null,
                calibration: {
                    headYPercent: 5,
                    footYPercent: 95,
                    footIsVirtual: false,
                    nameTagXPercent: 50,
                },
            }),
        )
        const stagedUpload = {
            uploadId: 'upload-1',
            imageKey: 'image-key',
            contentType: 'image/png',
            parts: [{partNumber: 1, etag: 'etag-1'}],
        }
        form.set('heightChartImageUpload', JSON.stringify(stagedUpload))
        const fallbackFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(String(input))
            if (url.pathname === '/api/internal/image-processing') {
                return new Response(null, {status: 404})
            }
            expect(url.pathname).toBe('/api/characters/char-1/height-chart')
            expect(init?.method).toBe('PUT')
            const headers = new Headers(init?.headers)
            expect(headers.get('cookie')).toBe(`myoc_session=${sessionToken}`)
            expect(headers.get('x-csrf-token')).toBe(csrfToken)
            expect(init?.body).toBeInstanceOf(ReadableStream)
            const forwardedForm = await new Response(init?.body, {headers}).formData()
            expect(forwardedForm.get('heightChartImageUpload')).toBe(JSON.stringify(stagedUpload))
            return Response.json({heightChart: {version: 1}}, {status: 200})
        })

        const response = await call(
            (await import('./[id]/height-chart/+server')).PUT,
            {
                method: 'PUT',
                path: '/api/characters/char-1/height-chart',
                params: {id: 'char-1'},
                body: form,
                sessionToken,
                csrfToken,
            },
            {HONO: {fetch: fallbackFetch}},
        )

        expect(response.status).toBe(200)
        expect(fallbackFetch).toHaveBeenCalledTimes(2)
    })

    it('keeps the admission refusal before consuming a staged height-chart upload', async () => {
        const csrfToken = await seedOwner()
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner'})
        const form = new FormData()
        form.set(
            'heightChartJson',
            JSON.stringify({
                version: 1,
                height: {meters: 1.5},
                image: null,
                calibration: {
                    headYPercent: 5,
                    footYPercent: 95,
                    footIsVirtual: false,
                    nameTagXPercent: 50,
                },
            }),
        )
        form.set(
            'heightChartImageUpload',
            JSON.stringify({uploadId: 'upload-1', imageKey: 'image-key', contentType: 'image/png', parts: []}),
        )
        const backendFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(String(input))
            if (url.pathname === '/api/internal/image-processing') {
                return Response.json({ok: true})
            }
            if (url.pathname === '/api/internal/image-processing/admit') {
                expect(init?.method).toBe('POST')
                const headers = new Headers(init?.headers)
                expect(headers.get('cookie')).toBe(`myoc_session=${sessionToken}`)
                expect(headers.get('x-csrf-token')).toBe(csrfToken)
                await expect(new Response(init?.body as BodyInit).json()).resolves.toEqual({
                    operation: 'height-chart',
                    subject: 'character:char-1',
                })
                return Response.json({error: 'Too many image processing requests'}, {status: 429, headers: {'retry-after': '60'}})
            }
            throw new Error(`Unexpected backend request: ${url.pathname}`)
        })

        const response = await call(
            (await import('./[id]/height-chart/+server')).PUT,
            {
                method: 'PUT',
                path: '/api/characters/char-1/height-chart',
                params: {id: 'char-1'},
                body: form,
                sessionToken,
                csrfToken,
            },
            {HONO: {fetch: backendFetch}},
        )

        expect(response.status).toBe(429)
        expect(response.headers.get('retry-after')).toBe('60')
        expect(backendFetch).toHaveBeenCalledTimes(2)
    })

    it('saves height chart metadata without requesting image conversion admission', async () => {
        const csrfToken = await seedOwner()
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner'})
        const form = new FormData()
        form.set(
            'heightChartJson',
            JSON.stringify({
                version: 1,
                height: {meters: 1.75},
                image: null,
                calibration: {
                    headYPercent: 5,
                    footYPercent: 95,
                    footIsVirtual: false,
                    nameTagXPercent: 50,
                },
            }),
        )
        const backendFetch = vi.fn(async (input: RequestInfo | URL) => {
            const url = new URL(String(input))
            if (url.pathname === '/api/internal/image-processing') {
                return Response.json({ok: true})
            }
            throw new Error(`Unexpected backend request: ${url.pathname}`)
        })

        const response = await call(
            (await import('./[id]/height-chart/+server')).PUT,
            {
                method: 'PUT',
                path: '/api/characters/char-1/height-chart',
                params: {id: 'char-1'},
                body: form,
                sessionToken,
                csrfToken,
            },
            {HONO: {fetch: backendFetch}},
        )

        expect(response.status).toBe(200)
        expect(backendFetch).toHaveBeenCalledOnce()
        const saved = await queryOne<{height_chart_json: string}>('SELECT height_chart_json FROM characters WHERE id = ?', ['char-1'])
        expect(JSON.parse(saved?.height_chart_json ?? '{}')).toMatchObject({height: {meters: 1.75}})
    })

    it('returns renewal admission status and Retry-After for an expired height chart conversion admission', async () => {
        const csrfToken = await seedOwner()
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner'})
        const form = new FormData()
        form.set(
            'heightChartJson',
            JSON.stringify({
                version: 1,
                height: {meters: 1.75},
                image: null,
                calibration: {
                    headYPercent: 5,
                    footYPercent: 95,
                    footIsVirtual: false,
                    nameTagXPercent: 50,
                },
            }),
        )
        form.set('heightChartImage', createPngFile(100, 200))
        let admissionCalls = 0
        let imageCalls = 0
        const backendFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(String(input))
            if (url.pathname === '/api/internal/image-processing') {
                return Response.json({ok: true})
            }
            if (url.pathname === '/api/internal/image-processing/admit') {
                admissionCalls += 1
                if (admissionCalls === 1) {
                    return Response.json({token: 'expired-admission-token'})
                }
                expect(new Headers(init?.headers).get('x-image-renewal')).toBe('expired-admission-token')
                return Response.json({error: 'Too many image processing requests'}, {status: 429, headers: {'retry-after': '60'}})
            }
            if (url.pathname.includes('/images/height-chart')) {
                imageCalls += 1
                expect(new Headers(init?.headers).get('x-image-admission')).toBe('expired-admission-token')
                return Response.json({error: 'Invalid image processing admission'}, {status: 403})
            }
            throw new Error(`Unexpected backend request: ${url.pathname}`)
        })

        const response = await call(
            (await import('./[id]/height-chart/+server')).PUT,
            {
                method: 'PUT',
                path: '/api/characters/char-1/height-chart',
                params: {id: 'char-1'},
                body: form,
                sessionToken,
                csrfToken,
            },
            {HONO: {fetch: backendFetch}},
        )

        expect(response.status).toBe(429)
        expect(response.headers.get('retry-after')).toBe('60')
        expect(admissionCalls).toBe(2)
        expect(imageCalls).toBe(1)
        await expect(response.json()).resolves.toEqual({error: 'Image processing admission could not be renewed'})
    })

    it('falls back to the previous backend gallery replacement handler before consuming uploads', async () => {
        const csrfToken = await seedOwner()
        const payload = JSON.stringify({
            sfwArtist: '',
            nsfwArtist: '',
            removal: false,
            sfwUpload: {
                uploadId: 'upload-1',
                imageKey: 'image-key',
                contentType: 'image/png',
                parts: [{partNumber: 1, etag: 'etag-1'}],
            },
        })
        const fallbackFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(String(input))
            if (url.pathname === '/api/internal/image-processing') {
                return new Response(null, {status: 404})
            }
            expect(url.pathname).toBe('/api/characters/char-1/media/media-1/chunked/complete')
            expect(init?.method).toBe('POST')
            const headers = new Headers(init?.headers)
            expect(headers.get('x-csrf-token')).toBe(csrfToken)
            await expect(new Response(init?.body as BodyInit).text()).resolves.toBe(payload)
            return Response.json({media: {id: 'media-1'}}, {status: 200})
        })

        const response = await call(
            (await import('./[id]/media/[mediaId]/chunked/complete/+server')).POST,
            {
                method: 'POST',
                path: '/api/characters/char-1/media/media-1/chunked/complete',
                params: {id: 'char-1', mediaId: 'media-1'},
                body: payload,
                headers: {'content-type': 'application/json'},
                sessionToken,
                csrfToken,
            },
            {HONO: {fetch: fallbackFetch}},
        )

        expect(response.status).toBe(200)
        expect(fallbackFetch).toHaveBeenCalledTimes(2)
    })

    it('keeps the admission refusal before consuming a gallery replacement upload', async () => {
        const csrfToken = await seedOwner()
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner'})
        await seedMedia({id: 'media-1', userId: 'owner', characterId: 'char-1', sfwImageKey: 'sfw'})
        const payload = JSON.stringify({
            sfwArtist: '',
            nsfwArtist: '',
            sfwUpload: {
                uploadId: 'upload-1',
                imageKey: 'image-key',
                contentType: 'image/png',
                parts: [{partNumber: 1, etag: 'etag-1'}],
            },
        })
        const backendFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(String(input))
            if (url.pathname === '/api/internal/image-processing') {
                return Response.json({ok: true})
            }
            if (url.pathname === '/api/internal/image-processing/admit') {
                expect(init?.method).toBe('POST')
                const headers = new Headers(init?.headers)
                expect(headers.get('cookie')).toBe(`myoc_session=${sessionToken}`)
                expect(headers.get('x-csrf-token')).toBe(csrfToken)
                await expect(new Response(init?.body as BodyInit).json()).resolves.toEqual({
                    operation: 'preview',
                    subject: 'media:media-1',
                    sourceUrl: 'https://media.test/characters/owner/char-1/media/media-1/sfw/image-key.png',
                })
                return Response.json({error: 'Too many image processing requests'}, {status: 429, headers: {'retry-after': '60'}})
            }
            throw new Error(`Unexpected backend request: ${url.pathname}`)
        })

        const response = await call(
            (await import('./[id]/media/[mediaId]/chunked/complete/+server')).POST,
            {
                method: 'POST',
                path: '/api/characters/char-1/media/media-1/chunked/complete',
                params: {id: 'char-1', mediaId: 'media-1'},
                body: payload,
                headers: {'content-type': 'application/json'},
                sessionToken,
                csrfToken,
            },
            {HONO: {fetch: backendFetch}},
        )

        expect(response.status).toBe(429)
        expect(response.headers.get('retry-after')).toBe('60')
        expect(backendFetch).toHaveBeenCalledTimes(2)
    })

    it('falls back to the previous backend folder handler when internal image processing is unavailable', async () => {
        const csrfToken = await seedOwner()
        const payload = JSON.stringify({
            name: 'Featured',
            parentFolderId: null,
            folderImageData: createPngDataUrl(512, 512),
        })
        const fallbackFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(String(input))
            if (url.pathname === '/api/internal/image-processing') {
                return new Response(null, {status: 404})
            }
            expect(url.pathname).toBe('/api/characters/folders')
            expect(init?.method).toBe('POST')
            const headers = new Headers(init?.headers)
            expect(headers.get('cookie')).toBe(`myoc_session=${sessionToken}`)
            expect(headers.get('x-csrf-token')).toBe(csrfToken)
            await expect(new Response(init?.body as BodyInit).text()).resolves.toBe(payload)
            return Response.json({folder: {id: 'folder-legacy', name: 'Featured'}}, {status: 201})
        })

        const response = await call(
            createFolder,
            {
                method: 'POST',
                path: '/api/characters/folders',
                body: payload,
                headers: {'content-type': 'application/json'},
                sessionToken,
                csrfToken,
            },
            {HONO: {fetch: fallbackFetch}},
        )

        expect(response.status).toBe(201)
        expect(fallbackFetch).toHaveBeenCalledTimes(2)
        expect(await queryOne('SELECT id FROM character_folders WHERE name = ?', ['Featured'])).toBeNull()
    })

    it('handles folder creation locally when the image processing capability probe fails', async () => {
        const csrfToken = await seedOwner()
        const backendFetch = vi.fn(async () => {
            throw new Error('service binding unavailable')
        })

        const response = await call(
            createFolder,
            {
                method: 'POST',
                path: '/api/characters/folders',
                body: JSON.stringify({name: 'Local'}),
                headers: {'content-type': 'application/json'},
                sessionToken,
                csrfToken,
            },
            {HONO: {fetch: backendFetch}},
        )

        expect(response.status).toBe(201)
        expect(backendFetch).toHaveBeenCalledOnce()
        expect(await queryOne('SELECT name FROM character_folders WHERE name = ?', ['Local'])).toEqual({name: 'Local'})
    })

    it('updates folder tree order and placements while rejecting other owners', async () => {
        const csrfToken = await seedOwner()
        await seedUser({id: 'other', username: 'other'})
        await seedFolder({id: 'folder-a', name: 'First', userId: 'owner'})
        await seedFolder({id: 'folder-b', name: 'Second', userId: 'owner'})
        await seedFolder({id: 'folder-other', name: 'Private', userId: 'other'})
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner'})
        await seedCharacter({id: 'char-other', name: 'Other', userId: 'other'})

        const tree = await call(updateFolderTree, {
            method: 'POST',
            path: '/api/characters/folders/tree',
            body: JSON.stringify({
                items: [
                    {type: 'folder', id: 'folder-b', children: []},
                    {type: 'folder', id: 'folder-a', children: []},
                ],
            }),
            headers: {'content-type': 'application/json'},
            sessionToken,
            csrfToken,
        })
        expect(tree.status).toBe(200)
        expect(
            await queryOne<{parent_folder_id: string | null; sort_order: number}>(
                'SELECT parent_folder_id, sort_order FROM character_folders WHERE id = ?',
                ['folder-b'],
            ),
        ).toEqual({
            parent_folder_id: null,
            sort_order: 0,
        })

        const placements = await call(saveFolderPlacements, {
            method: 'PUT',
            path: '/api/characters/folders/folder-a/placements',
            params: {id: 'folder-a'},
            body: JSON.stringify({characterIds: ['char-1']}),
            headers: {'content-type': 'application/json'},
            sessionToken,
            csrfToken,
        })
        expect(placements.status).toBe(200)
        expect(
            await queryOne(
                'SELECT folder_id AS folderId, character_id AS characterId FROM character_folder_placements WHERE folder_id = ?',
                ['folder-a'],
            ),
        ).toEqual({
            folderId: 'folder-a',
            characterId: 'char-1',
        })

        const foreignFolder = await call(saveFolderPlacements, {
            method: 'PUT',
            path: '/api/characters/folders/folder-other/placements',
            params: {id: 'folder-other'},
            body: JSON.stringify({characterIds: []}),
            headers: {'content-type': 'application/json'},
            sessionToken,
            csrfToken,
        })
        expect(foreignFolder.status).toBe(404)

        const foreignCharacter = await call(updateCharacter, {
            method: 'PATCH',
            path: '/api/characters/char-other',
            params: {id: 'char-other'},
            body: JSON.stringify({name: 'Renamed', description: ''}),
            headers: {'content-type': 'application/json'},
            sessionToken,
            csrfToken,
        })
        expect(foreignCharacter.status).toBe(404)

        const deleteForeign = await call(deleteCharacter, {
            method: 'DELETE',
            path: '/api/characters/char-other',
            params: {id: 'char-other'},
            body: JSON.stringify({confirmName: 'Other', permanent: true}),
            headers: {'content-type': 'application/json'},
            sessionToken,
            csrfToken,
        })
        expect(deleteForeign.status).toBe(404)
        expect(await queryOne('SELECT name FROM characters WHERE id = ?', ['char-other'])).toEqual({name: 'Other'})
    })

    it('saves a complete gallery layout after checking character media ownership', async () => {
        const csrfToken = await seedOwner()
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner'})
        await seedMedia({id: 'media-1', userId: 'owner', characterId: 'char-1', sfwImageKey: 'sfw'})

        const response = await call((await import('./[id]/gallery/+server')).PUT, {
            method: 'PUT',
            path: '/api/characters/char-1/gallery',
            params: {id: 'char-1'},
            body: JSON.stringify({
                tabs: [{id: 'tab-1', name: 'default', rows: [{id: 'row-1', mediaIds: ['media-1'], forceFullWidth: true}]}],
            }),
            headers: {'content-type': 'application/json'},
            sessionToken,
            csrfToken,
        })

        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({
            gallery: {tabs: [{id: 'tab-1', name: 'default', rows: [{id: 'row-1', mediaIds: ['media-1'], forceFullWidth: true}]}]},
        })
        expect(await queryOne('SELECT row_id AS rowId, media_id AS mediaId FROM character_gallery_row_media')).toEqual({
            rowId: 'row-1',
            mediaId: 'media-1',
        })
        expect(await queryOne('SELECT id, name FROM character_gallery_tabs WHERE id = ?', ['tab-1'])).toEqual({
            id: 'tab-1',
            name: 'default',
        })
    })

    it('creates, reads with ETag, lists, cancels and retries image upload jobs', async () => {
        const csrfToken = await seedOwner()
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner'})
        const handoff = createBackendService()
        const form = new FormData()
        form.set('kind', 'character-profile')
        form.set('targetId', 'char-1')
        form.set('batchId', 'batch-1')
        form.set('source', createPngFile(512, 512))

        const created = await call(
            createImageUpload,
            {
                method: 'POST',
                path: '/api/image-uploads',
                body: form,
                headers: {'idempotency-key': 'upload-key-1'},
                sessionToken,
                csrfToken,
            },
            {HONO: handoff.fetcher},
        )
        expect(created.status).toBe(202)
        const createdBody = (await created.json()) as {job: {id: string; state: string; kind: string}; statusUrl: string}
        expect(createdBody.job.state).toBe('waiting')
        expect(createdBody.job.kind).toBe('character-profile')
        expect(handoff.requests).toHaveLength(1)
        expect(handoff.requests[0]?.url).toBe('https://myoc-backend/api/internal/image-queue/upload')
        expect(handoff.requests[0]?.init).toMatchObject({
            method: 'POST',
            headers: {'content-type': 'application/json'},
        })
        expect(JSON.parse(String(handoff.requests[0]?.init?.body))).toMatchObject({
            outboxId: expect.any(String),
            message: {
                version: 1,
                kind: 'upload',
                taskId: expect.any(String),
                runId: expect.any(String),
            },
        })

        const status = await call(getImageUpload, {
            path: createdBody.statusUrl,
            params: {jobId: createdBody.job.id},
            sessionToken,
        })
        expect(status.status).toBe(200)
        const etag = status.headers.get('etag')
        expect(etag).toMatch(/^W\/"[0-9a-f]+"$/)
        expect(status.headers.get('Content-Security-Policy')).toContain("default-src 'none'")
        await expect(status.json()).resolves.toMatchObject({
            job: {id: createdBody.job.id, state: 'waiting'},
            statusUrl: createdBody.statusUrl,
        })

        const cached = await call(getImageUpload, {
            path: createdBody.statusUrl,
            params: {jobId: createdBody.job.id},
            headers: {'if-none-match': etag ?? ''},
            sessionToken,
        })
        expect(cached.status).toBe(304)
        expect(cached.headers.get('etag')).toBe(etag)

        const batch = await call(getImageUploadBatch, {
            path: '/api/image-upload-batches/batch-1',
            params: {batchId: 'batch-1'},
            sessionToken,
        })
        expect(batch.status).toBe(200)
        await expect(batch.json()).resolves.toMatchObject({jobs: [{id: createdBody.job.id}]})

        const retryMissing = await call(retryImageUpload, {
            method: 'POST',
            path: '/api/image-uploads/missing/retry',
            params: {jobId: 'missing'},
            headers: {'idempotency-key': 'retry-missing-key'},
            sessionToken,
            csrfToken,
        })
        expect(retryMissing.status).toBe(404)

        const canceled = await call(cancelImageUpload, {
            method: 'DELETE',
            path: createdBody.statusUrl,
            params: {jobId: createdBody.job.id},
            sessionToken,
            csrfToken,
        })
        expect(canceled.status).toBe(200)
        await expect(canceled.json()).resolves.toMatchObject({job: {state: 'canceled'}})
    })

    it('delegates retry to the backend when an image upload failure report is pending', async () => {
        const csrfToken = await seedOwner()
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner'})
        const form = new FormData()
        form.set('kind', 'character-profile')
        form.set('targetId', 'char-1')
        form.set('batchId', 'batch-pending')
        form.set('source', createPngFile(512, 512))
        const created = await call(createImageUpload, {
            method: 'POST',
            path: '/api/image-uploads',
            body: form,
            headers: {'idempotency-key': 'upload-key-pending'},
            sessionToken,
            csrfToken,
        })
        expect(created.status).toBe(202)
        const createdBody = (await created.json()) as {job: {id: string}}
        await db
            .prepare(
                "UPDATE image_upload_jobs SET state = 'failed', error_code = 'processor_failed', error_message = 'Failed' WHERE id = ?",
            )
            .bind(createdBody.job.id)
            .run()
        await db
            .prepare(
                `UPDATE image_processing_tasks
                 SET state = 'failed', failure_event_id = run_id, error_code = 'processor_failed',
                     error_message = 'Failed', failure_reported_at = NULL
                 WHERE job_id = ?`,
            )
            .bind(createdBody.job.id)
            .run()

        const backendFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            expect(String(input)).toBe(`https://example.test/api/image-uploads/${createdBody.job.id}/retry`)
            expect(init?.method).toBe('POST')
            const headers = new Headers(init?.headers)
            expect(headers.get('cookie')).toBe(`myoc_session=${sessionToken}`)
            expect(headers.get('idempotency-key')).toBe('retry-pending-key')
            expect(headers.get('x-csrf-token')).toBe(csrfToken)
            return Response.json(
                {
                    job: {
                        id: createdBody.job.id,
                        batchId: 'batch-pending',
                        state: 'waiting',
                        kind: 'character-profile',
                        result: null,
                        error: null,
                        createdAt: '2026-12-23T00:00:00.000Z',
                        updatedAt: '2026-12-23T00:00:00.000Z',
                    },
                    statusUrl: `/api/image-uploads/${createdBody.job.id}`,
                },
                {status: 202},
            )
        })

        const retried = await call(
            retryImageUpload,
            {
                method: 'POST',
                path: `/api/image-uploads/${createdBody.job.id}/retry`,
                params: {jobId: createdBody.job.id},
                body: `csrfToken=${encodeURIComponent(csrfToken)}`,
                headers: {
                    'content-type': 'application/x-www-form-urlencoded',
                    'idempotency-key': 'retry-pending-key',
                },
                sessionToken,
            },
            {HONO: {fetch: backendFetch}},
        )

        expect(retried.status).toBe(202)
        expect(backendFetch).toHaveBeenCalledOnce()
        await expect(retried.json()).resolves.toMatchObject({job: {id: createdBody.job.id, state: 'waiting'}})
    })

    it('delegates retries to the backend before charging the Web upload rate limiter', async () => {
        const csrfToken = await seedOwner()
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner'})
        const form = new FormData()
        form.set('kind', 'character-profile')
        form.set('targetId', 'char-1')
        form.set('batchId', 'batch-delegate')
        form.set('source', createPngFile(512, 512))
        const created = await call(createImageUpload, {
            method: 'POST',
            path: '/api/image-uploads',
            body: form,
            headers: {'idempotency-key': 'upload-key-delegate'},
            sessionToken,
            csrfToken,
        })
        expect(created.status).toBe(202)
        const createdBody = (await created.json()) as {job: {id: string}}
        await db
            .prepare(
                "UPDATE image_upload_jobs SET state = 'failed', error_code = 'processor_failed', error_message = 'Failed' WHERE id = ?",
            )
            .bind(createdBody.job.id)
            .run()

        const networkLimiter = {limit: vi.fn(async () => ({success: false}))}
        const accountLimiter = {limit: vi.fn(async () => ({success: false}))}
        const backendFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            expect(String(input)).toBe(`https://example.test/api/image-uploads/${createdBody.job.id}/retry`)
            expect(init?.method).toBe('POST')
            const headers = new Headers(init?.headers)
            expect(headers.get('x-csrf-token')).toBe(csrfToken)
            return Response.json({job: {id: createdBody.job.id, state: 'waiting'}}, {status: 202})
        })

        const retried = await call(
            retryImageUpload,
            {
                method: 'POST',
                path: `/api/image-uploads/${createdBody.job.id}/retry`,
                params: {jobId: createdBody.job.id},
                headers: {'idempotency-key': 'retry-delegate-key'},
                sessionToken,
                csrfToken,
            },
            {
                HONO: {fetch: backendFetch},
                IMAGE_UPLOAD_NETWORK_RATE_LIMITER: networkLimiter,
                IMAGE_UPLOAD_ACCOUNT_RATE_LIMITER: accountLimiter,
            },
        )

        expect(retried.status).toBe(202)
        expect(backendFetch).toHaveBeenCalledOnce()
        expect(networkLimiter.limit).not.toHaveBeenCalled()
        expect(accountLimiter.limit).not.toHaveBeenCalled()
    })

    it('retries a failed image upload locally when no backend binding is available', async () => {
        const csrfToken = await seedOwner()
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner'})
        const form = new FormData()
        form.set('kind', 'character-profile')
        form.set('targetId', 'char-1')
        form.set('batchId', 'batch-local')
        form.set('source', createPngFile(512, 512))
        const created = await call(createImageUpload, {
            method: 'POST',
            path: '/api/image-uploads',
            body: form,
            headers: {'idempotency-key': 'upload-key-local'},
            sessionToken,
            csrfToken,
        })
        expect(created.status).toBe(202)
        const createdBody = (await created.json()) as {job: {id: string}}
        await db
            .prepare(
                "UPDATE image_upload_jobs SET state = 'failed', error_code = 'processor_failed', error_message = 'Failed' WHERE id = ?",
            )
            .bind(createdBody.job.id)
            .run()
        await db
            .prepare(
                `UPDATE image_processing_tasks
                 SET state = 'failed', failure_event_id = run_id, failure_reported_at = CURRENT_TIMESTAMP
                 WHERE job_id = ?`,
            )
            .bind(createdBody.job.id)
            .run()

        const retried = await call(
            retryImageUpload,
            {
                method: 'POST',
                path: `/api/image-uploads/${createdBody.job.id}/retry`,
                params: {jobId: createdBody.job.id},
                headers: {'idempotency-key': 'retry-local-key'},
                sessionToken,
                csrfToken,
            },
            {HONO: undefined, IMAGE_PROCESSING_DLQ: undefined},
        )

        expect(retried.status).toBe(202)
        await expect(retried.json()).resolves.toMatchObject({job: {id: createdBody.job.id, state: 'waiting'}})
    })

    it('protects image upload jobs from other users', async () => {
        const csrfToken = await seedOwner()
        await seedAuthenticatedUser({id: 'other', username: 'other'}, 'other-session')

        const form = new FormData()
        form.set('kind', 'character-profile')
        form.set('targetId', 'char-1')
        form.set('source', createPngFile(512, 512))
        await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner'})

        const created = await call(createImageUpload, {
            method: 'POST',
            path: '/api/image-uploads',
            body: form,
            headers: {'idempotency-key': 'upload-key-other'},
            sessionToken,
            csrfToken,
        })
        expect(created.status).toBe(202)
        const createdBody = (await created.json()) as {job: {id: string}; statusUrl: string}

        const foreignStatus = await call(getImageUpload, {
            path: createdBody.statusUrl,
            params: {jobId: createdBody.job.id},
            sessionToken: 'other-session',
        })
        expect(foreignStatus.status).toBe(404)

        const foreignCancel = await call(cancelImageUpload, {
            method: 'DELETE',
            path: createdBody.statusUrl,
            params: {jobId: createdBody.job.id},
            sessionToken: 'other-session',
            csrfToken: await createCsrfToken('other-session'),
        })
        expect(foreignCancel.status).toBe(404)
    })
})
