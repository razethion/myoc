import {describe, expect, it, vi} from 'vitest'
import {createCsrfToken} from '../../lib/auth/session'
import {countRows, queryOne, seedAuthenticatedUser, seedFolder, useTestDatabase} from '../../test/d1'
import {createPngFile} from '../../test/imageFixtures'
import {createMockR2Bucket} from '../../test/mockR2'
import {createAllowingImageUploadRateLimits, createMockRateLimit} from '../../test/mockRateLimit'
import type {Bindings} from '../../types/bindings'
import {apiRoutes} from '../api'

const db = useTestDatabase()
const sessionToken = 'image-upload-session'

function createQueue(): Queue {
    return {send: vi.fn(async () => undefined)} as unknown as Queue
}

function createEnv(overrides: Partial<Bindings> = {}): Bindings {
    return {
        DB: db,
        IMAGE_PROCESSING_INTERNAL_RATE_LIMITER: createMockRateLimit(),
        IMAGE_PROCESSING_QUEUE: createQueue(),
        MEDIA_BUCKET: createMockR2Bucket(),
        MEDIA_PUBLIC_BASE_URL: 'https://m.myoc.art',
        ...createAllowingImageUploadRateLimits(),
        ...overrides,
    } as unknown as Bindings
}

async function postUpload(env: Bindings, options: {form?: FormData; idempotencyKey?: string; authenticated?: boolean} = {}) {
    const form = options.form ?? validForm()
    const authenticated = options.authenticated ?? true
    return apiRoutes.request(
        'https://example.com/image-uploads',
        {
            method: 'POST',
            body: form,
            headers: {
                ...(authenticated
                    ? {
                          cookie: `myoc_session=${sessionToken}`,
                          'x-csrf-token': await createCsrfToken(sessionToken),
                      }
                    : {}),
                ...(options.idempotencyKey === undefined
                    ? {'idempotency-key': 'route-upload-key'}
                    : options.idempotencyKey
                      ? {'idempotency-key': options.idempotencyKey}
                      : {}),
            },
        },
        env,
    )
}

function validForm(): FormData {
    const form = new FormData()
    form.set('kind', 'user-profile')
    form.set('targetId', 'user-1')
    form.set('batchId', 'batch-1')
    form.set('source', createPngFile(512, 512))
    return form
}

