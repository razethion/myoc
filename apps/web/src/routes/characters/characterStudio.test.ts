/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {createCsrfToken} from '@myoc/server/session'
import {render} from 'svelte/server'
import {describe, expect, it, vi} from 'vitest'
import {
    queryOne,
    seedAuthenticatedUser,
    seedCharacter,
    seedFolder,
    seedMedia,
    seedUser,
    useTestDatabase,
} from '../../../../backend/src/test/d1'
import {POST as createCharacter} from '../api/characters/+server'
import {POST as completeChunkedMedia} from '../api/characters/[id]/media/chunked/complete/+server'
import {POST as createJob} from '../api/image-uploads/+server'
import {DELETE as deleteJob, GET as getJob} from '../api/image-uploads/[jobId]/+server'
import {POST as retryJob} from '../api/image-uploads/[jobId]/retry/+server'
import {load as loadSettings} from '../edit/[characterId]/+page.server'
import SettingsPage from '../edit/[characterId]/+page.svelte'
import {load as loadHeightChart} from '../edit/[characterId]/height-chart/+page.server'
import HeightChartPage from '../edit/[characterId]/height-chart/+page.svelte'
import {load as loadCharacters} from './+page.server'
import Page from './+page.svelte'

useTestDatabase()

function createAvifBytes(width: number, height: number): Uint8Array {
    const bytes = new Uint8Array(48)
    const view = new DataView(bytes.buffer)
    view.setUint32(0, 48)
    bytes.set([0x6d, 0x65, 0x74, 0x61], 4)
    view.setUint32(8, 0)
    view.setUint32(12, 36)
    bytes.set([0x69, 0x70, 0x72, 0x70], 16)
    view.setUint32(20, 28)
    bytes.set([0x69, 0x70, 0x63, 0x6f], 24)
    view.setUint32(28, 20)
    bytes.set([0x69, 0x73, 0x70, 0x65], 32)
    view.setUint32(36, 0)
    view.setUint32(40, width)
    view.setUint32(44, height)
    return bytes
}

function createPngBytes(width: number, height: number): Uint8Array {
    const bytes = new Uint8Array(33)
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
    const view = new DataView(bytes.buffer)
    view.setUint32(8, 13)
    bytes.set([0x49, 0x48, 0x44, 0x52], 12)
    view.setUint32(16, width)
    view.setUint32(20, height)
    bytes.set([0x08, 0x06, 0, 0, 0], 24)
    return bytes
}

function createPngFile(width = 512, height = 512, type = 'image/png', name = 'image.png'): File {
    const bytes = createPngBytes(width, height)
    return new File([bytes as unknown as BlobPart], name, {type})
}

function createPngDataUrl(width = 512, height = 512): string {
    let binary = ''
    for (const byte of createPngBytes(width, height)) {
        binary += String.fromCharCode(byte)
    }
    return `data:image/png;base64,${btoa(binary)}`
}

function createMockR2Bucket(): R2Bucket & {put: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn>} {
    return {
        put: vi.fn(async () => undefined),
        get: vi.fn(async () => null),
        delete: vi.fn(async () => undefined),
    } as unknown as R2Bucket & {put: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn>}
}

function createMockRateLimit(success = true) {
    return {limit: vi.fn(async () => ({success}))}
}

function createAllowingImageUploadRateLimits() {
    return {
        IMAGE_UPLOAD_NETWORK_RATE_LIMITER: createMockRateLimit(),
        IMAGE_UPLOAD_ACCOUNT_RATE_LIMITER: createMockRateLimit(),
    }
}

function asResponse(value: unknown): Response {
    return value as Response
}

const mediaBaseUrl = 'https://media.test'
const sessionToken = 'character-studio-session'

function fakeContainer(
    responses: Response | Response[] = new Response(createAvifBytes(512, 512) as unknown as BodyInit, {
        headers: {'content-type': 'image/avif'},
    }),
) {
    const sequence = Array.isArray(responses) ? responses : [responses]
    let index = 0
    const fetch = vi.fn(async () => {
        const response = sequence[Math.min(index, sequence.length - 1)]
        index += 1
        return response?.clone() ?? new Response(null, {status: 500})
    })
    const namespace = {
        idFromName: vi.fn((name: string) => name),
        get: vi.fn(() => ({fetch})),
    }
    return namespace
}

