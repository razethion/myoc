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

function createHandoff() {
    const requests: Array<{url: string; init?: RequestInit}> = []
    const fetcher = {
        fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            requests.push({url: String(input), init})
            return Response.json({ok: true}, {status: 202})
        }),
    }
    return {fetcher, requests}
}

function createMockPreviewContainer() {
    const fetch = vi.fn(
        async () => new Response(createAvifBytes(512, 512) as unknown as BodyInit, {headers: {'content-type': 'image/avif'}}),
    )
    const namespace = {
        idFromName: () => 'preview-container-id',
        get: () => ({fetch}),
    }
    return namespace as unknown as DurableObjectNamespace
}

function testEnv(overrides: Record<string, unknown> = {}) {
    return {
        ...env,
        DB: db,
        MEDIA_BUCKET: createMockR2Bucket(),
        MEDIA_PUBLIC_BASE_URL: mediaBaseUrl,
        MYOC_DOCKER_SHARP_CONTAINER: createMockPreviewContainer(),
        PREVIEW_PROCESSOR_TOKEN: 'preview-token',
        IMAGE_UPLOAD_ASYNC_ENABLED: 'true',
        HONO: {fetch: vi.fn(async () => Response.json({ok: true}, {status: 202}))},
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

    it('creates characters with a profile image using the web Worker container and R2 bindings', async () => {
        const csrfToken = await seedOwner()
        const mediaBucket = createMockR2Bucket()
        const bindings = {MEDIA_BUCKET: mediaBucket}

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
        const handoff = createHandoff()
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
            headers: {authorization: 'Bearer preview-token', 'content-type': 'application/json'},
        })
        expect(JSON.parse(String(handoff.requests[0]?.init?.body))).toMatchObject({
            version: 1,
            kind: 'upload',
            taskId: expect.any(String),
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
