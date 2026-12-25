import {describe, expect, it, vi} from 'vitest'
import {countRows, queryAll, queryOne, seedCharacter, seedFolder, seedUser, useTestDatabase, withFailingTrigger} from '../../test/d1'
import {createAvifBytes, createPngFile, createWebpBytes} from '../../test/imageFixtures'
import {createMockKVNamespace} from '../../test/mockKV'
import {createMockR2Bucket} from '../../test/mockR2'
import type {Bindings} from '../../types/bindings'
import type {ImageProcessingFailureMessage, ImageUploadProcessingMessage} from '../../types/imageProcessing'
import {
    cancelImageUploadJob,
    consumeImageUploadProcessingMessage,
    createGalleryImageUploadJob,
    createSquareImageUploadJob,
    getImageUploadBatchStatus,
    getImageUploadStatus,
    ImageUploadConflictError,
    ImageUploadValidationError,
    reconcileImageUploads,
    retryImageUploadJob,
} from './imageUploadJobs'
import {cleanupStaleR2Media} from './r2Cleanup'
import {thumbnailOriginalObjectKey} from './thumbnailSources'
import {characterMediaImageObjectKey} from './url'

const db = useTestDatabase()
const now = new Date('2026-09-04T12:00:00Z')

type QueuedMessage = {body: ImageUploadProcessingMessage}

function createQueue<T = ImageUploadProcessingMessage>() {
    const messages: Array<{body: T}> = []
    const queue = {
        send: vi.fn(async (body: T) => {
            messages.push({body})
        }),
    }
    return {messages, queue: queue as unknown as Queue<T>}
}

function createContainer(handler: (request: Request) => Response | Promise<Response>) {
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = input instanceof Request ? input : new Request(input, init)
        return handler(request)
    })
    return {
        fetch,
        namespace: {
            idFromName: vi.fn((name: string) => name),
            get: vi.fn(() => ({fetch})),
        } as unknown as DurableObjectNamespace,
    }
}

function galleryResponse(includeBlur: boolean, width = 100, height = 80, animated = false): Response {
    const preview = createAvifBytes(width, height)
    const blur = includeBlur ? createAvifBytes(width, height) : new Uint8Array()
    const bytes = new Uint8Array(preview.byteLength + blur.byteLength)
    bytes.set(preview)
    bytes.set(blur, preview.byteLength)
    return new Response(bytes, {
        headers: {
            'x-preview-length': String(preview.byteLength),
            ...(includeBlur ? {'x-blur-length': String(blur.byteLength)} : {}),
            ...(animated ? {'x-preview-animated': 'true'} : {}),
        },
    })
}

function createEnv(
    handler: (request: Request) => Response | Promise<Response> = (request) =>
        new URL(request.url).pathname === '/images/gallery'
            ? galleryResponse(new URL(request.url).searchParams.get('blur') === '1')
            : new Response(createAvifBytes(512, 512), {headers: {'content-type': 'image/avif'}}),
) {
    const processing = createQueue()
    const deadLetter = createQueue<ImageProcessingFailureMessage>()
    const container = createContainer(handler)
    const mediaBucket = createMockR2Bucket()
    const sourceBucket = mediaBucket
    const env = {
        DB: db,
        CACHE: createMockKVNamespace(),
        IMAGE_PROCESSING_QUEUE: processing.queue,
        IMAGE_PROCESSING_DLQ: deadLetter.queue,
        MEDIA_BUCKET: mediaBucket,
        MEDIA_PUBLIC_BASE_URL: 'https://m.myoc.art',
        MYOC_DOCKER_SHARP_CONTAINER: container.namespace,
        PREVIEW_PROCESSOR_TOKEN: 'processor-token',
    } as unknown as Bindings

    return {container, deadLetter, env, lanes: [processing], mediaBucket, sourceBucket}
}

async function pngBytes(width = 512, height = 512): Promise<Uint8Array> {
    return new Uint8Array(await createPngFile(width, height).arrayBuffer())
}

function queuedMessages(lanes: Array<{messages: QueuedMessage[]}>): QueuedMessage[] {
    return lanes.flatMap((lane) => lane.messages)
}

function firstQueuedMessage(lanes: Array<{messages: QueuedMessage[]}>): QueuedMessage {
    const message = queuedMessages(lanes)[0]
    if (!message) throw new Error('Expected one queued image task')
    return message
}

function queueMessage(body: ImageUploadProcessingMessage, attempts = 1) {
    const ack = vi.fn()
    const retry = vi.fn()
    const message = {
        ack,
        attempts,
        body,
        id: crypto.randomUUID(),
        retry,
        timestamp: now,
    } as unknown as Message
    return {ack, message, retry}
}

async function consumeQueued(env: Bindings, queued: QueuedMessage, attempts = 1, at = now) {
    const message = queueMessage(queued.body, attempts)
    await consumeImageUploadProcessingMessage(message.message, queued.body, env, () => at)
    return message
}

async function createSingleGalleryJob(setup: ReturnType<typeof createEnv>, rating: 'sfw' | 'nsfw' = 'sfw') {
    const objectKey = `image-staging/${characterMediaImageObjectKey(
        'user-1',
        'character-1',
        'media-1',
        `${rating}-source`,
        rating,
        'image/png',
    )}`
    const bytes = await pngBytes(100, 80)
    await setup.sourceBucket.put(objectKey, bytes)
    const job = await createGalleryImageUploadJob(setup.env, {
        userId: 'user-1',
        characterId: 'character-1',
        mediaId: 'media-1',
        idempotencyKey: `gallery-${rating}-job`,
        sfwArtist: 'Artist A',
        nsfwArtist: 'Artist B',
        sources: [
            {
                rating,
                objectKey,
                contentType: 'image/png',
                byteSize: bytes.byteLength,
                width: 100,
                height: 80,
                displayWidth: 100,
                displayHeight: 80,
            },
        ],
        now,
    })
    return {job, queued: firstQueuedMessage(setup.lanes), sourceKey: objectKey}
}

async function seedGalleryMedia(count: number): Promise<void> {
    const insert = db.prepare(
        `INSERT INTO character_media (
             id, user_id, character_id, sfw_image_key, sfw_content_type, sfw_width, sfw_height, sfw_byte_size
         ) VALUES (?, 'user-1', 'character-1', ?, 'image/png', 100, 80, 33)`,
    )

    for (let offset = 0; offset < count; offset += 100) {
        await db.batch(
            Array.from({length: Math.min(100, count - offset)}, (_, index) => {
                const id = `existing-media-${offset + index}`
                return insert.bind(id, `${id}-sfw`)
            }),
        )
    }
}