function createQueue() {
    return {send: vi.fn(async () => undefined)} as unknown as Queue
}

function studioEnv(overrides: Record<string, unknown> = {}) {
    return {
        ...env,
        MEDIA_BUCKET: createMockR2Bucket(),
        MEDIA_PUBLIC_BASE_URL: mediaBaseUrl,
        MYOC_DOCKER_SHARP_CONTAINER: fakeContainer(),
        PREVIEW_PROCESSOR_TOKEN: 'preview-token',
        IMAGE_PROCESSING_QUEUE: createQueue(),
        IMAGE_UPLOAD_ASYNC_ENABLED: 'false',
        ...createAllowingImageUploadRateLimits(),
        ...overrides,
    }
}

function cookiesFor(token?: string) {
    const values: Record<string, string> = {}
    if (token) values.myoc_session = token
    return {
        get: (name: string) => values[name],
        set: (name: string, value: string) => {
            values[name] = value
        },
    }
}

function eventFor(path: string, token?: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    if (token) headers.set('cookie', `myoc_session=${token}`)
    return {
        cookies: cookiesFor(token),
        params: {},
        request: new Request(`https://example.test${path}`, {...init, headers}),
        url: new URL(path, 'https://example.test'),
    }
}

async function seedStudioUser(): Promise<void> {
    await seedAuthenticatedUser({id: 'studio-user', username: 'studio'}, sessionToken)
    await seedFolder({id: 'folder-featured', name: 'Featured', userId: 'studio-user', sortOrder: 0})
    await seedCharacter({
        id: 'char-one',
        userId: 'studio-user',
        name: 'Vyn',
        profileImageKey: 'vyn-profile',
        folderId: 'folder-featured',
        sortOrder: 0,
    })
    await seedMedia({
        id: 'media-one',
        userId: 'studio-user',
        characterId: 'char-one',
        sfwImageKey: 'sfw-key',
        sfwPreviewImageKey: 'sfw-preview',
        sfwPreviewContentType: 'image/avif',
        sfwArtist: 'Artist',
        createdAt: '2026-09-01 10:00:00',
        updatedAt: '2026-09-01 10:00:00',
    })
}