describe('image upload API', () => {
    it('requires authentication', async () => {
        const response = await postUpload(createEnv(), {authenticated: false})
        expect(response.status).toBe(401)
        expect(await response.json()).toEqual({error: 'Authentication required'})
    })

    it.each([
        ['GET', '/image-uploads/missing'],
        ['POST', '/image-uploads/missing/retry'],
        ['DELETE', '/image-uploads/missing'],
        ['GET', '/image-upload-batches/missing'],
    ])('requires authentication for %s %s', async (method, path) => {
        const response = await apiRoutes.request(`https://example.com${path}`, {method}, createEnv())
        expect(response.status).toBe(401)
    })

    it('scopes internal queue handoff to the service binding, pending outbox work, and rate limits', async () => {
        const processingQueue = createQueue()
        const env = createEnv({IMAGE_PROCESSING_QUEUE: processingQueue})
        const headers = {'content-type': 'application/json'}
        const unknownMessage = {version: 1, kind: 'upload', taskId: crypto.randomUUID(), runId: crypto.randomUUID()}

        const external = await apiRoutes.request(
            'https://example.com/internal/image-queue/upload',
            {method: 'POST', headers, body: JSON.stringify(unknownMessage)},
            env,
        )
        expect(external.status).toBe(404)
        expect(vi.mocked(processingQueue.send)).not.toHaveBeenCalled()

        const noOutbox = await apiRoutes.request(
            'https://myoc-backend/internal/image-queue/upload',
            {method: 'POST', headers, body: JSON.stringify({outboxId: crypto.randomUUID(), message: unknownMessage})},
            env,
        )
        expect(noOutbox.status).toBe(409)
        expect(vi.mocked(processingQueue.send)).not.toHaveBeenCalled()

        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        const seedEnv = createEnv({IMAGE_PROCESSING_QUEUE: createQueue()})
        const created = (await (await postUpload(seedEnv)).json()) as {job: {id: string}}
        const task = await queryOne<{id: string; run_id: string}>(
            'SELECT id, run_id FROM image_processing_tasks WHERE job_id = ?',
            [created.job.id],
            db,
        )
        if (!task) throw new Error('Expected an image processing task')
        const taskId = task.id
        const outbox = await queryOne<{id: string}>('SELECT id FROM image_queue_outbox WHERE task_id = ?', [taskId], db)
        if (!outbox) throw new Error('Expected an image queue outbox row')
        const uploadMessage = {version: 1, kind: 'upload', taskId, runId: task.run_id}
        const handoffBody = JSON.stringify({outboxId: outbox.id, message: uploadMessage})
        await db
            .prepare("UPDATE image_queue_outbox SET state = 'pending', next_attempt_at = '2000-01-01 00:00:00' WHERE task_id = ?")
            .bind(taskId)
            .run()

        const missingRun = await apiRoutes.request(
            'https://myoc-backend/internal/image-queue/upload',
            {method: 'POST', headers, body: JSON.stringify({outboxId: outbox.id, message: {version: 1, kind: 'upload', taskId}})},
            env,
        )
        expect(missingRun.status).toBe(400)
        expect(vi.mocked(processingQueue.send)).not.toHaveBeenCalled()

        const staleRun = await apiRoutes.request(
            'https://myoc-backend/internal/image-queue/upload',
            {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    outboxId: outbox.id,
                    message: {...uploadMessage, runId: crypto.randomUUID()},
                }),
            },
            env,
        )
        expect(staleRun.status).toBe(409)
        expect(vi.mocked(processingQueue.send)).not.toHaveBeenCalled()

        const maintenance = await apiRoutes.request(
            'https://myoc-backend/internal/image-queue/upload',
            {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    outboxId: outbox.id,
                    message: {version: 1, kind: 'media-regeneration', taskId, runId: 'run-1'},
                }),
            },
            env,
        )
        expect(maintenance.status).toBe(400)
        expect(vi.mocked(processingQueue.send)).not.toHaveBeenCalled()

        const acceptedUpload = await apiRoutes.request(
            'https://myoc-backend/internal/image-queue/upload',
            {method: 'POST', headers, body: handoffBody},
            env,
        )
        expect(acceptedUpload.status).toBe(202)
        expect(vi.mocked(processingQueue.send)).toHaveBeenCalledWith(uploadMessage, {contentType: 'json'})
        await expect(queryOne('SELECT state FROM image_queue_outbox WHERE task_id = ?', [taskId], db)).resolves.toEqual({
            state: 'sent',
        })

        const duplicate = await apiRoutes.request(
            'https://myoc-backend/internal/image-queue/upload',
            {method: 'POST', headers, body: handoffBody},
            env,
        )
        expect(duplicate.status).toBe(409)

        await db
            .prepare(
                "UPDATE image_queue_outbox SET state = 'pending', sent_at = NULL, next_attempt_at = '2999-01-01 00:00:00' WHERE task_id = ?",
            )
            .bind(taskId)
            .run()
        vi.mocked(processingQueue.send).mockClear()
        const notDue = await apiRoutes.request(
            'https://myoc-backend/internal/image-queue/upload',
            {method: 'POST', headers, body: handoffBody},
            env,
        )
        expect(notDue.status).toBe(409)
        expect(vi.mocked(processingQueue.send)).not.toHaveBeenCalled()

        await db
            .prepare(
                "UPDATE image_queue_outbox SET state = 'pending', sent_at = NULL, next_attempt_at = '2000-01-01 00:00:00' WHERE task_id = ?",
            )
            .bind(taskId)
            .run()
        const unavailableEnv = createEnv({
            IMAGE_PROCESSING_QUEUE: {
                send: vi.fn(async () => {
                    throw new Error('queue unavailable')
                }),
            } as unknown as Bindings['IMAGE_PROCESSING_QUEUE'],
        })
        const unavailable = await apiRoutes.request(
            'https://myoc-backend/internal/image-queue/upload',
            {method: 'POST', headers, body: handoffBody},
            unavailableEnv,
        )
        expect(unavailable.status).toBe(503)
        await expect(unavailable.json()).resolves.toEqual({error: 'Image processing queue is unavailable'})
        await expect(queryOne('SELECT state, sent_at FROM image_queue_outbox WHERE task_id = ?', [taskId], db)).resolves.toEqual({
            state: 'pending',
            sent_at: null,
        })

        const limitedEnv = createEnv({
            IMAGE_PROCESSING_QUEUE: processingQueue,
            IMAGE_PROCESSING_INTERNAL_RATE_LIMITER: createMockRateLimit(false),
        })
        const limited = await apiRoutes.request(
            'https://myoc-backend/internal/image-queue/upload',
            {method: 'POST', headers, body: handoffBody},
            limitedEnv,
        )
        expect(limited.status).toBe(429)
        expect(limited.headers.get('retry-after')).toBe('60')
    })

    it('claims due handoff rows once under concurrent requests', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        const seedEnv = createEnv({IMAGE_PROCESSING_QUEUE: createQueue()})
        const created = (await (await postUpload(seedEnv)).json()) as {job: {id: string}}
        const task = await queryOne<{id: string; run_id: string}>(
            'SELECT id, run_id FROM image_processing_tasks WHERE job_id = ?',
            [created.job.id],
            db,
        )
        if (!task) throw new Error('Expected an image processing task')
        await db
            .prepare(
                "UPDATE image_queue_outbox SET state = 'pending', sent_at = NULL, next_attempt_at = '2000-01-01 00:00:00' WHERE task_id = ?",
            )
            .bind(task.id)
            .run()
        const outboxRow = await queryOne<{id: string}>('SELECT id FROM image_queue_outbox WHERE task_id = ?', [task.id], db)
        if (!outboxRow) throw new Error('Expected an image queue outbox row')
        const processingQueue = createQueue()
        const env = createEnv({IMAGE_PROCESSING_QUEUE: processingQueue})
        const uploadMessage = {version: 1, kind: 'upload', taskId: task.id, runId: task.run_id}
        const handoffBody = JSON.stringify({outboxId: outboxRow.id, message: uploadMessage})
        const headers = {'content-type': 'application/json'}

        const responses = await Promise.all([
            apiRoutes.request('https://myoc-backend/internal/image-queue/upload', {method: 'POST', headers, body: handoffBody}, env),
            apiRoutes.request('https://myoc-backend/internal/image-queue/upload', {method: 'POST', headers, body: handoffBody}, env),
        ])

        expect(responses.map((response) => response.status).sort()).toEqual([202, 409])
        expect(vi.mocked(processingQueue.send)).toHaveBeenCalledOnce()
        const outboxState = await queryOne<{state: string; sent_at: string | null}>(
            'SELECT state, sent_at FROM image_queue_outbox WHERE task_id = ?',
            [task.id],
            db,
        )
        expect(outboxState?.state).toBe('sent')
        expect(outboxState?.sent_at).not.toBeNull()
    })

    it('creates, reads, caches, lists, and cancels an upload job', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        const env = createEnv()
        const createdResponse = await postUpload(env)
        expect(createdResponse.status).toBe(202)
        const created = (await createdResponse.json()) as {job: {id: string; state: string}; statusUrl: string}
        expect(created.job.state).toBe('waiting')
        const routePath = created.statusUrl.replace(/^\/api/, '')

        const statusResponse = await apiRoutes.request(
            `https://example.com${routePath}`,
            {
                headers: {cookie: `myoc_session=${sessionToken}`},
            },
            env,
        )
        expect(statusResponse.status).toBe(200)
        const etag = statusResponse.headers.get('etag')
        expect(etag).toMatch(/^W\/"\w+"$/)
        if (!etag) throw new Error('Expected an ETag')

        const cachedResponse = await apiRoutes.request(
            `https://example.com${routePath}`,
            {
                headers: {cookie: `myoc_session=${sessionToken}`, 'if-none-match': etag},
            },
            env,
        )
        expect(cachedResponse.status).toBe(304)

        const batchResponse = await apiRoutes.request(
            'https://example.com/image-upload-batches/batch-1',
            {
                headers: {cookie: `myoc_session=${sessionToken}`},
            },
            env,
        )
        expect(batchResponse.status).toBe(200)
        expect((await batchResponse.json()) as {jobs: unknown[]}).toHaveProperty('jobs.length', 1)

        const canceledResponse = await apiRoutes.request(
            `https://example.com${routePath}`,
            {
                method: 'DELETE',
                headers: {
                    cookie: `myoc_session=${sessionToken}`,
                    'x-csrf-token': await createCsrfToken(sessionToken),
                },
            },
            env,
        )
        expect(canceledResponse.status).toBe(200)
        expect((await canceledResponse.json()) as {job: {state: string}}).toHaveProperty('job.state', 'canceled')
    })

    it('creates an upload job without a batch ID', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        const form = validForm()
        form.delete('batchId')

        const response = await postUpload(createEnv(), {form, idempotencyKey: 'upload-without-batch'})

        expect(response.status).toBe(202)
        expect((await response.json()) as {job: {batchId: string | null}}).toHaveProperty('job.batchId', null)
    })

    it.each([
        ['missing idempotency key', validForm(), '', 400],
        ['invalid fields', new FormData(), 'valid-key', 400],
        [
            'non-PNG source',
            (() => {
                const form = validForm()
                form.set('source', new File([new Uint8Array([1])], 'source.jpg', {type: 'image/jpeg'}))
                return form
            })(),
            'valid-key',
            400,
        ],
    ] as const)('rejects %s', async (_label, form, idempotencyKey, status) => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        const response = await postUpload(createEnv(), {form, idempotencyKey})
        expect(response.status).toBe(status)
    })

    it('rejects an oversized request and a PNG with invalid dimensions', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        const oversized = validForm()
        oversized.set('source', new File([new Uint8Array(3 * 1024 * 1024 + 128 * 1024)], 'large.png', {type: 'image/png'}))
        expect((await postUpload(createEnv(), {form: oversized})).status).toBe(413)

        const invalid = validForm()
        invalid.set('source', createPngFile(10, 10))
        expect((await postUpload(createEnv(), {form: invalid})).status).toBe(400)
    })

    it('propagates an unexpected source storage failure', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        const env = createEnv()
        vi.mocked(env.MEDIA_BUCKET.put).mockRejectedValueOnce(new Error('R2 unavailable'))
        await expect(postUpload(env)).resolves.toHaveProperty('status', 500)
    })

    it('returns conflict for an idempotency key that has different upload data', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        await seedFolder({id: 'folder-1', userId: 'user-1'})
        const env = createEnv()
        expect((await postUpload(env)).status).toBe(202)
        const form = validForm()
        form.set('kind', 'folder-image')
        form.set('targetId', 'folder-1')
        const response = await postUpload(env, {form})
        expect(response.status).toBe(409)
    })

    it('does not expose another user job or batch', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        await seedAuthenticatedUser({id: 'user-2'}, 'other-session')
        const env = createEnv()
        const created = (await (await postUpload(env)).json()) as {job: {id: string}}

        const status = await apiRoutes.request(
            `https://example.com/image-uploads/${created.job.id}`,
            {
                headers: {cookie: 'myoc_session=other-session'},
            },
            env,
        )
        expect(status.status).toBe(404)
        const batch = await apiRoutes.request(
            'https://example.com/image-upload-batches/batch-1',
            {
                headers: {cookie: 'myoc_session=other-session'},
            },
            env,
        )
        expect(await batch.json()).toEqual({jobs: []})
    })

    it('does not let another user retry or cancel an upload job', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        const otherSession = 'other-session'
        await seedAuthenticatedUser({id: 'user-2'}, otherSession)
        const env = createEnv()
        const created = (await (await postUpload(env)).json()) as {job: {id: string}}
        await db
            .prepare("UPDATE image_upload_jobs SET state = 'failed', error_code = 'processor_failed' WHERE id = ?")
            .bind(created.job.id)
            .run()

        const headers = {
            cookie: `myoc_session=${otherSession}`,
            'x-csrf-token': await createCsrfToken(otherSession),
        }
        const retry = await apiRoutes.request(
            `https://example.com/image-uploads/${created.job.id}/retry`,
            {method: 'POST', headers: {...headers, 'idempotency-key': 'other-user-retry'}},
            env,
        )
        const cancel = await apiRoutes.request(`https://example.com/image-uploads/${created.job.id}`, {method: 'DELETE', headers}, env)

        expect(retry.status).toBe(404)
        expect(cancel.status).toBe(404)
        const ownerStatus = await apiRoutes.request(
            `https://example.com/image-uploads/${created.job.id}`,
            {
                headers: {cookie: `myoc_session=${sessionToken}`},
            },
            env,
        )
        expect(ownerStatus.status).toBe(200)
        expect((await ownerStatus.json()) as {job: {state: string}}).toHaveProperty('job.state', 'failed')
    })

    it('retries a failed job once for each retry idempotency key', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        const env = createEnv()
        const created = (await (await postUpload(env)).json()) as {job: {id: string}}
        await db
            .prepare(
                `UPDATE image_upload_jobs SET state = 'failed', error_code = 'processor_failed', error_message = 'Failed' WHERE id = ?`,
            )
            .bind(created.job.id)
            .run()
        await db
            .prepare(`UPDATE image_processing_tasks SET state = 'failed', sharp_attempts = 3 WHERE job_id = ?`)
            .bind(created.job.id)
            .run()

        const response = await apiRoutes.request(
            `https://example.com/image-uploads/${created.job.id}/retry`,
            {
                method: 'POST',
                headers: {
                    cookie: `myoc_session=${sessionToken}`,
                    'idempotency-key': 'retry-route-key',
                    'x-csrf-token': await createCsrfToken(sessionToken),
                },
            },
            env,
        )
        expect(response.status).toBe(202)
        expect((await response.json()) as {job: {state: string}}).toHaveProperty('job.state', 'waiting')
        expect(await queryOne<{generation: number}>('SELECT generation FROM image_upload_jobs WHERE id = ?', [created.job.id], db)).toEqual(
            {
                generation: 2,
            },
        )
    })

    it('returns clear status and retry errors', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        const env = createEnv()
        const missing = await apiRoutes.request(
            `https://example.com/image-uploads/${crypto.randomUUID()}`,
            {
                headers: {cookie: `myoc_session=${sessionToken}`},
            },
            env,
        )
        expect(missing.status).toBe(404)

        const retry = await apiRoutes.request(
            `https://example.com/image-uploads/${crypto.randomUUID()}/retry`,
            {
                method: 'POST',
                headers: {
                    cookie: `myoc_session=${sessionToken}`,
                    'idempotency-key': 'retry-route-key',
                    'x-csrf-token': await createCsrfToken(sessionToken),
                },
            },
            env,
        )
        expect(retry.status).toBe(404)

        const invalidRetry = await apiRoutes.request(
            `https://example.com/image-uploads/${crypto.randomUUID()}/retry`,
            {
                method: 'POST',
                headers: {
                    cookie: `myoc_session=${sessionToken}`,
                    'idempotency-key': 'short',
                    'x-csrf-token': await createCsrfToken(sessionToken),
                },
            },
            env,
        )
        expect(invalidRetry.status).toBe(400)

        const created = (await (await postUpload(env, {idempotencyKey: 'active-retry-job'})).json()) as {job: {id: string}}
        const conflict = await apiRoutes.request(
            `https://example.com/image-uploads/${created.job.id}/retry`,
            {
                method: 'POST',
                headers: {
                    cookie: `myoc_session=${sessionToken}`,
                    'idempotency-key': 'active-retry-key',
                    'x-csrf-token': await createCsrfToken(sessionToken),
                },
            },
            env,
        )
        expect(conflict.status).toBe(409)

        await db.prepare(`UPDATE image_upload_jobs SET state = 'failed' WHERE id = ?`).bind(created.job.id).run()
        await db.prepare(`DELETE FROM image_processing_tasks WHERE job_id = ?`).bind(created.job.id).run()
        const systemFailure = await apiRoutes.request(
            `https://example.com/image-uploads/${created.job.id}/retry`,
            {
                method: 'POST',
                headers: {
                    cookie: `myoc_session=${sessionToken}`,
                    'idempotency-key': 'missing-task-retry',
                    'x-csrf-token': await createCsrfToken(sessionToken),
                },
            },
            env,
        )
        expect(systemFailure.status).toBe(500)

        const cancelHeaders = {
            cookie: `myoc_session=${sessionToken}`,
            'x-csrf-token': await createCsrfToken(sessionToken),
        }
        expect(
            (
                await apiRoutes.request(
                    `https://example.com/image-uploads/${created.job.id}`,
                    {method: 'DELETE', headers: cancelHeaders},
                    env,
                )
            ).status,
        ).toBe(200)
        expect(
            (
                await apiRoutes.request(
                    `https://example.com/image-uploads/${created.job.id}`,
                    {method: 'DELETE', headers: cancelHeaders},
                    env,
                )
            ).status,
        ).toBe(200)
        expect(
            (
                await apiRoutes.request(
                    `https://example.com/image-uploads/${crypto.randomUUID()}`,
                    {method: 'DELETE', headers: cancelHeaders},
                    env,
                )
            ).status,
        ).toBe(404)
    })
    it('rejects with 429 when the network rate limiter denies the upload', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        const env = createEnv({IMAGE_UPLOAD_NETWORK_RATE_LIMITER: createMockRateLimit(false)})

        const response = await postUpload(env)

        expect(response.status).toBe(429)
        expect(response.headers.get('retry-after')).toBe('60')
        expect(await response.json()).toEqual({error: 'Too many requests. Try again later.'})
        expect(await countRows('image_upload_jobs')).toBe(0)
    })

    it('rejects with 429 when the account rate limiter denies the upload', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        const env = createEnv({IMAGE_UPLOAD_ACCOUNT_RATE_LIMITER: createMockRateLimit(false)})

        expect((await postUpload(env)).status).toBe(429)
        expect(await countRows('image_upload_jobs')).toBe(0)
    })

    it('fails closed when an image upload rate-limit binding is missing', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        const env = {
            DB: db,
            IMAGE_PROCESSING_QUEUE: createQueue(),
            MEDIA_BUCKET: createMockR2Bucket(),
            MEDIA_PUBLIC_BASE_URL: 'https://m.myoc.art',
            IMAGE_UPLOAD_ACCOUNT_RATE_LIMITER: createMockRateLimit(),
        } as unknown as Bindings

        expect((await postUpload(env)).status).toBe(429)
        expect(await countRows('image_upload_jobs')).toBe(0)
    })

    it('rejects a new upload when the account is at the active job limit', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        await seedUploadJobs('user-1', 25, 'queued')

        const response = await postUpload(createEnv())

        expect(response.status).toBe(429)
        expect(response.headers.get('retry-after')).toBe('60')
        expect(((await response.json()) as {error: string}).error).toContain('in progress')
        expect(await countRows('image_upload_jobs')).toBe(25)
    })

    it('rejects a retry when the account is at the active job limit', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        const env = createEnv()
        const created = (await (await postUpload(env, {idempotencyKey: 'retry-limit-job'})).json()) as {job: {id: string}}
        await db
            .prepare(
                `UPDATE image_upload_jobs SET state = 'failed', error_code = 'processor_failed', error_message = 'Failed' WHERE id = ?`,
            )
            .bind(created.job.id)
            .run()
        await db
            .prepare(`UPDATE image_processing_tasks SET state = 'failed', sharp_attempts = 3 WHERE job_id = ?`)
            .bind(created.job.id)
            .run()
        await seedUploadJobs('user-1', 25, 'queued')

        const response = await apiRoutes.request(
            `https://example.com/image-uploads/${created.job.id}/retry`,
            {
                method: 'POST',
                headers: {
                    cookie: `myoc_session=${sessionToken}`,
                    'idempotency-key': 'retry-at-limit',
                    'x-csrf-token': await createCsrfToken(sessionToken),
                },
            },
            env,
        )

        expect(response.status).toBe(429)
        expect(((await response.json()) as {error: string}).error).toContain('in progress')
    })

    it('rejects a retry with 429 when the account rate limiter denies the request', async () => {
        await seedAuthenticatedUser({id: 'user-1'}, sessionToken)
        const env = createEnv()
        const created = (await (await postUpload(env, {idempotencyKey: 'retry-denied-job'})).json()) as {job: {id: string}}
        await db.prepare(`UPDATE image_upload_jobs SET state = 'failed' WHERE id = ?`).bind(created.job.id).run()
        const denied = createEnv({IMAGE_UPLOAD_ACCOUNT_RATE_LIMITER: createMockRateLimit(false)})

        const response = await apiRoutes.request(
            `https://example.com/image-uploads/${created.job.id}/retry`,
            {
                method: 'POST',
                headers: {
                    cookie: `myoc_session=${sessionToken}`,
                    'idempotency-key': 'retry-denied-key',
                    'x-csrf-token': await createCsrfToken(sessionToken),
                },
            },
            denied,
        )

        expect(response.status).toBe(429)
        expect(((await response.json()) as {error: string}).error).toBe('Too many requests. Try again later.')
    })
})

async function seedUploadJobs(userId: string, count: number, state: 'queued' | 'ready'): Promise<void> {
    const createdAt = new Date().toISOString().replace('T', ' ').slice(0, 19)
    const statements: D1PreparedStatement[] = []
    for (let index = 0; index < count; index += 1) {
        statements.push(
            db
                .prepare(
                    `INSERT INTO image_upload_jobs (
                     id, user_id, target_type, target_id, state, idempotency_key, request_json, deadline_at, created_at, updated_at
                 )
                 VALUES (?, ?, 'user_profile', ?, ?, ?, '{"kind":"user-profile"}', '2099-01-01 00:00:00', ?, ?)`,
                )
                .bind(`${state}-job-${index}`, userId, userId, state, `${state}-key-${index}`, createdAt, createdAt),
        )
    }
    await db.batch(statements)
}