describe('image upload jobs', () => {
    it.each(['square', 'gallery'] as const)('rejects a %s job deleted during queue dispatch', async (kind) => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        const setup = createEnv()
        vi.spyOn(setup.env.IMAGE_PROCESSING_QUEUE, 'send').mockImplementation(async () => {
            await db.prepare('DELETE FROM image_upload_jobs WHERE user_id = ?').bind('user-1').run()
            return {metadata: {metrics: {backlogCount: 0, backlogBytes: 0}}}
        })
        const create = async () =>
            kind === 'gallery'
                ? await createSingleGalleryJob(setup)
                : await createSquareImageUploadJob(setup.env, {
                      userId: 'user-1',
                      kind: 'user-profile',
                      targetId: 'user-1',
                      idempotencyKey: 'deleted-on-dispatch',
                      bytes: await pngBytes(),
                      now,
                  })
        await expect(create()).rejects.toThrow('Image upload job was not created')
        expect((await setup.mediaBucket.list()).objects).toEqual([])
        expect(await getImageUploadBatchStatus(db, 'user-1', 'missing')).toEqual([])
    })

    it.each(['uploading', 'publishing'] as const)('reports the %s job state', async (state) => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'status',
            bytes: await pngBytes(),
            now,
        })
        await db.prepare('UPDATE image_upload_jobs SET state = ? WHERE id = ?').bind(state, job.id).run()
        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: state === 'publishing' ? 'processing' : state})
    })

    it('uses the current time to reconcile expired jobs', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'expired-now',
            bytes: await pngBytes(),
            now,
        })
        await db.prepare("UPDATE image_upload_jobs SET deadline_at = '2000-01-01 00:00:00' WHERE id = ?").bind(job.id).run()
        await reconcileImageUploads(setup.env)
        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'failed', error: {code: 'deadline_exceeded'}})
    })

    it('does not process a task whose lease is revoked during its claim', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'claim-race',
            bytes: await pngBytes(),
            now,
        })
        await db
            .prepare(`CREATE TRIGGER revoke_image_claim AFTER UPDATE OF lease_id ON image_processing_tasks
            WHEN NEW.lease_id IS NOT NULL
            BEGIN UPDATE image_processing_tasks SET state = 'queued', lease_id = NULL WHERE id = NEW.id; END`)
            .run()
        try {
            const delivery = await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))
            expect(delivery.ack).toHaveBeenCalledOnce()
            expect(setup.container.fetch).not.toHaveBeenCalled()
            expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'waiting'})
        } finally {
            await db.prepare('DROP TRIGGER revoke_image_claim').run()
        }
    })

    it('fails a gallery whose source is deleted before the processor reads it', async () => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        const setup = createEnv()
        const created = await createSingleGalleryJob(setup)
        const get = setup.mediaBucket.get.bind(setup.mediaBucket)
        vi.spyOn(setup.mediaBucket, 'get').mockImplementationOnce(async (key) => {
            const source = await get(key)
            await setup.mediaBucket.delete(key)
            return source
        })
        await consumeQueued(setup.env, created.queued)
        expect(await getImageUploadStatus(db, 'user-1', created.job.id)).toMatchObject({state: 'failed'})
        expect(setup.container.fetch).not.toHaveBeenCalled()
    })

    it('replaces an existing folder image and schedules its old objects for cleanup', async () => {
        await seedUser({id: 'user-1'})
        await seedFolder({id: 'folder-1', userId: 'user-1', folderImageKey: 'old-folder'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'folder-image',
            targetId: 'folder-1',
            idempotencyKey: 'folder-replacement',
            bytes: await pngBytes(),
            now,
        })
        await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))
        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'ready'})
        const cleanup = await queryAll<{object_key: string}>('SELECT object_key FROM image_cleanup_tasks WHERE job_id = ?', [job.id], db)
        expect(cleanup.filter((row) => row.object_key.includes('old-folder'))).toHaveLength(2)
    })

    it('publishes a user profile AVIF and keeps the source for a later recipe', async () => {
        await seedUser({id: 'user-1', profilePhotoKey: 'old-photo'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'profile-upload-1',
            batchId: 'batch-1',
            bytes: await pngBytes(),
            now,
        })

        expect(job.state).toBe('waiting')
        expect(queuedMessages(setup.lanes)).toHaveLength(1)
        const delivery = await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))

        expect(delivery.ack).toHaveBeenCalledOnce()
        expect(delivery.retry).not.toHaveBeenCalled()
        const ready = await getImageUploadStatus(db, 'user-1', job.id)
        expect(ready).toMatchObject({state: 'ready', kind: 'user-profile', batchId: 'batch-1'})
        expect(ready?.result).toMatchObject({contentType: 'image/avif'})
        const user = await queryOne<{profile_photo_key: string; profile_photo_content_type: string}>(
            'SELECT profile_photo_key, profile_photo_content_type FROM users WHERE id = ?',
            ['user-1'],
            db,
        )
        expect(user?.profile_photo_key).toMatch(/^avif-/)
        expect(user?.profile_photo_content_type).toBe('image/avif')
        expect(await setup.sourceBucket.list()).toHaveProperty('objects.length', 3)
        const outputKey = (ready?.result?.objectKey as string | undefined) ?? ''
        const retained = await setup.sourceBucket.get(thumbnailOriginalObjectKey(outputKey))
        expect(retained).not.toBeNull()
        if (!retained) throw new Error('Expected a retained thumbnail source')
        expect(new Uint8Array(await retained.arrayBuffer())).toEqual(await pngBytes())
        expect(await getImageUploadBatchStatus(db, 'user-1', 'batch-1')).toHaveLength(1)

        await reconcileImageUploads(setup.env, new Date(now.getTime() + 61 * 60 * 1_000))

        expect((await setup.mediaBucket.list()).objects.map((object) => object.key).sort()).toEqual(
            [outputKey, thumbnailOriginalObjectKey(outputKey)].sort(),
        )
        const original = await setup.mediaBucket.get(thumbnailOriginalObjectKey(outputKey))
        if (!original) throw new Error('Expected the permanent thumbnail original')
        expect(new Uint8Array(await original.arrayBuffer())).toEqual(await pngBytes())
        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'ready'})
    })

    it.each([
        ['character-profile', 'character_profile', 'character-1'],
        ['folder-image', 'folder_image', 'folder-1'],
    ] as const)('publishes a %s image for an owned target', async (kind, targetType, targetId) => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        await seedFolder({id: 'folder-1', userId: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind,
            targetId,
            idempotencyKey: `upload-${kind}`,
            bytes: await pngBytes(),
            now,
        })

        await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))

        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'ready'})
        expect(await queryOne<{target_type: string}>('SELECT target_type FROM image_upload_jobs WHERE id = ?', [job.id], db)).toEqual({
            target_type: targetType,
        })
    })

    it.each([
        ['character-profile', 'character-1'],
        ['folder-image', 'folder-1'],
    ] as const)('does not publish a %s image after its target is deleted', async (kind, targetId) => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        await seedFolder({id: 'folder-1', userId: 'user-1'})
        const setup = createEnv(async () => {
            const deleteSql =
                kind === 'character-profile' ? 'DELETE FROM characters WHERE id = ?' : 'DELETE FROM character_folders WHERE id = ?'
            await db.prepare(deleteSql).bind(targetId).run()
            return new Response(createAvifBytes(512, 512), {headers: {'content-type': 'image/avif'}})
        })
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind,
            targetId,
            idempotencyKey: `deleted-${kind}`,
            bytes: await pngBytes(),
            now,
        })

        await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))

        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'waiting', result: null})
        expect(await queryAll("SELECT id FROM image_processing_tasks WHERE state = 'ready'", [], db)).toEqual([])
        expect(await queryAll('SELECT id FROM image_processing_attempts', [], db)).toEqual([])
        const cleanup = await queryAll<{bucket: string; object_key: string}>(
            'SELECT bucket, object_key FROM image_cleanup_tasks WHERE job_id = ? ORDER BY bucket',
            [job.id],
            db,
        )
        expect(cleanup).toHaveLength(2)
        const outputKey = cleanup.find((task) => task.bucket === 'media')?.object_key ?? ''
        expect(outputKey).toMatch(/\.avif$/)
        expect(cleanup).toContainEqual({bucket: 'source', object_key: thumbnailOriginalObjectKey(outputKey)})
    })

    it('returns an existing job for the same request and rejects an idempotency conflict', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const input = {
            userId: 'user-1',
            kind: 'user-profile' as const,
            targetId: 'user-1',
            idempotencyKey: 'same-key',
            bytes: await pngBytes(),
            now,
        }
        const first = await createSquareImageUploadJob(setup.env, input)

        await expect(createSquareImageUploadJob(setup.env, input)).resolves.toEqual(first)
        await expect(createSquareImageUploadJob(setup.env, {...input, kind: 'folder-image', targetId: 'folder-1'})).rejects.toBeInstanceOf(
            ImageUploadConflictError,
        )
        expect(queuedMessages(setup.lanes)).toHaveLength(1)
    })

    it('cleans up a staged square source when the D1 transaction fails', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        await expect(
            withFailingTrigger(
                {name: 'image_job_insert_failure', operation: 'INSERT', table: 'image_upload_jobs'},
                () =>
                    createSquareImageUploadJob(setup.env, {
                        userId: 'user-1',
                        kind: 'user-profile',
                        targetId: 'user-1',
                        idempotencyKey: 'failed-insert',
                        bytes: new Uint8Array(),
                        now,
                    }),
                db,
            ),
        ).rejects.toBeInstanceOf(ImageUploadValidationError)

        const bytes = await pngBytes()
        await expect(
            withFailingTrigger(
                {name: 'image_job_insert_failure', operation: 'INSERT', table: 'image_upload_jobs'},
                () =>
                    createSquareImageUploadJob(setup.env, {
                        userId: 'user-1',
                        kind: 'user-profile',
                        targetId: 'user-1',
                        idempotencyKey: 'failed-insert-valid',
                        bytes,
                        now,
                    }),
                db,
            ),
        ).rejects.toThrow()
        expect(await setup.sourceBucket.list()).toHaveProperty('objects.length', 0)
    })

    it('rejects invalid square sources and targets before it creates work', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const base = {
            userId: 'user-1',
            kind: 'user-profile' as const,
            targetId: 'user-1',
            idempotencyKey: 'invalid-upload',
            now,
        }

        await expect(createSquareImageUploadJob(setup.env, {...base, bytes: new Uint8Array()})).rejects.toBeInstanceOf(
            ImageUploadValidationError,
        )
        await expect(createSquareImageUploadJob(setup.env, {...base, bytes: await pngBytes(10, 10)})).rejects.toBeInstanceOf(
            ImageUploadValidationError,
        )
        await expect(
            createSquareImageUploadJob(setup.env, {...base, targetId: 'other-user', bytes: await pngBytes()}),
        ).rejects.toBeInstanceOf(ImageUploadValidationError)
        await expect(
            createSquareImageUploadJob(setup.env, {
                ...base,
                kind: 'character-profile',
                targetId: 'missing-character',
                bytes: await pngBytes(),
            }),
        ).rejects.toBeInstanceOf(ImageUploadValidationError)
        expect(await queryAll<{id: string}>('SELECT id FROM image_upload_jobs', [], db)).toEqual([])
    })

    it('cancels active work and makes a late Queue delivery a no-op', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'cancel-job',
            bytes: await pngBytes(),
            now,
        })

        await expect(cancelImageUploadJob(db, 'user-1', job.id, now)).resolves.toBe(true)
        await expect(cancelImageUploadJob(db, 'user-1', job.id, now)).resolves.toBe(false)
        const delivery = await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))
        expect(delivery.ack).toHaveBeenCalledOnce()
        expect(setup.container.fetch).not.toHaveBeenCalled()
        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'canceled'})
        expect(await queryAll<{bucket: string}>('SELECT bucket FROM image_cleanup_tasks', [], db)).toEqual([{bucket: 'source'}])
    })

    it('does not cancel another user upload task', async () => {
        await seedUser({id: 'user-1'})
        await seedUser({id: 'user-2'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'cross-account-cancel',
            bytes: await pngBytes(),
            now,
        })

        await expect(cancelImageUploadJob(db, 'user-2', job.id, now)).resolves.toBe(false)
        await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))

        expect(setup.container.fetch).toHaveBeenCalledOnce()
        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'ready'})
    })

    it('does not use a Sharp attempt when all containers are busy', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv(() => new Response('busy', {status: 429}))
        await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'busy-job',
            bytes: await pngBytes(),
            now,
        })

        const delivery = await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))

        expect(delivery.retry).toHaveBeenCalledWith({delaySeconds: 1})
        expect(
            await queryOne<{state: string; sharp_attempts: number}>('SELECT state, sharp_attempts FROM image_processing_tasks', [], db),
        ).toEqual({
            state: 'queued',
            sharp_attempts: 0,
        })
    })

    it('records three temporary processor failures and then completes an explicit retry run', async () => {
        await seedUser({id: 'user-1'})
        let containerCalls = 0
        const setup = createEnv(() => {
            containerCalls += 1
            return containerCalls <= 3
                ? new Response('failed', {status: 503})
                : new Response(createAvifBytes(512, 512), {headers: {'content-type': 'image/avif'}})
        })
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'failed-job',
            bytes: await pngBytes(),
            now,
        })
        const queued = firstQueuedMessage(setup.lanes)

        expect((await consumeQueued(setup.env, queued, 1)).retry).toHaveBeenCalledWith({delaySeconds: 1})
        expect((await consumeQueued(setup.env, queued, 2)).retry).toHaveBeenCalledWith({delaySeconds: 3})
        expect((await consumeQueued(setup.env, queued, 3)).ack).toHaveBeenCalledOnce()
        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({
            state: 'failed',
            error: {code: 'processor_failed'},
        })
        expect(await queryAll<{id: string}>('SELECT id FROM image_processing_attempts', [], db)).toHaveLength(3)
        expect(setup.deadLetter.messages).toEqual([
            {
                body: expect.objectContaining({
                    error: 'Image processing failed. Try again.',
                    errorCode: 'processor_failed',
                    jobId: job.id,
                }),
            },
        ])
        expect(await queryAll<{message_id: string}>('SELECT message_id FROM admin_error_logs', [], db)).toHaveLength(1)

        const oldTask = await queryOne<{id: string}>('SELECT id FROM image_processing_tasks WHERE job_id = ?', [job.id], db)
        const oldSentOutbox = await queryOne<{id: string}>('SELECT id FROM image_queue_outbox WHERE task_id = ?', [oldTask?.id], db)

        const [retried, duplicateRetry] = await Promise.all([
            retryImageUploadJob(setup.env, 'user-1', job.id, 'retry-run-1', now),
            retryImageUploadJob(setup.env, 'user-1', job.id, 'retry-run-1', now),
        ])
        expect(duplicateRetry).toEqual(retried)
        const newTask = await queryOne<{id: string}>(
            "SELECT id FROM image_processing_tasks WHERE job_id = ? AND state = 'queued'",
            [job.id],
            db,
        )
        expect(newTask?.id).not.toBe(oldTask?.id)
        expect(
            await queryOne<{job_id: string; state: string}>(
                'SELECT job_id, state FROM image_processing_tasks WHERE id = ?',
                [oldTask?.id],
                db,
            ),
        ).toEqual({job_id: job.id, state: 'ready'})
        const outboxRows = await queryAll<{id: string; task_id: string; state: string}>(
            'SELECT id, task_id, state FROM image_queue_outbox ORDER BY created_at, id',
            [],
            db,
        )
        expect(outboxRows).toHaveLength(2)
        expect(outboxRows).toEqual(
            expect.arrayContaining([
                expect.objectContaining({id: oldSentOutbox?.id, task_id: oldTask?.id, state: 'sent'}),
                expect.objectContaining({task_id: newTask?.id, state: 'sent'}),
            ]),
        )
        expect(await queryAll('SELECT id FROM image_processing_attempts', [], db)).toEqual([])
        expect(retried).toMatchObject({state: 'waiting'})
        await expect(retryImageUploadJob(setup.env, 'user-1', job.id, 'retry-run-1', now)).resolves.toEqual(retried)
        expect(
            await queryOne<{failure_event_id: string | null; failure_reported_at: string | null}>(
                'SELECT failure_event_id, failure_reported_at FROM image_processing_tasks WHERE id = ?',
                [newTask?.id],
                db,
            ),
        ).toEqual({failure_event_id: null, failure_reported_at: null})

        const retriedQueued = queuedMessages(setup.lanes).at(-1)
        if (!retriedQueued) throw new Error('Expected the retried upload message')
        expect((await consumeQueued(setup.env, retriedQueued)).ack).toHaveBeenCalledOnce()
        await expect(getImageUploadStatus(db, 'user-1', job.id)).resolves.toMatchObject({state: 'ready', error: null})
        expect(await queryAll('SELECT id FROM image_processing_attempts', [], db)).toHaveLength(1)
    })

    it('rejects one of two concurrent retries that use different keys', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv(() => new Response('invalid', {status: 422}))
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'concurrent-retry-job',
            bytes: await pngBytes(),
            now,
        })
        await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))

        const results = await Promise.allSettled([
            retryImageUploadJob(setup.env, 'user-1', job.id, 'concurrent-retry-a', now),
            retryImageUploadJob(setup.env, 'user-1', job.id, 'concurrent-retry-b', now),
        ])

        expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
        for (const result of results) {
            if (result.status === 'fulfilled') {
                expect(result.value).toMatchObject({state: 'waiting'})
            } else {
                expect(result.reason).toBeInstanceOf(ImageUploadConflictError)
            }
        }
        expect(queuedMessages(setup.lanes)).toHaveLength(2)
        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'waiting'})
    })

    it('does not let a worker with an expired lease publish a square output', async () => {
        await seedUser({id: 'user-1', profilePhotoKey: 'old-photo'})
        let taskId = ''
        const setup = createEnv(async () => {
            await db
                .prepare(`UPDATE image_processing_tasks SET state = 'queued', lease_id = NULL, lease_expires_at = NULL WHERE id = ?`)
                .bind(taskId)
                .run()
            return new Response(createAvifBytes(512, 512), {headers: {'content-type': 'image/avif'}})
        })
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'expired-lease-success',
            bytes: await pngBytes(),
            now,
        })
        taskId = firstQueuedMessage(setup.lanes).body.taskId

        await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))

        expect(await queryOne<{profile_photo_key: string}>('SELECT profile_photo_key FROM users WHERE id = ?', ['user-1'], db)).toEqual({
            profile_photo_key: 'old-photo',
        })
        expect(await queryAll('SELECT id FROM image_processing_attempts', [], db)).toEqual([])
        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'waiting'})
        expect(await queryAll<{bucket: string}>('SELECT bucket FROM image_cleanup_tasks ORDER BY bucket', [], db)).toEqual([
            {bucket: 'media'},
            {bucket: 'source'},
        ])
    })

    it('does not let a worker with an expired lease fail a current task', async () => {
        await seedUser({id: 'user-1'})
        let taskId = ''
        const setup = createEnv(async () => {
            await db
                .prepare(`UPDATE image_processing_tasks SET state = 'queued', lease_id = NULL, lease_expires_at = NULL WHERE id = ?`)
                .bind(taskId)
                .run()
            return new Response('invalid', {status: 422})
        })
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'expired-lease-failure',
            bytes: await pngBytes(),
            now,
        })
        taskId = firstQueuedMessage(setup.lanes).body.taskId

        await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))

        expect(await queryAll('SELECT id FROM image_processing_attempts', [], db)).toEqual([])
        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'waiting'})
        expect(setup.deadLetter.messages).toEqual([])
    })

    it('fails a permanent image response without a Queue retry', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv(() => new Response('invalid', {status: 422}))
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'invalid-output',
            bytes: await pngBytes(),
            now,
        })

        const delivery = await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))
        expect(delivery.ack).toHaveBeenCalledOnce()
        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'failed', error: {code: 'invalid_image'}})
    })

    it('fails a task when its retained source is missing', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'missing-source',
            bytes: await pngBytes(),
            now,
        })
        const source = await queryOne<{object_key: string}>('SELECT object_key FROM image_upload_sources WHERE job_id = ?', [job.id], db)
        await setup.sourceBucket.delete(source?.object_key ?? '')

        const delivery = await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))
        expect(delivery.ack).toHaveBeenCalledOnce()
        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'failed', error: {code: 'source_unavailable'}})
    })

    it('deletes a retained output source when the public R2 write fails', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'media-write-failure',
            bytes: await pngBytes(),
            now,
        })
        vi.mocked(setup.mediaBucket.put)
            .mockResolvedValueOnce({} as R2Object)
            .mockRejectedValueOnce(new Error('R2 write failed'))

        try {
            const delivery = await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))
            expect(delivery.retry).toHaveBeenCalledOnce()
            const retainedKey = vi.mocked(setup.sourceBucket.put).mock.calls[1]?.[0]
            expect(retainedKey).toMatch(/^thumbnail-originals\/users\/user-1\/profile\/.+\.avif\.source$/)
            expect(setup.sourceBucket.delete).toHaveBeenCalledWith(retainedKey)
            expect(setup.mediaBucket.delete).toHaveBeenCalledWith(
                (retainedKey as string).slice('thumbnail-originals/'.length, -'.source'.length),
            )
        } finally {
            error.mockRestore()
        }
    })

    it('queues an unpublished square output for cleanup after a cancel race', async () => {
        await seedUser({id: 'user-1'})
        let jobId = ''
        const setup = createEnv(async () => {
            await db.prepare(`UPDATE image_upload_jobs SET state = 'canceled' WHERE id = ?`).bind(jobId).run()
            return new Response(createAvifBytes(512, 512), {headers: {'content-type': 'image/avif'}})
        })
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'cancel-race',
            bytes: await pngBytes(),
            now,
        })
        jobId = job.id

        await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))
        expect(await queryOne<{state: string}>('SELECT state FROM image_upload_jobs WHERE id = ?', [job.id], db)).toEqual({
            state: 'canceled',
        })
        const cleanup = await queryAll<{bucket: string; object_key: string}>(
            'SELECT bucket, object_key FROM image_cleanup_tasks ORDER BY bucket',
            [],
            db,
        )
        expect(cleanup).toHaveLength(2)
        const mediaCleanup = cleanup.find((task) => task.bucket === 'media')
        expect(mediaCleanup).toBeDefined()
        expect(cleanup).toContainEqual({bucket: 'source', object_key: thumbnailOriginalObjectKey(mediaCleanup?.object_key ?? '')})
    })

    it('publishes an SFW and NSFW gallery pair only after both outputs are ready', async () => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        const setup = createEnv()
        const sources = []

        for (const rating of ['sfw', 'nsfw'] as const) {
            const objectKey = `image-staging/${characterMediaImageObjectKey(
                'user-1',
                'character-1',
                'media-1',
                `${rating}-source`,
                rating,
                'image/png',
            )}`
            const bytes = await pngBytes(100, 80)
            await setup.sourceBucket.put(objectKey, bytes)
            sources.push({
                rating,
                objectKey,
                contentType: 'image/png',
                byteSize: bytes.byteLength,
                width: 100,
                height: 80,
                displayWidth: 100,
                displayHeight: 80,
            })
        }

        const job = await createGalleryImageUploadJob(setup.env, {
            userId: 'user-1',
            characterId: 'character-1',
            mediaId: 'media-1',
            idempotencyKey: 'gallery-pair-1',
            sfwArtist: 'Artist A',
            nsfwArtist: 'Artist B',
            sources,
            now,
        })
        const queued = queuedMessages(setup.lanes)
        expect(queued).toHaveLength(2)
        const first = queued[0]
        const second = queued[1]
        if (!first || !second) throw new Error('Expected two queued gallery tasks')

        await consumeQueued(setup.env, first)
        expect(await queryAll<{id: string}>('SELECT id FROM character_media', [], db)).toEqual([])
        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'waiting'})

        await reconcileImageUploads(setup.env, new Date(now.getTime() + 1_000))
        expect(await queryAll('SELECT id FROM image_cleanup_tasks WHERE job_id = ?', [job.id], db)).toEqual([])
        for (const source of sources) expect(await setup.mediaBucket.get(source.objectKey)).not.toBeNull()

        await consumeQueued(setup.env, second)
        expect(
            await queryOne<{sfw_preview_content_type: string; nsfw_blur_content_type: string}>(
                'SELECT sfw_preview_content_type, nsfw_blur_content_type FROM character_media WHERE id = ?',
                ['media-1'],
                db,
            ),
        ).toEqual({sfw_preview_content_type: 'image/avif', nsfw_blur_content_type: 'image/avif'})
        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'ready', kind: 'gallery'})
        expect(await queryAll<{media_id: string}>('SELECT media_id FROM admin_image_review_queue', [], db)).toEqual([{media_id: 'media-1'}])

        const stagingKeys = sources.map((source) => source.objectKey)
        const permanentKeys = (await setup.mediaBucket.list()).objects
            .map((object) => object.key)
            .filter((key) => !stagingKeys.includes(key))
        expect(permanentKeys).toHaveLength(5)
        await reconcileImageUploads(setup.env, new Date(now.getTime() + 61 * 60 * 1_000))
        expect((await setup.mediaBucket.list()).objects.map((object) => object.key).sort()).toEqual(permanentKeys.sort())
        for (const source of sources) {
            const original = await setup.mediaBucket.get(source.objectKey.replace(/^image-staging\//, ''))
            if (!original) throw new Error('Expected the permanent gallery original')
            expect(new Uint8Array(await original.arrayBuffer())).toEqual(await pngBytes(100, 80))
        }
        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'ready'})
    })

    it('stores the animated preview flag from the container', async () => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        const setup = createEnv((request) => {
            const url = new URL(request.url)
            return url.pathname === '/images/gallery'
                ? galleryResponse(url.searchParams.get('blur') === '1', 100, 80, true)
                : new Response(createAvifBytes(512, 512), {headers: {'content-type': 'image/avif'}})
        })
        const sources = []

        for (const rating of ['sfw', 'nsfw'] as const) {
            const objectKey = `image-staging/${characterMediaImageObjectKey(
                'user-1',
                'character-1',
                'media-1',
                `${rating}-source`,
                rating,
                'image/gif',
            )}`
            const bytes = await pngBytes(100, 80)
            await setup.sourceBucket.put(objectKey, bytes)
            sources.push({
                rating,
                objectKey,
                contentType: 'image/gif',
                byteSize: bytes.byteLength,
                width: 100,
                height: 80,
                displayWidth: 100,
                displayHeight: 80,
            })
        }

        const job = await createGalleryImageUploadJob(setup.env, {
            userId: 'user-1',
            characterId: 'character-1',
            mediaId: 'media-1',
            idempotencyKey: 'gallery-animated-preview',
            sfwArtist: 'Artist A',
            nsfwArtist: 'Artist B',
            sources,
            now,
        })

        for (const message of queuedMessages(setup.lanes)) await consumeQueued(setup.env, message)

        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({
            state: 'ready',
            result: {media: {sfwPreviewImageUrl: expect.any(String), nsfwPreviewImageUrl: expect.any(String)}},
        })
        expect(
            await queryOne<{sfw_preview_animated: number; nsfw_preview_animated: number}>(
                'SELECT sfw_preview_animated, nsfw_preview_animated FROM character_media WHERE id = ?',
                ['media-1'],
                db,
            ),
        ).toEqual({sfw_preview_animated: 1, nsfw_preview_animated: 1})
    })

    it('omits preview URLs when a GIF source falls back to a static preview', async () => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        const setup = createEnv((request) => {
            const url = new URL(request.url)
            return url.pathname === '/images/gallery'
                ? galleryResponse(url.searchParams.get('blur') === '1')
                : new Response(createAvifBytes(512, 512), {headers: {'content-type': 'image/avif'}})
        })
        const sources = []

        for (const rating of ['sfw', 'nsfw'] as const) {
            const objectKey = `image-staging/${characterMediaImageObjectKey(
                'user-1',
                'character-1',
                'media-1',
                `${rating}-source`,
                rating,
                'image/gif',
            )}`
            const bytes = await pngBytes(100, 80)
            await setup.sourceBucket.put(objectKey, bytes)
            sources.push({
                rating,
                objectKey,
                contentType: 'image/gif',
                byteSize: bytes.byteLength,
                width: 100,
                height: 80,
                displayWidth: 100,
                displayHeight: 80,
            })
        }

        const job = await createGalleryImageUploadJob(setup.env, {
            userId: 'user-1',
            characterId: 'character-1',
            mediaId: 'media-1',
            idempotencyKey: 'gallery-static-gif',
            sfwArtist: 'Artist A',
            nsfwArtist: 'Artist B',
            sources,
            now,
        })

        for (const message of queuedMessages(setup.lanes)) await consumeQueued(setup.env, message)

        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({
            state: 'ready',
            result: {media: {sfwPreviewImageUrl: null, nsfwPreviewImageUrl: null}},
        })
        expect(
            await queryOne<{sfw_preview_animated: number; nsfw_preview_animated: number}>(
                'SELECT sfw_preview_animated, nsfw_preview_animated FROM character_media WHERE id = ?',
                ['media-1'],
                db,
            ),
        ).toEqual({sfw_preview_animated: 0, nsfw_preview_animated: 0})
    })

    it('publishes a gallery pair when a ready task output has no animation flag', async () => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        const setup = createEnv()
        const sources = []

        for (const rating of ['sfw', 'nsfw'] as const) {
            const objectKey = `image-staging/${characterMediaImageObjectKey(
                'user-1',
                'character-1',
                'media-1',
                `${rating}-source`,
                rating,
                'image/png',
            )}`
            const bytes = await pngBytes(100, 80)
            await setup.sourceBucket.put(objectKey, bytes)
            sources.push({
                rating,
                objectKey,
                contentType: 'image/png',
                byteSize: bytes.byteLength,
                width: 100,
                height: 80,
                displayWidth: 100,
                displayHeight: 80,
            })
        }

        const job = await createGalleryImageUploadJob(setup.env, {
            userId: 'user-1',
            characterId: 'character-1',
            mediaId: 'media-1',
            idempotencyKey: 'gallery-legacy-output',
            sfwArtist: 'Artist A',
            nsfwArtist: 'Artist B',
            sources,
            now,
        })
        const queued = queuedMessages(setup.lanes)
        const first = queued[0]
        const second = queued[1]
        if (!first || !second) throw new Error('Expected two queued gallery tasks')

        await consumeQueued(setup.env, first)
        const task = await queryOne<{output_json: string}>(
            `SELECT output_json FROM image_processing_tasks WHERE job_id = ? AND state = 'ready'`,
            [job.id],
            db,
        )
        const output = JSON.parse(task?.output_json ?? '{}') as Record<string, unknown>
        delete output.previewAnimated
        await db
            .prepare(`UPDATE image_processing_tasks SET output_json = ? WHERE job_id = ? AND state = 'ready'`)
            .bind(JSON.stringify(output), job.id)
            .run()

        await consumeQueued(setup.env, second)

        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'ready'})
        expect(
            await queryOne<{sfw_preview_animated: number; nsfw_preview_animated: number}>(
                'SELECT sfw_preview_animated, nsfw_preview_animated FROM character_media WHERE id = ?',
                ['media-1'],
                db,
            ),
        ).toEqual({sfw_preview_animated: 0, nsfw_preview_animated: 0})
    })

    it('publishes a non-PNG gallery source without PNG tagging', async () => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        const setup = createEnv()
        const bytes = createWebpBytes(100, 80)
        const objectKey = `image-staging/${characterMediaImageObjectKey(
            'user-1',
            'character-1',
            'media-1',
            'sfw-source',
            'sfw',
            'image/webp',
        )}`
        await setup.sourceBucket.put(objectKey, bytes)
        const job = await createGalleryImageUploadJob(setup.env, {
            userId: 'user-1',
            characterId: 'character-1',
            mediaId: 'media-1',
            idempotencyKey: 'gallery-webp-job',
            sfwArtist: 'Artist A',
            nsfwArtist: 'Artist B',
            sources: [
                {
                    rating: 'sfw',
                    objectKey,
                    contentType: 'image/webp',
                    byteSize: bytes.byteLength,
                    width: 100,
                    height: 80,
                    displayWidth: 100,
                    displayHeight: 80,
                },
            ],
            now,
        })
        const queued = firstQueuedMessage(setup.lanes)
        await consumeQueued(setup.env, queued)

        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'ready', kind: 'gallery'})
        const original = await setup.mediaBucket.get(objectKey.replace(/^image-staging\//, ''))
        expect(original).not.toBeNull()

        if (!original) {
            throw new Error('Expected the gallery original')
        }

        expect(new Uint8Array(await original.arrayBuffer())).toEqual(bytes)
    })

    it('falls back to the task byte size when the gallery original put returns no object', async () => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        const setup = createEnv()
        const created = await createSingleGalleryJob(setup)
        const originalPut = vi.mocked(setup.mediaBucket.put).getMockImplementation()

        if (!originalPut) {
            throw new Error('Expected the mock R2 put implementation')
        }

        vi.mocked(setup.mediaBucket.put).mockImplementation(async (key, value) => {
            const result = await originalPut(key, value)

            if (key.includes('/preview/') || key.includes('/blur/')) {
                return result
            }

            return null as unknown as R2Object
        })

        await consumeQueued(setup.env, created.queued)

        expect(await getImageUploadStatus(db, 'user-1', created.job.id)).toMatchObject({state: 'ready', kind: 'gallery'})
        const source = await setup.sourceBucket.get(created.sourceKey)
        expect(source).not.toBeNull()

        if (!source) {
            throw new Error('Expected the gallery source')
        }

        expect(await queryOne<{sfw_byte_size: number}>('SELECT sfw_byte_size FROM character_media WHERE id = ?', ['media-1'], db)).toEqual({
            sfw_byte_size: source.size,
        })
    })

    it('rejects invalid gallery source sets and foreign targets', async () => {
        await seedUser({id: 'user-1'})
        await seedUser({id: 'user-2'})
        await seedCharacter({id: 'character-2', userId: 'user-2'})
        const setup = createEnv()
        const input = {
            userId: 'user-1',
            characterId: 'character-2',
            mediaId: 'media-1',
            idempotencyKey: 'gallery-invalid',
            sfwArtist: '',
            nsfwArtist: '',
            sources: [],
            now,
        }

        await expect(createGalleryImageUploadJob(setup.env, input)).rejects.toBeInstanceOf(ImageUploadValidationError)
        await expect(
            createGalleryImageUploadJob(setup.env, {
                ...input,
                sources: [
                    {
                        rating: 'sfw',
                        objectKey: 'source.png',
                        contentType: 'image/png',
                        byteSize: 10,
                        width: 10,
                        height: 10,
                        displayWidth: 10,
                        displayHeight: 10,
                    },
                ],
            }),
        ).rejects.toBeInstanceOf(ImageUploadValidationError)
    })

    it('returns the existing gallery job and rejects a changed idempotent request', async () => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        const setup = createEnv()
        const created = await createSingleGalleryJob(setup)
        const source = {
            rating: 'sfw' as const,
            objectKey: created.sourceKey,
            contentType: 'image/png',
            byteSize: 33,
            width: 100,
            height: 80,
            displayWidth: 100,
            displayHeight: 80,
        }
        const same = {
            userId: 'user-1',
            characterId: 'character-1',
            mediaId: 'media-1',
            idempotencyKey: 'gallery-sfw-job',
            sfwArtist: 'Artist A',
            nsfwArtist: 'Artist B',
            sources: [source],
            now,
        }

        await expect(createGalleryImageUploadJob(setup.env, same)).resolves.toEqual(created.job)
        await expect(createGalleryImageUploadJob(setup.env, {...same, sfwArtist: 'Changed'})).rejects.toBeInstanceOf(
            ImageUploadConflictError,
        )
    })

    it('handles gallery capacity, processing, and metadata failures', async () => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})

        const busySetup = createEnv(() => new Response('busy', {status: 429}))
        const busy = await createSingleGalleryJob(busySetup)
        expect((await consumeQueued(busySetup.env, busy.queued)).retry).toHaveBeenCalledWith({delaySeconds: 1})

        await db.prepare(`DELETE FROM image_upload_jobs WHERE id != ''`).run()
        const failedSetup = createEnv(() => new Response('failed', {status: 503}))
        const failed = await createSingleGalleryJob(failedSetup)
        expect((await consumeQueued(failedSetup.env, failed.queued)).retry).toHaveBeenCalledWith({delaySeconds: 1})

        await db.prepare(`DELETE FROM image_upload_jobs WHERE id != ''`).run()
        const invalidSetup = createEnv()
        const invalid = await createSingleGalleryJob(invalidSetup)
        await db.prepare(`UPDATE image_upload_sources SET width = NULL WHERE job_id = ?`).bind(invalid.job.id).run()
        expect((await consumeQueued(invalidSetup.env, invalid.queued)).ack).toHaveBeenCalledOnce()
        expect(await getImageUploadStatus(db, 'user-1', invalid.job.id)).toMatchObject({state: 'failed', error: {code: 'source_invalid'}})
    })

    it('fails a gallery job if the character reaches its media limit before publication', async () => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        const setup = createEnv()
        const created = await createSingleGalleryJob(setup, 'nsfw')
        await seedGalleryMedia(500)

        const delivery = await consumeQueued(setup.env, created.queued)

        expect(delivery.ack).toHaveBeenCalledOnce()
        expect(delivery.retry).not.toHaveBeenCalled()
        expect(await getImageUploadStatus(db, 'user-1', created.job.id)).toMatchObject({
            state: 'failed',
            error: {
                code: 'gallery_capacity_exceeded',
                message: 'Characters can contain 500 gallery images or fewer',
            },
        })
        expect(
            await queryOne<{count: number}>(
                `SELECT COUNT(*) AS count FROM character_media WHERE user_id = 'user-1' AND character_id = 'character-1'`,
                [],
                db,
            ),
        ).toEqual({count: 500})
        expect(await queryOne<{id: string}>(`SELECT id FROM character_media WHERE id = 'media-1'`, [], db)).toBeNull()
        const task = await queryOne<{output_json: string}>(
            `SELECT output_json FROM image_processing_tasks WHERE job_id = ? AND state = 'ready'`,
            [created.job.id],
            db,
        )
        const output = JSON.parse(task?.output_json ?? '{}') as {
            imageObjectKey: string
            previewObjectKey: string
            blurObjectKey: string
        }
        await cleanupStaleR2Media(setup.env, new Date('2026-09-06T12:00:00Z'))
        expect(await setup.mediaBucket.head(output.imageObjectKey)).not.toBeNull()
        expect(await setup.mediaBucket.head(output.previewObjectKey)).not.toBeNull()
        expect(await setup.mediaBucket.head(output.blurObjectKey)).not.toBeNull()
        await db.prepare(`DELETE FROM character_media WHERE id = 'existing-media-0'`).run()
        const retries = await Promise.allSettled([
            retryImageUploadJob(setup.env, 'user-1', created.job.id, 'capacity-retry-a', now),
            retryImageUploadJob(setup.env, 'user-1', created.job.id, 'capacity-retry-b', now),
        ])
        expect(retries.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])

        for (const result of retries) {
            if (result.status === 'fulfilled') {
                expect(result.value).toMatchObject({state: 'ready', error: null})
            } else {
                expect(result.reason).toBeInstanceOf(ImageUploadConflictError)
            }
        }

        expect(
            await queryOne<{count: number}>(
                `SELECT COUNT(*) AS count FROM character_media WHERE user_id = 'user-1' AND character_id = 'character-1'`,
                [],
                db,
            ),
        ).toEqual({count: 500})
        expect(await queryOne<{id: string}>(`SELECT id FROM character_media WHERE id = 'media-1'`, [], db)).toEqual({id: 'media-1'})
    })

    it('expires and cleans an abandoned gallery capacity failure', async () => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        const setup = createEnv()
        const created = await createSingleGalleryJob(setup, 'nsfw')
        await seedGalleryMedia(500)
        await consumeQueued(setup.env, created.queued)
        const task = await queryOne<{output_json: string}>(
            `SELECT output_json FROM image_processing_tasks WHERE job_id = ? AND state = 'ready'`,
            [created.job.id],
            db,
        )
        const output = JSON.parse(task?.output_json ?? '{}') as {
            imageObjectKey: string
            previewObjectKey: string
            blurObjectKey: string
        }
        const generatedKeys = [output.imageObjectKey, output.previewObjectKey, output.blurObjectKey]

        await reconcileImageUploads(setup.env, new Date(now.getTime() + 24 * 60 * 60 * 1_000 - 1_000))

        expect(await getImageUploadStatus(db, 'user-1', created.job.id)).toMatchObject({state: 'failed'})
        expect(await queryAll<{id: string}>('SELECT id FROM image_cleanup_tasks', [], db)).toEqual([])

        await reconcileImageUploads(setup.env, new Date(now.getTime() + 24 * 60 * 60 * 1_000))

        expect(await getImageUploadStatus(db, 'user-1', created.job.id)).toMatchObject({state: 'canceled'})
        await expect(retryImageUploadJob(setup.env, 'user-1', created.job.id, 'late-capacity-retry', now)).rejects.toThrow(
            'Only a failed upload can be retried',
        )
        expect(
            await queryAll<{bucket: string; object_key: string}>(
                'SELECT bucket, object_key FROM image_cleanup_tasks ORDER BY bucket, object_key',
                [],
                db,
            ),
        ).toEqual(
            [
                ...generatedKeys.map((objectKey) => ({bucket: 'media', object_key: objectKey})),
                {bucket: 'source', object_key: created.sourceKey},
            ].sort((left, right) => left.bucket.localeCompare(right.bucket) || left.object_key.localeCompare(right.object_key)),
        )
        expect(await setup.mediaBucket.head(created.sourceKey)).not.toBeNull()

        await reconcileImageUploads(setup.env, new Date(now.getTime() + 25 * 60 * 60 * 1_000))

        expect(await setup.mediaBucket.head(created.sourceKey)).toBeNull()
        for (const key of generatedKeys) {
            expect(await setup.mediaBucket.head(key)).toBeNull()
        }
        expect(await queryAll<{state: string}>('SELECT state FROM image_cleanup_tasks', [], db)).toEqual([
            {state: 'done'},
            {state: 'done'},
            {state: 'done'},
            {state: 'done'},
        ])
    })

    it('fails a gallery task if its source disappears during processing', async () => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        let sourceKey = ''
        const setup = createEnv(async (request) => {
            await setup.sourceBucket.delete(sourceKey)
            return galleryResponse(new URL(request.url).searchParams.get('blur') === '1')
        })
        const created = await createSingleGalleryJob(setup)
        sourceKey = created.sourceKey

        const delivery = await consumeQueued(setup.env, created.queued)
        expect(delivery.ack).toHaveBeenCalledOnce()
        expect(await getImageUploadStatus(db, 'user-1', created.job.id)).toMatchObject({state: 'failed'})
    })

    it.each(['sfw', 'nsfw'] as const)('removes stale %s gallery derivatives after the task lease expires', async (rating) => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        let taskId = ''
        const setup = createEnv(async (request) => {
            await db
                .prepare(`UPDATE image_processing_tasks SET state = 'queued', lease_id = NULL, lease_expires_at = NULL WHERE id = ?`)
                .bind(taskId)
                .run()
            return galleryResponse(new URL(request.url).searchParams.get('blur') === '1')
        })
        const created = await createSingleGalleryJob(setup, rating)
        taskId = created.queued.body.taskId

        const delivery = await consumeQueued(setup.env, created.queued)

        expect(delivery.ack).toHaveBeenCalledOnce()
        expect(delivery.retry).not.toHaveBeenCalled()
        expect(await getImageUploadStatus(db, 'user-1', created.job.id)).toMatchObject({state: 'waiting'})
        expect(await queryAll<{id: string}>('SELECT id FROM image_processing_attempts', [], db)).toEqual([])
        expect((await setup.mediaBucket.list()).objects.map((object) => object.key)).toEqual([created.sourceKey])
        expect(await queryAll<{id: string}>('SELECT id FROM character_media', [], db)).toEqual([])
    })

    it.each(['sfw', 'nsfw'] as const)('keeps the shared %s gallery image when a stale attempt loses the publish race', async (rating) => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        const setup = createEnv(async (request) => galleryResponse(new URL(request.url).searchParams.get('blur') === '1'))
        const created = await createSingleGalleryJob(setup, rating)

        await db
            .prepare(
                `CREATE TRIGGER revoke_gallery_lease AFTER INSERT ON image_processing_attempts
                 BEGIN
                     UPDATE image_processing_tasks
                     SET state = 'queued', lease_id = NULL, lease_expires_at = NULL
                     WHERE id = NEW.task_id;
                 END`,
            )
            .run()

        try {
            const delivery = await consumeQueued(setup.env, created.queued)

            expect(delivery.ack).toHaveBeenCalledOnce()
            expect(delivery.retry).not.toHaveBeenCalled()
            expect(await getImageUploadStatus(db, 'user-1', created.job.id)).toMatchObject({state: 'waiting'})
            expect(await queryAll<{id: string}>('SELECT id FROM character_media', [], db)).toEqual([])

            const keys = (await setup.mediaBucket.list()).objects.map((object) => object.key)
            expect(keys).toContain(created.sourceKey)
            expect(keys).toHaveLength(2)
            expect(keys.find((key) => key !== created.sourceKey)).toContain('media-1')
        } finally {
            await db.prepare('DROP TRIGGER IF EXISTS revoke_gallery_lease').run()
        }
    })

    it('queues gallery outputs for cleanup when cancel wins the publish race', async () => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        let jobId = ''
        const setup = createEnv(async (request) => {
            await db.prepare(`UPDATE image_upload_jobs SET state = 'canceled' WHERE id = ?`).bind(jobId).run()
            return galleryResponse(new URL(request.url).searchParams.get('blur') === '1')
        })
        const created = await createSingleGalleryJob(setup, 'nsfw')
        jobId = created.job.id

        await consumeQueued(setup.env, created.queued)

        expect(await getImageUploadStatus(db, 'user-1', jobId)).toMatchObject({state: 'canceled'})
        expect(await queryAll<{object_key: string}>('SELECT object_key FROM image_cleanup_tasks', [], db)).toHaveLength(3)
    })

    it.each(['sfw', 'nsfw'] as const)('publishes a %s-only gallery and returns null fields for the absent rating', async (rating) => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        const setup = createEnv()
        const created = await createSingleGalleryJob(setup, rating)

        await consumeQueued(setup.env, created.queued)
        const status = await getImageUploadStatus(db, 'user-1', created.job.id)
        const absent = rating === 'sfw' ? 'nsfw' : 'sfw'
        expect(status).toMatchObject({state: 'ready', result: {media: {[`${absent}ImageKey`]: null, [`${absent}ImageUrl`]: null}}})
    })

    it('acknowledges a missing task without starting Sharp', async () => {
        const setup = createEnv()
        const body = {version: 1, kind: 'upload', taskId: crypto.randomUUID()} as const
        const missing = queueMessage(body)

        await consumeImageUploadProcessingMessage(missing.message, body, setup.env)

        expect(missing.ack).toHaveBeenCalledOnce()
        expect(setup.container.fetch).not.toHaveBeenCalled()
    })

    it('lets Queue retry a system failure without using a Sharp attempt', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'system-error',
            bytes: await pngBytes(),
            now,
        })
        vi.mocked(setup.sourceBucket.get).mockRejectedValueOnce('R2 failed')
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

        try {
            const delivery = await consumeQueued(setup.env, firstQueuedMessage(setup.lanes), 8)
            expect(delivery.retry).toHaveBeenCalledWith({delaySeconds: 60})
            expect(await queryOne<{sharp_attempts: number}>('SELECT sharp_attempts FROM image_processing_tasks', [], db)).toEqual({
                sharp_attempts: 0,
            })
        } finally {
            error.mockRestore()
        }
    })

    it('makes deferred dispatch visible and drains the pending upload through reconciliation before the deadline', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        for (const lane of setup.lanes) {
            vi.mocked(lane.queue.send).mockRejectedValueOnce(new Error('Queue unavailable'))
        }
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        try {
            const job = await createSquareImageUploadJob(setup.env, {
                userId: 'user-1',
                kind: 'user-profile',
                targetId: 'user-1',
                idempotencyKey: 'outbox-retry',
                bytes: await pngBytes(),
                now,
            })
            const source = await queryOne<{object_key: string}>(
                'SELECT object_key FROM image_upload_sources WHERE job_id = ?',
                [job.id],
                db,
            )
            expect(source).not.toBeNull()
            expect(await setup.mediaBucket.head(source?.object_key ?? '')).not.toBeNull()
            expect(job.state).toBe('waiting')
            expect(await queryOne<{state: string}>('SELECT state FROM image_queue_outbox', [], db)).toEqual({state: 'pending'})
            const task = await queryOne<{id: string}>('SELECT id FROM image_processing_tasks WHERE job_id = ?', [job.id], db)
            expect(
                error.mock.calls.some(([entry]) => {
                    if (typeof entry !== 'string') return false
                    const parsed = JSON.parse(entry) as {event?: string; jobId?: string; taskId?: string}
                    return parsed.event === 'image_outbox_send_failed' && parsed.jobId === job.id && parsed.taskId === task?.id
                }),
            ).toBe(true)
            expect(
                warn.mock.calls.some(([entry]) => {
                    if (typeof entry !== 'string') return false
                    const parsed = JSON.parse(entry) as {event?: string; jobId?: unknown; sent?: number; deferred?: number}
                    return (
                        parsed.event === 'image_upload_dispatch_deferred' &&
                        parsed.jobId === undefined &&
                        parsed.sent === 0 &&
                        parsed.deferred === 1
                    )
                }),
            ).toBe(true)

            const reconcileAt = new Date(now.getTime() + 14 * 60_000)
            await reconcileImageUploads(setup.env, reconcileAt)
            const reconciledOutbox = await queryOne<{state: string; sent_at: string | null}>(
                'SELECT state, sent_at FROM image_queue_outbox',
                [],
                db,
            )
            expect(reconciledOutbox?.state).toBe('sent')
            expect(reconciledOutbox?.sent_at).not.toBeNull()
            const delivery = await consumeQueued(setup.env, firstQueuedMessage(setup.lanes), 1, reconcileAt)
            expect(delivery.ack).toHaveBeenCalledOnce()
            await expect(getImageUploadStatus(db, 'user-1', job.id)).resolves.toMatchObject({state: 'ready', error: null})
        } finally {
            error.mockRestore()
            warn.mockRestore()
        }
    })

    it('recovers an expired in-flight outbox claim after a crash and sends the upload', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'outbox-claim-recovery',
            bytes: await pngBytes(),
            now,
        })
        const initialMessage = firstQueuedMessage(setup.lanes)
        for (const lane of setup.lanes) lane.messages.length = 0
        const task = await queryOne<{id: string}>('SELECT id FROM image_processing_tasks WHERE job_id = ?', [job.id], db)
        if (!task) throw new Error('Expected an image processing task')
        await db
            .prepare(
                "UPDATE image_queue_outbox SET state = 'pending', sent_at = '2000-01-01 00:00:00', next_attempt_at = '2000-01-01 00:00:00' WHERE task_id = ?",
            )
            .bind(task.id)
            .run()

        await reconcileImageUploads(setup.env, now)

        expect(queuedMessages(setup.lanes)).toEqual([initialMessage])
        const outbox = await queryOne<{state: string; sent_at: string | null; send_attempts: number}>(
            'SELECT state, sent_at, send_attempts FROM image_queue_outbox',
            [],
            db,
        )
        expect(outbox?.state).toBe('sent')
        expect(outbox?.sent_at).not.toBeNull()
        expect(outbox?.send_attempts).toBe(2)
    })

    it('prevents overlapping dispatchers from sending the same outbox row twice', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'outbox-overlap',
            bytes: await pngBytes(),
            now,
        })
        for (const lane of setup.lanes) lane.messages.length = 0
        const task = await queryOne<{id: string}>('SELECT id FROM image_processing_tasks WHERE job_id = ?', [job.id], db)
        if (!task) throw new Error('Expected an image processing task')
        await db
            .prepare(
                "UPDATE image_queue_outbox SET state = 'pending', sent_at = NULL, next_attempt_at = '2000-01-01 00:00:00' WHERE task_id = ?",
            )
            .bind(task.id)
            .run()

        await Promise.all([reconcileImageUploads(setup.env, now), reconcileImageUploads(setup.env, now)])

        expect(queuedMessages(setup.lanes)).toHaveLength(1)
        expect(
            await queryOne<{state: string; sent_at: string | null}>('SELECT state, sent_at FROM image_queue_outbox', [], db),
        ).toMatchObject({
            state: 'sent',
        })
    })

    it('releases an implausibly distant outbox claim near the deadline and dispatches the upload', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'outbox-deadline-claim',
            bytes: await pngBytes(),
            now,
        })
        for (const lane of setup.lanes) lane.messages.length = 0
        const task = await queryOne<{id: string}>('SELECT id FROM image_processing_tasks WHERE job_id = ?', [job.id], db)
        if (!task) throw new Error('Expected an image processing task')
        await db
            .prepare(
                "UPDATE image_queue_outbox SET state = 'pending', sent_at = '2999-01-01 00:00:00', next_attempt_at = '2000-01-01 00:00:00' WHERE task_id = ?",
            )
            .bind(task.id)
            .run()
        await db.prepare("UPDATE image_upload_jobs SET deadline_at = '2026-09-04 12:01:00' WHERE id = ?").bind(job.id).run()

        await reconcileImageUploads(setup.env, now)

        expect(queuedMessages(setup.lanes)).toHaveLength(1)
        const outbox = await queryOne<{state: string; sent_at: string | null}>(
            'SELECT state, sent_at FROM image_queue_outbox WHERE task_id = ?',
            [task.id],
            db,
        )
        expect(outbox?.state).toBe('sent')
        expect(outbox?.sent_at).toBe('2026-09-04 12:00:00')
    })

    it('preserves a valid live outbox claim near the deadline', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'outbox-held-send',
            bytes: await pngBytes(),
            now,
        })
        for (const lane of setup.lanes) lane.messages.length = 0
        const task = await queryOne<{id: string}>('SELECT id FROM image_processing_tasks WHERE job_id = ?', [job.id], db)
        if (!task) throw new Error('Expected an image processing task')
        await db
            .prepare(
                "UPDATE image_queue_outbox SET state = 'pending', sent_at = '2026-09-04 12:00:05', next_attempt_at = '2000-01-01 00:00:00' WHERE task_id = ?",
            )
            .bind(task.id)
            .run()
        await db.prepare("UPDATE image_upload_jobs SET deadline_at = '2026-09-04 12:01:00' WHERE id = ?").bind(job.id).run()

        await reconcileImageUploads(setup.env, now)

        expect(queuedMessages(setup.lanes)).toHaveLength(0)
        const outbox = await queryOne<{state: string; sent_at: string | null}>(
            'SELECT state, sent_at FROM image_queue_outbox WHERE task_id = ?',
            [task.id],
            db,
        )
        expect(outbox).toEqual({state: 'pending', sent_at: '2026-09-04 12:00:05'})
    })

    it('sets the direct outbox claim expiry from the claim start time', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        let claimedAt: string | null = null
        setup.env.IMAGE_PROCESSING_QUEUE = {
            send: vi.fn(async () => {
                const row = await queryOne<{sent_at: string | null}>('SELECT sent_at FROM image_queue_outbox', [], db)
                claimedAt = row?.sent_at ?? null
            }),
        } as unknown as Bindings['IMAGE_PROCESSING_QUEUE']

        await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'outbox-claim-start',
            bytes: await pngBytes(),
            now,
            currentTime: () => new Date('2026-09-04T12:00:11Z'),
        })

        expect(claimedAt).toBe('2026-09-04 12:00:21')
        expect((await queryOne<{sent_at: string | null}>('SELECT sent_at FROM image_queue_outbox', [], db))?.sent_at).toBe(
            '2026-09-04 12:00:00',
        )
    })

    it('preserves a valid live claim written after dispatch elapsed beyond the recovery margin', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'outbox-elapsed-recovery',
            bytes: await pngBytes(),
            now,
        })
        for (const lane of setup.lanes) lane.messages.length = 0
        const task = await queryOne<{id: string}>('SELECT id FROM image_processing_tasks WHERE job_id = ?', [job.id], db)
        if (!task) throw new Error('Expected an image processing task')
        await db
            .prepare(
                "UPDATE image_queue_outbox SET state = 'pending', sent_at = '2026-09-04 12:00:16', next_attempt_at = '2000-01-01 00:00:00' WHERE task_id = ?",
            )
            .bind(task.id)
            .run()
        await db.prepare("UPDATE image_upload_jobs SET deadline_at = '2026-09-04 12:01:00' WHERE id = ?").bind(job.id).run()

        await reconcileImageUploads(setup.env, now, () => new Date('2026-09-04T12:00:06Z'))

        expect(queuedMessages(setup.lanes)).toHaveLength(0)
        const outbox = await queryOne<{state: string; sent_at: string | null}>(
            'SELECT state, sent_at FROM image_queue_outbox WHERE task_id = ?',
            [task.id],
            db,
        )
        expect(outbox).toEqual({state: 'pending', sent_at: '2026-09-04 12:00:16'})
    })

    it('keeps a reclaimed outbox claim pending until its own send completes', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const clock = {current: now}
        const currentTime = () => clock.current
        let sends = 0
        let releaseFirst!: () => void
        let releaseSecond!: () => void
        let markFirstStarted!: () => void
        let markSecondStarted!: () => void
        const firstStarted = new Promise<void>((resolve) => {
            markFirstStarted = resolve
        })
        const secondStarted = new Promise<void>((resolve) => {
            markSecondStarted = resolve
        })
        const firstGate = new Promise<void>((resolve) => {
            releaseFirst = resolve
        })
        const secondGate = new Promise<void>((resolve) => {
            releaseSecond = resolve
        })
        setup.env.IMAGE_PROCESSING_QUEUE = {
            send: vi.fn(async () => {
                sends += 1
                if (sends === 1) {
                    markFirstStarted()
                    await firstGate
                    return
                }
                markSecondStarted()
                await secondGate
            }),
        } as unknown as Bindings['IMAGE_PROCESSING_QUEUE']

        const creating = createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'outbox-held-completion',
            bytes: await pngBytes(),
            now,
            currentTime,
        })
        await firstStarted
        const task = await queryOne<{id: string}>('SELECT id FROM image_processing_tasks', [], db)
        if (!task) throw new Error('Expected an image processing task')
        expect(
            await queryOne<{state: string; sent_at: string | null}>(
                'SELECT state, sent_at FROM image_queue_outbox WHERE task_id = ?',
                [task.id],
                db,
            ),
        ).toEqual({state: 'pending', sent_at: '2026-09-04 12:00:10'})

        clock.current = new Date(now.getTime() + 11_000)
        const reconciling = reconcileImageUploads(setup.env, clock.current, currentTime)
        await secondStarted
        expect(
            await queryOne<{state: string; sent_at: string | null}>(
                'SELECT state, sent_at FROM image_queue_outbox WHERE task_id = ?',
                [task.id],
                db,
            ),
        ).toEqual({state: 'pending', sent_at: '2026-09-04 12:00:21'})

        releaseFirst()
        await creating
        expect(
            await queryOne<{state: string; sent_at: string | null}>(
                'SELECT state, sent_at FROM image_queue_outbox WHERE task_id = ?',
                [task.id],
                db,
            ),
        ).toEqual({state: 'pending', sent_at: '2026-09-04 12:00:21'})

        releaseSecond()
        await reconciling
        expect(
            await queryOne<{state: string; sent_at: string | null}>(
                'SELECT state, sent_at FROM image_queue_outbox WHERE task_id = ?',
                [task.id],
                db,
            ),
        ).toEqual({state: 'sent', sent_at: '2026-09-04 12:00:11'})
    })

    it('rotates the task identity and retires pending outbox rows on retry', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

        try {
            vi.mocked(setup.env.IMAGE_PROCESSING_QUEUE.send).mockRejectedValueOnce(new Error('Queue unavailable'))
            const job = await createSquareImageUploadJob(setup.env, {
                userId: 'user-1',
                kind: 'user-profile',
                targetId: 'user-1',
                idempotencyKey: 'outbox-retry-run',
                bytes: await pngBytes(),
                now,
            })
            const task = await queryOne<{id: string; run_id: string}>(
                'SELECT id, run_id FROM image_processing_tasks WHERE job_id = ?',
                [job.id],
                db,
            )
            if (!task) throw new Error('Expected an image processing task')
            const oldOutbox = await queryOne<{id: string}>('SELECT id FROM image_queue_outbox WHERE task_id = ?', [task.id], db)
            if (!oldOutbox) throw new Error('Expected a pending outbox row')
            await db
                .prepare(
                    "UPDATE image_upload_jobs SET state = 'failed', error_code = 'processor_failed', error_message = 'failed' WHERE id = ?",
                )
                .bind(job.id)
                .run()

            await retryImageUploadJob(setup.env, 'user-1', job.id, 'outbox-retry-run-key', now)

            const updated = await queryOne<{id: string; run_id: string}>(
                "SELECT id, run_id FROM image_processing_tasks WHERE job_id = ? AND state = 'queued'",
                [job.id],
                db,
            )
            expect(updated?.id).not.toBe(task.id)
            expect(updated?.run_id).not.toBe(task.run_id)
            const rows = await queryAll<{id: string; state: string}>(
                'SELECT id, state FROM image_queue_outbox WHERE task_id = ? ORDER BY created_at, id',
                [updated?.id],
                db,
            )
            expect(rows).toHaveLength(1)
            expect(rows[0]?.id).not.toBe(oldOutbox.id)
            expect(rows[0]?.state).toBe('sent')
            const retryMessage = firstQueuedMessage(setup.lanes)
            expect(retryMessage.body).toMatchObject({version: 1, kind: 'upload', taskId: updated?.id})
            expect(
                await queryOne<{count: number}>('SELECT COUNT(*) AS count FROM image_queue_outbox WHERE task_id = ?', [task.id], db),
            ).toEqual({
                count: 0,
            })
            expect(
                await queryOne<{job_id: string; state: string}>(
                    'SELECT job_id, state FROM image_processing_tasks WHERE id = ?',
                    [task.id],
                    db,
                ),
            ).toEqual({job_id: job.id, state: 'ready'})
        } finally {
            error.mockRestore()
            warn.mockRestore()
        }
    })

    it('ignores an upload message for a task replaced by retry', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'outbox-stale-run-message',
            bytes: await pngBytes(),
            now,
        })
        const queued = firstQueuedMessage(setup.lanes)
        const oldTask = await queryOne<{id: string}>('SELECT id FROM image_processing_tasks WHERE job_id = ?', [job.id], db)
        if (!oldTask) throw new Error('Expected an image processing task')
        expect(queued.body).toMatchObject({taskId: oldTask.id})
        await db
            .prepare(
                "UPDATE image_upload_jobs SET state = 'failed', error_code = 'processor_failed', error_message = 'failed' WHERE id = ?",
            )
            .bind(job.id)
            .run()
        await retryImageUploadJob(setup.env, 'user-1', job.id, 'outbox-stale-run-key', now)
        const freshTask = await queryOne<{id: string; state: string}>(
            "SELECT id, state FROM image_processing_tasks WHERE job_id = ? AND state = 'queued'",
            [job.id],
            db,
        )
        expect(freshTask?.id).not.toBe(oldTask.id)
        expect(freshTask?.state).toBe('queued')

        const delivery = await consumeQueued(setup.env, queued)

        expect(delivery.ack).toHaveBeenCalledOnce()
        expect(delivery.retry).not.toHaveBeenCalled()
        expect(setup.container.fetch).not.toHaveBeenCalled()
        expect(
            await queryOne<{id: string; state: string}>('SELECT id, state FROM image_processing_tasks WHERE id = ?', [freshTask?.id], db),
        ).toEqual({id: freshTask?.id, state: 'queued'})
        expect(
            await queryOne<{job_id: string; state: string}>(
                'SELECT job_id, state FROM image_processing_tasks WHERE id = ?',
                [oldTask.id],
                db,
            ),
        ).toEqual({job_id: job.id, state: 'ready'})
    })

    it('processes a queued upload message that includes an ignored legacy runId field', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'outbox-legacy-run-message',
            bytes: await pngBytes(),
            now,
        })
        const queued = firstQueuedMessage(setup.lanes)
        const legacy = {body: {...queued.body, runId: crypto.randomUUID()}} as QueuedMessage

        const delivery = await consumeQueued(setup.env, legacy)

        expect(delivery.ack).toHaveBeenCalledOnce()
        await expect(getImageUploadStatus(db, 'user-1', job.id)).resolves.toMatchObject({state: 'ready', error: null})
    })

    it('does not create another pending outbox row for a stale task that already has pending work', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'outbox-no-duplicate',
            bytes: await pngBytes(),
            now,
        })
        const task = await queryOne<{id: string}>('SELECT id FROM image_processing_tasks WHERE job_id = ?', [job.id], db)
        if (!task) throw new Error('Expected an image processing task')
        await db
            .prepare(
                "UPDATE image_queue_outbox SET state = 'pending', sent_at = NULL, next_attempt_at = '2999-01-01 00:00:00' WHERE task_id = ?",
            )
            .bind(task.id)
            .run()
        await db
            .prepare("UPDATE image_processing_tasks SET state = 'queued', last_enqueued_at = '2000-01-01 00:00:00' WHERE id = ?")
            .bind(task.id)
            .run()

        await reconcileImageUploads(setup.env, now)

        expect(await queryAll('SELECT id FROM image_queue_outbox WHERE task_id = ?', [task.id], db)).toHaveLength(1)
    })

    it('reconciles a deadline and due cleanup work', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'deadline-job',
            bytes: await pngBytes(),
            now,
        })
        await setup.mediaBucket.put('stale-output.avif', new Uint8Array([1]))
        await db
            .prepare(
                `INSERT INTO image_cleanup_tasks (id, job_id, bucket, object_key, state, not_before, created_at, updated_at)
             VALUES ('cleanup-1', ?, 'media', 'stale-output.avif', 'pending', ?, ?, ?)`,
            )
            .bind(job.id, '2026-09-04 11:00:00', '2026-09-04 11:00:00', '2026-09-04 11:00:00')
            .run()

        await reconcileImageUploads(setup.env, new Date(now.getTime() + 16 * 60 * 1_000))

        expect(await getImageUploadStatus(db, 'user-1', job.id)).toMatchObject({state: 'failed', error: {code: 'deadline_exceeded'}})
        expect(await setup.mediaBucket.get('stale-output.avif')).toBeNull()
        expect(setup.deadLetter.messages).toEqual([{body: expect.objectContaining({errorCode: 'deadline_exceeded', jobId: job.id})}])
        expect(await queryOne<{state: string}>('SELECT state FROM image_cleanup_tasks WHERE id = ?', ['cleanup-1'], db)).toEqual({
            state: 'done',
        })
    })

    it('keeps a failed task pending when the failure queue is unavailable and reports it during reconciliation', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv(() => new Response('invalid', {status: 422}))
        vi.mocked(setup.deadLetter.queue.send)
            .mockRejectedValueOnce(new Error('Failure queue unavailable'))
            .mockRejectedValueOnce(new Error('Failure queue unavailable'))
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

        try {
            const job = await createSquareImageUploadJob(setup.env, {
                userId: 'user-1',
                kind: 'user-profile',
                targetId: 'user-1',
                idempotencyKey: 'failure-report-recovery',
                bytes: await pngBytes(),
                now,
            })
            await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))

            expect(await queryAll<{message_id: string}>('SELECT message_id FROM admin_error_logs', [], db)).toHaveLength(1)
            expect(
                await queryOne<{failure_reported_at: string | null}>('SELECT failure_reported_at FROM image_processing_tasks', [], db),
            ).toEqual({failure_reported_at: null})
            await expect(retryImageUploadJob(setup.env, 'user-1', job.id, 'retry-before-report', now)).rejects.toBeInstanceOf(
                ImageUploadConflictError,
            )

            await reconcileImageUploads(setup.env, now)

            expect(setup.deadLetter.messages).toEqual([{body: expect.objectContaining({errorCode: 'invalid_image', jobId: job.id})}])
            expect(
                await queryOne<{failure_reported_at: string | null}>('SELECT failure_reported_at FROM image_processing_tasks', [], db),
            ).not.toEqual({failure_reported_at: null})
        } finally {
            error.mockRestore()
        }
    })

    it('marks a pending failure report and retries when no dead-letter producer is configured', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv(() => new Response('invalid', {status: 422}))
        vi.mocked(setup.deadLetter.queue.send).mockRejectedValueOnce(new Error('Failure queue unavailable'))
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

        try {
            const job = await createSquareImageUploadJob(setup.env, {
                userId: 'user-1',
                kind: 'user-profile',
                targetId: 'user-1',
                idempotencyKey: 'failure-report-without-dlq',
                bytes: await pngBytes(),
                now,
            })
            await consumeQueued(setup.env, firstQueuedMessage(setup.lanes))
            expect(
                await queryOne<{failure_reported_at: string | null}>('SELECT failure_reported_at FROM image_processing_tasks', [], db),
            ).toEqual({failure_reported_at: null})
            const noDlqEnv = {...setup.env, IMAGE_PROCESSING_DLQ: undefined} as unknown as Bindings

            const retried = await retryImageUploadJob(noDlqEnv, 'user-1', job.id, 'retry-without-dlq', now)

            expect(retried).toMatchObject({state: 'waiting'})
            expect(await queryAll<{message_id: string}>('SELECT message_id FROM admin_error_logs', [], db)).toHaveLength(1)
            expect(queuedMessages(setup.lanes)).toHaveLength(2)
        } finally {
            error.mockRestore()
        }
    })

    it('records cleanup failures and stops after three attempts', async () => {
        const setup = createEnv()
        vi.mocked(setup.sourceBucket.delete).mockRejectedValue(new Error('R2 delete failed'))
        await db
            .prepare(
                `INSERT INTO image_cleanup_tasks (id, bucket, object_key, state, not_before, created_at, updated_at)
             VALUES ('failed-cleanup', 'source', 'source.png', 'pending', ?, ?, ?)`,
            )
            .bind('2026-09-04 11:00:00', '2026-09-04 11:00:00', '2026-09-04 11:00:00')
            .run()

        await reconcileImageUploads(setup.env, now)
        await reconcileImageUploads(setup.env, now)
        await reconcileImageUploads(setup.env, now)

        expect(await queryOne<{state: string; attempts: number}>('SELECT state, attempts FROM image_cleanup_tasks', [], db)).toEqual({
            state: 'failed',
            attempts: 3,
        })
    })

    it('returns null for missing retry work and rejects invalid retry states', async () => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        await expect(retryImageUploadJob(setup.env, 'user-1', 'missing-job', 'retry-missing-job', now)).resolves.toBeNull()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'retry-edge',
            bytes: await pngBytes(),
            now,
        })
        await expect(retryImageUploadJob(setup.env, 'user-1', job.id, 'retry-active', now)).rejects.toBeInstanceOf(ImageUploadConflictError)
        await db.prepare(`UPDATE image_upload_jobs SET state = 'failed' WHERE id = ?`).bind(job.id).run()
        await db.prepare(`DELETE FROM image_processing_tasks WHERE job_id = ?`).bind(job.id).run()
        await expect(retryImageUploadJob(setup.env, 'user-1', job.id, 'retry-missing', now)).rejects.toThrow(
            'Image upload task was not found',
        )
    })

    it.each([true, false])('retries a failed task with a stored output key: %s', async (hasOutputKey) => {
        await seedUser({id: 'user-1'})
        const setup = createEnv()
        const job = await createSquareImageUploadJob(setup.env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'retry-output',
            bytes: await pngBytes(),
            now,
        })
        await db.prepare(`UPDATE image_upload_jobs SET state = 'failed' WHERE id = ?`).bind(job.id).run()
        await db
            .prepare(`UPDATE image_processing_tasks SET state = 'failed', output_json = ? WHERE job_id = ?`)
            .bind(JSON.stringify(hasOutputKey ? {objectKey: 'old-output.avif'} : {}), job.id)
            .run()

        await retryImageUploadJob(setup.env, 'user-1', job.id, 'retry-output-key', now)

        expect(
            await queryAll<{bucket: string; object_key: string}>(
                'SELECT bucket, object_key FROM image_cleanup_tasks ORDER BY bucket',
                [],
                db,
            ),
        ).toEqual(
            hasOutputKey
                ? [
                      {bucket: 'media', object_key: 'old-output.avif'},
                      {bucket: 'source', object_key: thumbnailOriginalObjectKey('old-output.avif')},
                  ]
                : [],
        )
    })

    it('restarts every unfinished task in a failed gallery pair', async () => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'character-1', userId: 'user-1'})
        const setup = createEnv()
        const sources = []

        for (const rating of ['sfw', 'nsfw'] as const) {
            const objectKey = `image-staging/${characterMediaImageObjectKey(
                'user-1',
                'character-1',
                'media-retry',
                `${rating}-source`,
                rating,
                'image/png',
            )}`
            const bytes = await pngBytes(100, 80)
            await setup.sourceBucket.put(objectKey, bytes)
            sources.push({
                rating,
                objectKey,
                contentType: 'image/png',
                byteSize: bytes.byteLength,
                width: 100,
                height: 80,
                displayWidth: 100,
                displayHeight: 80,
            })
        }

        const job = await createGalleryImageUploadJob(setup.env, {
            userId: 'user-1',
            characterId: 'character-1',
            mediaId: 'media-retry',
            idempotencyKey: 'gallery-pair-retry',
            sfwArtist: '',
            nsfwArtist: '',
            sources,
            now,
        })
        await db.prepare(`UPDATE image_upload_jobs SET state = 'failed' WHERE id = ?`).bind(job.id).run()
        await db
            .prepare(
                `UPDATE image_processing_tasks
                 SET state = CASE WHEN recipe = 'gallery-sfw-v1' THEN 'failed' ELSE 'queued' END,
                     sharp_attempts = CASE WHEN recipe = 'gallery-sfw-v1' THEN 3 ELSE 0 END
                 WHERE job_id = ?`,
            )
            .bind(job.id)
            .run()

        await retryImageUploadJob(setup.env, 'user-1', job.id, 'gallery-retry-run', now)

        expect(
            await queryAll<{state: string; sharp_attempts: number}>(
                "SELECT state, sharp_attempts FROM image_processing_tasks WHERE state != 'ready' ORDER BY recipe",
                [],
                db,
            ),
        ).toEqual([
            {state: 'queued', sharp_attempts: 0},
            {state: 'queued', sharp_attempts: 0},
        ])
        expect(
            await queryAll<{output_json: string}>(
                "SELECT output_json FROM image_processing_tasks WHERE state = 'ready' ORDER BY output_json",
                [],
                db,
            ),
        ).toEqual([{output_json: '{"rating":"retired"}'}, {output_json: '{"rating":"retired"}'}])
        expect(await queryOne<{generation: number}>('SELECT generation FROM image_upload_jobs WHERE id = ?', [job.id], db)).toEqual({
            generation: 2,
        })
        const queued = queuedMessages(setup.lanes)
        expect(queued).toHaveLength(4)
        for (const message of queued.slice(-2)) await consumeQueued(setup.env, message)
        await expect(getImageUploadStatus(db, 'user-1', job.id)).resolves.toMatchObject({state: 'ready', error: null})
        expect(await queryOne<{id: string}>('SELECT id FROM character_media WHERE id = ?', ['media-retry'], db)).toEqual({
            id: 'media-retry',
        })
    })
    it('rejects a square upload when the account is at the active job limit', async () => {
        await seedUser({id: 'user-1'})
        await seedJobHistory('user-1', 25, 'queued', '2026-09-04 11:00:00')
        const {env, mediaBucket} = createEnv()

        await expect(
            createSquareImageUploadJob(env, {
                userId: 'user-1',
                kind: 'user-profile',
                targetId: 'user-1',
                idempotencyKey: 'over-limit-key',
                bytes: await pngBytes(),
                now,
            }),
        ).rejects.toThrow(/in progress/)

        expect(await countRows('image_upload_jobs')).toBe(25)
        expect(await mediaBucket.list()).toHaveProperty('objects.length', 0)
    })

    it('rejects a square upload when the account is over the daily quota', async () => {
        await seedUser({id: 'user-1'})
        await seedJobHistory('user-1', 500, 'ready', '2026-09-04 11:00:00')
        const {env, mediaBucket} = createEnv()

        await expect(
            createSquareImageUploadJob(env, {
                userId: 'user-1',
                kind: 'user-profile',
                targetId: 'user-1',
                idempotencyKey: 'quota-key',
                bytes: await pngBytes(),
                now,
            }),
        ).rejects.toThrow(/per day/)

        expect(await countRows('image_upload_jobs')).toBe(500)
        expect(await mediaBucket.list()).toHaveProperty('objects.length', 0)
    })

    it('returns the existing job when an idempotent square replay arrives at the limit', async () => {
        await seedUser({id: 'user-1'})
        await db
            .prepare(
                `INSERT INTO image_upload_jobs (
                 id, user_id, target_type, target_id, state, idempotency_key, request_json, deadline_at, created_at, updated_at
             )
             VALUES ('replay-job', 'user-1', 'user_profile', 'user-1', 'queued', 'replay-key',
                     '{"kind":"user-profile","targetId":"user-1"}', '2026-09-04 12:15:00', '2026-09-04 11:00:00', '2026-09-04 11:00:00')`,
            )
            .run()
        await seedJobHistory('user-1', 24, 'queued', '2026-09-04 11:00:00')
        const {env} = createEnv()

        const job = await createSquareImageUploadJob(env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'replay-key',
            bytes: await pngBytes(),
            now,
        })

        expect(job.id).toBe('replay-job')
        expect(await countRows('image_upload_jobs')).toBe(25)
    })

    it('rejects a gallery upload when the account is over the daily quota', async () => {
        await seedUser({id: 'user-1'})
        await seedCharacter({id: 'char-1', userId: 'user-1'})
        await seedJobHistory('user-1', 500, 'ready', '2026-09-04 11:00:00')
        const {env, mediaBucket} = createEnv()
        const sourceKey = 'image-staging/gallery-quota.png'
        await mediaBucket.put(sourceKey, new Uint8Array([1]))

        await expect(
            createGalleryImageUploadJob(env, {
                userId: 'user-1',
                characterId: 'char-1',
                mediaId: 'media-1',
                idempotencyKey: 'gallery-quota-key',
                sfwArtist: 'artist',
                nsfwArtist: '',
                sources: [
                    {
                        rating: 'sfw',
                        objectKey: sourceKey,
                        contentType: 'image/png',
                        byteSize: 1,
                        width: 100,
                        height: 100,
                        displayWidth: 100,
                        displayHeight: 100,
                    },
                ],
                now,
            }),
        ).rejects.toThrow(/per day/)

        expect(await countRows('image_upload_jobs')).toBe(500)
        expect(await mediaBucket.list()).toHaveProperty('objects.length', 0)
    })

    it('rejects a retry when the account is at the active job limit', async () => {
        await seedUser({id: 'user-1'})
        const {env} = createEnv()
        const job = await createSquareImageUploadJob(env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'fail-then-limit-key',
            bytes: await pngBytes(),
            now,
        })
        await db.prepare(`UPDATE image_upload_jobs SET state = 'failed' WHERE id = ?`).bind(job.id).run()
        await seedJobHistory('user-1', 25, 'queued', '2026-09-04 11:00:00')

        await expect(retryImageUploadJob(env, 'user-1', job.id, 'retry-at-limit', now)).rejects.toThrow(/in progress/)
        await expect(retryImageUploadJob(env, 'user-1', job.id, 'retry-at-limit', now)).rejects.toThrow(/in progress/)

        const stored = await queryOne<{state: string; generation: number; last_retry_idempotency_key: string | null}>(
            'SELECT state, generation, last_retry_idempotency_key FROM image_upload_jobs WHERE id = ?',
            [job.id],
            db,
        )
        expect(stored?.state).toBe('failed')
        expect(stored?.generation).toBe(1)
        expect(stored?.last_retry_idempotency_key).toBeNull()
    })

    it('replays a concurrent same-key retry while the other retry activates the job', async () => {
        await seedUser({id: 'user-1'})
        const {env} = createEnv()
        const job = await createSquareImageUploadJob(env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'same-key-race-key',
            bytes: await pngBytes(),
            now,
        })
        await db.prepare(`UPDATE image_upload_jobs SET state = 'failed' WHERE id = ?`).bind(job.id).run()

        const [first, second] = await Promise.all([
            retryImageUploadJob(env, 'user-1', job.id, 'same-key-race', now),
            retryImageUploadJob(env, 'user-1', job.id, 'same-key-race', now),
        ])

        if (!first || !second) throw new Error('Expected both same-key retries to return a status')
        expect(first.state).toBe('waiting')
        expect(second.state).toBe('waiting')
        const stored = await queryOne<{state: string; generation: number}>(
            'SELECT state, generation FROM image_upload_jobs WHERE id = ?',
            [job.id],
            db,
        )
        expect(stored?.state).toBe('queued')
        expect(stored?.generation).toBe(2)
    })

    it('retries a failed job when the retry stays within the active job limit', async () => {
        await seedUser({id: 'user-1'})
        const {env} = createEnv()
        const job = await createSquareImageUploadJob(env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'fail-then-retry-key',
            bytes: await pngBytes(),
            now,
        })
        await db.prepare(`UPDATE image_upload_jobs SET state = 'failed' WHERE id = ?`).bind(job.id).run()
        await seedJobHistory('user-1', 24, 'queued', '2026-09-04 11:00:00')

        await retryImageUploadJob(env, 'user-1', job.id, 'retry-below-limit', now)

        const stored = await queryOne<{state: string; generation: number; last_retry_idempotency_key: string | null}>(
            'SELECT state, generation, last_retry_idempotency_key FROM image_upload_jobs WHERE id = ?',
            [job.id],
            db,
        )
        expect(stored?.state).toBe('queued')
        expect(stored?.generation).toBe(2)
        expect(stored?.last_retry_idempotency_key).toBe('retry-below-limit')
    })

    it('purges terminal upload jobs after the retention window', async () => {
        await seedUser({id: 'user-1'})
        const {env} = createEnv()
        const job = await createSquareImageUploadJob(env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'old-job-key',
            bytes: await pngBytes(),
            now,
        })
        const source = await queryOne<{id: string; object_key: string}>(
            'SELECT id, object_key FROM image_upload_sources WHERE job_id = ?',
            [job.id],
            db,
        )
        const task = await queryOne<{id: string}>('SELECT id FROM image_processing_tasks WHERE job_id = ?', [job.id], db)
        if (!source || !task) throw new Error('Expected the upload job to have a source and a task')
        await db.batch([
            db
                .prepare(
                    `INSERT INTO image_processing_attempts (id, task_id, attempt_number, container_id, state, created_at)
                 VALUES ('attempt-1', ?, 1, 'pool', 'ready', '2026-08-20 00:00:00')`,
                )
                .bind(task.id),
            db
                .prepare(
                    `INSERT INTO image_upload_parts (source_id, part_number, etag, created_at) VALUES (?, 1, 'etag', '2026-08-20 00:00:00')`,
                )
                .bind(source.id),
            db
                .prepare(
                    `INSERT INTO image_cleanup_tasks (id, job_id, bucket, object_key, state, not_before, created_at, updated_at)
                 VALUES ('cleanup-done', ?, 'source', ?, 'done', '2026-08-20 00:00:00', '2026-08-20 00:00:00', '2026-08-20 00:00:00')`,
                )
                .bind(job.id, source.object_key),
            db.prepare(`UPDATE image_upload_jobs SET state = 'ready', updated_at = '2026-08-20 00:00:00' WHERE id = ?`).bind(job.id),
        ])

        await reconcileImageUploads(env, now)

        expect(await countRows('image_upload_jobs')).toBe(0)
        expect(await countRows('image_upload_sources')).toBe(0)
        expect(await countRows('image_processing_tasks')).toBe(0)
        expect(await countRows('image_processing_attempts')).toBe(0)
        expect(await countRows('image_queue_outbox')).toBe(0)
        expect(await countRows('image_upload_parts')).toBe(0)
        expect(await countRows('image_cleanup_tasks')).toBe(0)
    })

    it('schedules cleanup for staged sources when purging an expired failed job', async () => {
        await seedUser({id: 'user-1'})
        const {env} = createEnv()
        const job = await createSquareImageUploadJob(env, {
            userId: 'user-1',
            kind: 'user-profile',
            targetId: 'user-1',
            idempotencyKey: 'expired-failed-source-key',
            bytes: await pngBytes(),
            now,
        })
        const source = await queryOne<{object_key: string}>('SELECT object_key FROM image_upload_sources WHERE job_id = ?', [job.id], db)
        if (!source) throw new Error('Expected the upload job to have a staged source')
        await db
            .prepare(`UPDATE image_upload_jobs SET state = 'failed', updated_at = '2026-08-20 00:00:00' WHERE id = ?`)
            .bind(job.id)
            .run()

        await reconcileImageUploads(env, now)

        expect(await queryAll<{object_key: string; state: string}>('SELECT object_key, state FROM image_cleanup_tasks', [], db)).toEqual([
            {object_key: source.object_key, state: 'pending'},
        ])
        expect(await countRows('image_upload_jobs')).toBe(1)
        expect(await env.MEDIA_BUCKET.get(source.object_key)).not.toBeNull()

        await reconcileImageUploads(env, new Date(now.getTime() + 61 * 60 * 1000))

        expect(await env.MEDIA_BUCKET.get(source.object_key)).toBeNull()
        expect(await countRows('image_upload_jobs')).toBe(0)
        expect(await countRows('image_upload_sources')).toBe(0)
        expect(await queryAll<{state: string}>('SELECT state FROM image_cleanup_tasks', [], db)).toEqual([{state: 'done'}])
    })
    it('deletes expired jobs only after every staged source has a cleanup row', async () => {
        await seedUser({id: 'user-1'})
        const {env} = createEnv()
        await db.batch([
            db.prepare(
                `WITH RECURSIVE seq(n) AS (
                     SELECT 1
                     UNION ALL
                     SELECT n + 1 FROM seq WHERE n < 51
                 )
                 INSERT INTO image_upload_jobs (
                     id, user_id, target_type, target_id, state, idempotency_key, request_json, deadline_at, created_at, updated_at
                 )
                 SELECT 'bulk-' || n, 'user-1', 'user_profile', 'user-1', 'failed', 'bulk-key-' || n,
                        '{"kind":"user-profile"}', '2026-09-04 12:15:00', '2026-08-01 00:00:00', '2026-08-20 00:00:00'
                 FROM seq`,
            ),
            db.prepare(
                `WITH RECURSIVE seq(n) AS (
                     SELECT 1
                     UNION ALL
                     SELECT n + 1 FROM seq WHERE n < 51
                 )
                 INSERT INTO image_upload_sources (
                     id, job_id, state, object_key, content_type, created_at, updated_at
                 )
                 SELECT 'bulk-src-' || n, 'bulk-' || n, 'ready', 'image-sources/bulk-' || n || '.png', 'image/png',
                        '2026-08-01 00:00:00', '2026-08-20 00:00:00'
                 FROM seq`,
            ),
        ])

        await reconcileImageUploads(env, now)

        expect(await countRows('image_upload_jobs')).toBe(51)
        expect(await countRows('image_upload_sources')).toBe(51)
        expect(await countRows('image_cleanup_tasks')).toBe(50)

        await reconcileImageUploads(env, now)

        expect(await countRows('image_upload_jobs')).toBe(51)
        expect(await countRows('image_upload_sources')).toBe(51)
        expect(await countRows('image_cleanup_tasks')).toBe(51)
    })

    it('keeps terminal upload jobs within retention or awaiting cleanup', async () => {
        await seedUser({id: 'user-1'})
        const {env} = createEnv()
        await db.batch([
            db.prepare(
                `INSERT INTO image_upload_jobs (
                     id, user_id, target_type, target_id, state, idempotency_key, request_json, deadline_at, created_at, updated_at
                 )
                 VALUES ('recent-ready', 'user-1', 'user_profile', 'user-1', 'ready', 'recent-ready-key',
                         '{"kind":"user-profile"}', '2026-09-04 12:15:00', '2026-09-01 00:00:00', '2026-09-01 00:00:00')`,
            ),
            db.prepare(
                `INSERT INTO image_upload_jobs (
                     id, user_id, target_type, target_id, state, idempotency_key, request_json, deadline_at, created_at, updated_at
                 )
                 VALUES ('awaiting-cleanup', 'user-1', 'user_profile', 'user-1', 'canceled', 'awaiting-key',
                         '{"kind":"user-profile"}', '2026-09-04 12:15:00', '2026-08-01 00:00:00', '2026-08-20 00:00:00')`,
            ),
            db.prepare(
                `INSERT INTO image_cleanup_tasks (id, job_id, bucket, object_key, state, not_before, created_at, updated_at)
                 VALUES ('cleanup-pending', 'awaiting-cleanup', 'source', 'image-sources/awaiting.png', 'pending',
                         '2026-09-04 13:00:00', '2026-08-20 00:00:00', '2026-08-20 00:00:00')`,
            ),
            db.prepare(
                `INSERT INTO image_cleanup_tasks (id, job_id, bucket, object_key, state, not_before, created_at, updated_at)
                 VALUES ('cleanup-failed', 'awaiting-cleanup', 'media', 'media/undeleted.png', 'failed',
                         '2026-08-21 00:00:00', '2026-08-20 00:00:00', '2026-08-21 00:00:00')`,
            ),
            db.prepare(
                `INSERT INTO image_upload_sources (id, job_id, state, object_key, content_type, created_at, updated_at)
                 VALUES ('recent-source', 'recent-ready', 'ready', 'image-sources/recent.png', 'image/png',
                         '2026-09-01 00:00:00', '2026-09-01 00:00:00')`,
            ),
            db.prepare(
                `INSERT INTO image_processing_tasks (id, job_id, source_id, run_id, recipe, container_slot, state, created_at, updated_at)
                 VALUES ('recent-task', 'recent-ready', 'recent-source', 'recent-run', 'user-profile-v1', 0, 'ready',
                         '2026-09-01 00:00:00', '2026-09-01 00:00:00')`,
            ),
            db.prepare(
                `INSERT INTO image_processing_attempts (id, task_id, attempt_number, container_id, state, created_at)
                 VALUES ('recent-attempt', 'recent-task', 1, 'pool', 'ready', '2026-09-01 00:00:00')`,
            ),
            db.prepare(
                `INSERT INTO image_queue_outbox (id, task_id, container_slot, state, next_attempt_at, created_at, sent_at)
                 VALUES ('recent-outbox', 'recent-task', 0, 'sent', '2026-09-01 00:00:00', '2026-09-01 00:00:00', '2026-09-01 00:00:00')`,
            ),
            db.prepare(
                `INSERT INTO image_upload_parts (source_id, part_number, etag, created_at)
                 VALUES ('recent-source', 1, 'etag', '2026-09-01 00:00:00')`,
            ),
        ])

        await reconcileImageUploads(env, now)

        const ids = await queryAll<{id: string}>('SELECT id FROM image_upload_jobs ORDER BY id', [], db)
        expect(ids.map((row) => row.id)).toEqual(['awaiting-cleanup', 'recent-ready'])
        expect(await queryAll<{id: string}>('SELECT id FROM image_upload_sources', [], db)).toEqual([{id: 'recent-source'}])
        expect(await queryAll<{id: string}>('SELECT id FROM image_processing_tasks', [], db)).toEqual([{id: 'recent-task'}])
        expect(await queryAll<{id: string}>('SELECT id FROM image_processing_attempts', [], db)).toEqual([{id: 'recent-attempt'}])
        expect(await queryAll<{id: string}>('SELECT id FROM image_queue_outbox', [], db)).toEqual([{id: 'recent-outbox'}])
        expect(
            await queryAll<{source_id: string; part_number: number}>('SELECT source_id, part_number FROM image_upload_parts', [], db),
        ).toEqual([{source_id: 'recent-source', part_number: 1}])
        expect(await queryAll<{id: string; state: string}>('SELECT id, state FROM image_cleanup_tasks ORDER BY id', [], db)).toEqual([
            {id: 'cleanup-failed', state: 'failed'},
            {id: 'cleanup-pending', state: 'pending'},
        ])
    })
})

async function seedJobHistory(userId: string, count: number, state: 'ready' | 'queued', createdAt: string): Promise<void> {
    await db
        .prepare(
            `WITH RECURSIVE seq(n) AS (
                 SELECT 1
                 UNION ALL
                 SELECT n + 1 FROM seq WHERE n < ?
             )
             INSERT INTO image_upload_jobs (
                 id, user_id, target_type, target_id, state, idempotency_key, request_json, deadline_at, created_at, updated_at
             )
             SELECT 'seed-' || ? || '-' || n, ?, 'user_profile', ?, ?, 'seed-' || ? || '-key-' || n,
                    '{"kind":"user-profile"}', '2026-09-04 12:15:00', ?, ?
             FROM seq`,
        )
        .bind(count, state, userId, userId, state, state, createdAt, createdAt)
        .run()
}