describe('character studio pages', () => {
    it('redirects guests to login', async () => {
        await expect(withEnv(studioEnv(), () => loadCharacters(eventFor('/characters') as never))).rejects.toMatchObject({
            location: '/login',
            status: 302,
        })
        await expect(
            withEnv(studioEnv(), () => loadSettings({...eventFor('/edit/char-one'), params: {characterId: 'char-one'}} as never)),
        ).rejects.toMatchObject({location: '/login', status: 302})
        await expect(
            withEnv(studioEnv(), () =>
                loadHeightChart({...eventFor('/edit/char-one/height-chart'), params: {characterId: 'char-one'}} as never),
            ),
        ).rejects.toMatchObject({location: '/login', status: 302})
    })

    it('loads and renders the character studio with folder and profile image urls', async () => {
        await seedStudioUser()

        const data = (await withEnv(studioEnv(), () => loadCharacters(eventFor('/characters', sessionToken) as never))) as Record<
            string,
            unknown
        >

        expect(data).toMatchObject({
            uploadedImageCount: 1,
            folders: [
                expect.objectContaining({
                    id: 'folder-featured',
                    folderImageUrl: null,
                    name: 'Featured',
                }),
            ],
            characters: [
                expect.objectContaining({
                    id: 'char-one',
                    name: 'Vyn',
                    profileImageUrl: `${mediaBaseUrl}/characters/studio-user/char-one/profile/vyn-profile.webp`,
                }),
            ],
        })
        const {body} = render(Page, {props: {data: data as never}})
        expect(body).toContain('Character Studio.')
        expect(body).toContain('1 character')
        expect(body).toContain('1 folder')
        expect(body).toContain('data-profile-dropzone')
    })

    it('loads and renders the character editor with gallery media urls', async () => {
        await seedStudioUser()

        const data = (await withEnv(studioEnv(), () =>
            loadSettings({...eventFor('/edit/char-one', sessionToken), params: {characterId: 'char-one'}} as never),
        )) as Record<string, unknown>

        expect(data).toMatchObject({
            character: {id: 'char-one', name: 'Vyn'},
            characterViewUrl: '/u/studio/Vyn',
            profileImageUrl: `${mediaBaseUrl}/characters/studio-user/char-one/profile/vyn-profile.webp`,
            galleryTabs: [expect.objectContaining({rows: [expect.objectContaining({mediaIds: ['media-one']})]})],
        })
        const {body} = render(SettingsPage, {props: {data: data as never}})
        expect(body).toContain('data-character-view-link')
        expect(body).toContain('href="/u/studio/Vyn"')
        expect(body).toContain('Vyn')
    })

    it('loads and renders the height chart editor for the owner', async () => {
        await seedStudioUser()
        const db = env.DB
        if (!db) throw new Error('Expected test database')
        await db
            .prepare(`UPDATE characters SET height_chart_json = ? WHERE id = 'char-one'`)
            .bind(
                JSON.stringify({
                    version: 1,
                    height: {meters: 1.8},
                    image: null,
                    calibration: {headYPercent: 4, footYPercent: 96, footIsVirtual: false, nameTagXPercent: 50},
                }),
            )
            .run()

        const data = (await withEnv(studioEnv(), () =>
            loadHeightChart({...eventFor('/edit/char-one/height-chart', sessionToken), params: {characterId: 'char-one'}} as never),
        )) as Record<string, unknown>

        expect(data).toMatchObject({
            character: {name: 'Vyn', heightChart: {height: {meters: 1.8}}},
        })
        const {body} = render(HeightChartPage, {props: {data: data as never}})
        expect(body).toContain('Height Chart Editor')
        expect(body).toContain('Vyn')
    })

    it('returns 404 for a character the user does not own', async () => {
        await seedStudioUser()
        await seedUser({id: 'other-user', username: 'other'})
        await seedCharacter({id: 'other-character', userId: 'other-user', name: 'Foreign', profileImageKey: 'foreign-profile'})

        await expect(
            withEnv(studioEnv(), () =>
                loadSettings({...eventFor('/edit/other-character', sessionToken), params: {characterId: 'other-character'}} as never),
            ),
        ).rejects.toMatchObject({status: 404})
        await expect(
            withEnv(studioEnv(), () =>
                loadHeightChart({
                    ...eventFor('/edit/other-character/height-chart', sessionToken),
                    params: {characterId: 'other-character'},
                } as never),
            ),
        ).rejects.toMatchObject({status: 404})
    })

    it('returns 404 for a missing character', async () => {
        await seedStudioUser()

        await expect(
            withEnv(studioEnv(), () =>
                loadSettings({...eventFor('/edit/missing', sessionToken), params: {characterId: 'missing-character'}} as never),
            ),
        ).rejects.toMatchObject({status: 404})
        await expect(
            withEnv(studioEnv(), () =>
                loadHeightChart({
                    ...eventFor('/edit/missing/height-chart', sessionToken),
                    params: {characterId: 'missing-character'},
                } as never),
            ),
        ).rejects.toMatchObject({status: 404})
    })
})

describe('SvelteKit character and image upload APIs', () => {
    it('creates a character with a profile image and private owner checks', async () => {
        await seedAuthenticatedUser({id: 'studio-user', username: 'studio'}, sessionToken)
        const csrfToken = await createCsrfToken(sessionToken)
        const mediaBucket = createMockR2Bucket()
        const bindings = studioEnv({MEDIA_BUCKET: mediaBucket})

        const response = await withEnv(bindings, () =>
            createCharacter(
                eventFor('/api/characters', sessionToken, {
                    body: JSON.stringify({name: 'Nova', profileImageData: createPngDataUrl(512, 512)}),
                    headers: {'content-type': 'application/json', 'x-csrf-token': csrfToken},
                    method: 'POST',
                }) as never,
            ),
        )

        expect(asResponse(response).status).toBe(201)
        const body = (await asResponse(response).json()) as {character: {id: string; profileImageUrl: string}}
        expect(body.character.profileImageUrl).toContain(`/characters/studio-user/${body.character.id}/profile/`)
        expect(mediaBucket.put).toHaveBeenCalledWith(
            expect.stringContaining(`thumbnail-originals/characters/studio-user/${body.character.id}/profile/`),
            expect.any(Uint8Array),
            expect.anything(),
        )
    })

    it('rejects an invalid CSRF token on unsafe character requests', async () => {
        await seedAuthenticatedUser({id: 'studio-user', username: 'studio'}, sessionToken)

        const response = await withEnv(studioEnv(), () =>
            createCharacter(
                eventFor('/api/characters', sessionToken, {
                    body: JSON.stringify({name: 'Nova'}),
                    headers: {'content-type': 'application/json'},
                    method: 'POST',
                }) as never,
            ),
        )

        expect(asResponse(response).status).toBe(403)
        await expect(asResponse(response).json()).resolves.toEqual({error: 'Invalid CSRF token'})
    })

    it('creates, reads, caches, and cancels an image upload job through SvelteKit routes', async () => {
        await seedAuthenticatedUser({id: 'studio-user', username: 'studio'}, sessionToken)
        const csrfToken = await createCsrfToken(sessionToken)
        await seedCharacter({id: 'char-one', userId: 'studio-user', name: 'Vyn', profileImageKey: 'vyn-profile'})
        const bindings = studioEnv({IMAGE_UPLOAD_ACCOUNT_RATE_LIMITER: createMockRateLimit(false)})
        function uploadForm() {
            const form = new FormData()
            form.set('kind', 'character-profile')
            form.set('targetId', 'char-one')
            form.set('source', createPngFile(512, 512, 'image/png', 'profile.png'))
            return form
        }

        const limited = await withEnv(bindings, () =>
            createJob(
                eventFor('/api/image-uploads', sessionToken, {
                    body: uploadForm(),
                    headers: {'idempotency-key': 'studio-upload-key', 'x-csrf-token': csrfToken},
                    method: 'POST',
                }) as never,
            ),
        )
        expect(asResponse(limited).status).toBe(429)
        expect(asResponse(limited).headers.get('retry-after')).toBe('60')

        const allowing = studioEnv()
        const created = await withEnv(allowing, () =>
            createJob(
                eventFor('/api/image-uploads', sessionToken, {
                    body: uploadForm(),
                    headers: {'idempotency-key': 'studio-upload-key', 'x-csrf-token': csrfToken},
                    method: 'POST',
                }) as never,
            ),
        )
        expect(asResponse(created).status).toBe(202)
        const createdBody = (await asResponse(created).json()) as {job: {id: string}; statusUrl: string}
        expect(createdBody.statusUrl).toBe(`/api/image-uploads/${createdBody.job.id}`)

        const status = await withEnv(allowing, () =>
            getJob({
                ...eventFor(`/api/image-uploads/${createdBody.job.id}`, sessionToken),
                params: {jobId: createdBody.job.id},
            } as never),
        )
        expect(asResponse(status).status).toBe(200)
        const etag = asResponse(status).headers.get('etag')
        expect(etag).toMatch(/^W\/"[0-9a-f]+"$/)

        const cached = await withEnv(allowing, () =>
            getJob({
                ...eventFor(`/api/image-uploads/${createdBody.job.id}`, sessionToken, {headers: {'if-none-match': etag ?? ''}}),
                params: {jobId: createdBody.job.id},
            } as never),
        )
        expect(asResponse(cached).status).toBe(304)

        const canceled = await withEnv(allowing, () =>
            deleteJob({
                ...eventFor(`/api/image-uploads/${createdBody.job.id}`, sessionToken, {
                    headers: {'x-csrf-token': csrfToken},
                    method: 'DELETE',
                }),
                params: {jobId: createdBody.job.id},
            } as never),
        )
        expect(asResponse(canceled).status).toBe(200)
        await expect(asResponse(canceled).json()).resolves.toMatchObject({job: {state: 'canceled'}})
    })

    it('forwards queue-owning upload routes to the backend service binding', async () => {
        const requests: Array<{
            url: string
            init: RequestInit & {duplex?: 'half'}
            headers: Headers
            body: Uint8Array | null
        }> = []
        const backend = {
            fetch: vi.fn(async (url: RequestInfo | URL, init?: RequestInit & {duplex?: 'half'}) => {
                let body: Uint8Array | null = null
                if (init?.body) {
                    const response = new Response(init.body as BodyInit)
                    body = new Uint8Array(await response.arrayBuffer())
                }
                requests.push({url: String(url), init: init ?? {}, headers: new Headers(init?.headers), body})
                return new Response(JSON.stringify({ok: true}), {status: 202, headers: {'content-type': 'application/json'}})
            }),
        }
        const bindings = studioEnv({HONO: backend})
        const createBody = 'proxy-create-body'
        const createResponse = await withEnv(bindings, () =>
            createJob(
                eventFor('/api/image-uploads', sessionToken, {
                    body: createBody,
                    headers: {
                        'content-type': 'multipart/form-data; boundary=test',
                        'idempotency-key': 'studio-upload-key',
                        'x-csrf-token': 'csrf',
                    },
                    method: 'POST',
                }) as never,
            ),
        )
        expect(asResponse(createResponse).status).toBe(202)
        expect(requests[0]).toMatchObject({
            url: 'https://example.test/api/image-uploads',
            init: {method: 'POST', duplex: 'half'},
        })
        expect(requests[0]?.headers.get('cookie')).toBe(`myoc_session=${sessionToken}`)
        expect(requests[0]?.headers.get('x-csrf-token')).toBe('csrf')
        expect(requests[0]?.headers.get('idempotency-key')).toBe('studio-upload-key')
        expect(requests[0]?.headers.get('content-type')).toBe('multipart/form-data; boundary=test')
        expect(new TextDecoder().decode(requests[0]?.body ?? new Uint8Array())).toBe(createBody)

        const retryResponse = await withEnv(bindings, () =>
            retryJob({
                ...eventFor('/api/image-uploads/job-1/retry', sessionToken, {
                    headers: {'idempotency-key': 'retry-key', 'x-csrf-token': 'csrf'},
                    method: 'POST',
                }),
                params: {jobId: 'job-1'},
            } as never),
        )
        expect(asResponse(retryResponse).status).toBe(202)
        expect(requests[1]).toMatchObject({
            url: 'https://example.test/api/image-uploads/job-1/retry',
            init: {method: 'POST'},
        })
        expect(requests[1]?.headers.get('cookie')).toBe(`myoc_session=${sessionToken}`)
        expect(requests[1]?.headers.get('x-csrf-token')).toBe('csrf')
        expect(requests[1]?.headers.get('idempotency-key')).toBe('retry-key')
        expect(requests[1]?.init.body).toBeUndefined()
        expect(requests[1]?.init.duplex).toBeUndefined()
        expect(requests[1]?.body).toBeNull()

        const completeBody = JSON.stringify({mediaId: 'media-1', sfwUpload: {uploadId: 'upload-1', imageKey: 'key-1'}})
        const completeResponse = await withEnv(bindings, () =>
            completeChunkedMedia({
                ...eventFor('/api/characters/char-one/media/chunked/complete', sessionToken, {
                    body: completeBody,
                    headers: {'content-type': 'application/json', 'idempotency-key': 'complete-key', 'x-csrf-token': 'csrf'},
                    method: 'POST',
                }),
                params: {id: 'char-one'},
            } as never),
        )
        expect(asResponse(completeResponse).status).toBe(202)
        expect(requests[2]).toMatchObject({
            url: 'https://example.test/api/characters/char-one/media/chunked/complete',
            init: {method: 'POST', duplex: 'half'},
        })
        expect(requests[2]?.headers.get('cookie')).toBe(`myoc_session=${sessionToken}`)
        expect(requests[2]?.headers.get('x-csrf-token')).toBe('csrf')
        expect(requests[2]?.headers.get('idempotency-key')).toBe('complete-key')
        expect(requests[2]?.headers.get('content-type')).toBe('application/json')
        expect(new TextDecoder().decode(requests[2]?.body ?? new Uint8Array())).toBe(completeBody)
    })

    it('handles queue-owning upload routes locally when no backend binding is present', async () => {
        await seedAuthenticatedUser({id: 'studio-user', username: 'studio'}, sessionToken)
        await seedCharacter({id: 'char-one', userId: 'studio-user', name: 'Vyn', profileImageKey: 'vyn-profile'})
        const csrfToken = await createCsrfToken(sessionToken)
        const bindings = studioEnv()

        const retryResponse = await withEnv(bindings, () =>
            retryJob({
                ...eventFor('/api/image-uploads/missing/retry', sessionToken, {
                    headers: {'idempotency-key': 'retry-key', 'x-csrf-token': csrfToken},
                    method: 'POST',
                }),
                params: {jobId: 'missing'},
            } as never),
        )
        expect(asResponse(retryResponse).status).toBe(404)
        await expect(asResponse(retryResponse).json()).resolves.toEqual({error: 'Image upload not found'})

        const completeResponse = await withEnv(bindings, () =>
            completeChunkedMedia({
                ...eventFor('/api/characters/char-one/media/chunked/complete', sessionToken, {
                    body: JSON.stringify({mediaId: 'media-1'}),
                    headers: {'content-type': 'application/json', 'x-csrf-token': csrfToken},
                    method: 'POST',
                }),
                params: {id: 'char-one'},
            } as never),
        )
        expect(asResponse(completeResponse).status).toBe(400)
        await expect(asResponse(completeResponse).json()).resolves.toEqual({error: 'At least one image is required'})
    })

    it('saves a height chart and stores its preview key in the character row', async () => {
        await seedAuthenticatedUser({id: 'studio-user', username: 'studio'}, sessionToken)
        await seedCharacter({id: 'char-one', userId: 'studio-user', name: 'Vyn', profileImageKey: 'vyn-profile'})
        const csrfToken = await createCsrfToken(sessionToken)
        const bindings = studioEnv({
            MYOC_DOCKER_SHARP_CONTAINER: fakeContainer(
                new Response(createAvifBytes(400, 900) as unknown as BodyInit, {headers: {'content-type': 'image/avif'}}),
            ),
        })
        const form = new FormData()
        form.set(
            'heightChartJson',
            JSON.stringify({
                version: 1,
                height: {meters: 1.8},
                image: null,
                calibration: {headYPercent: 5, footYPercent: 95, footIsVirtual: false, nameTagXPercent: 50},
            }),
        )
        form.set('heightChartImage', createPngFile(400, 900, 'image/png', 'chart.png'))

        const response = await withEnv(bindings, async () => {
            const {PUT} = await import('../api/characters/[id]/height-chart/+server')
            return asResponse(
                await PUT({
                    ...eventFor('/api/characters/char-one/height-chart', sessionToken, {
                        body: form,
                        headers: {'x-csrf-token': csrfToken},
                        method: 'PUT',
                    }),
                    params: {id: 'char-one'},
                } as never),
            )
        })

        expect(asResponse(response).status).toBe(200)
        const body = (await asResponse(response).json()) as {heightChart: {image: {key: string; url: string}}}
        expect(body.heightChart.image.url).toContain('/characters/studio-user/char-one/height-chart/')
        const row = await queryOne<{height_chart_json: string}>('SELECT height_chart_json FROM characters WHERE id = ?', ['char-one'])
        expect(JSON.parse(row?.height_chart_json ?? '{}')).toMatchObject({image: {key: body.heightChart.image.key}})
    })
})
