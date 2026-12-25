import {z} from 'zod'
import {recordAdminErrorLog} from '../admin/errorLog'
import {GALLERY_MAX_MEDIA_PER_CHARACTER} from '../gallery'
import type {ImageProcessingFailureMessage, ImageUploadProcessingMessage} from '../imageProcessing'
import {toSqlTimestamp} from '../session'
import type {MediaRuntimeBindings} from './bindings'
import {REVOCABLE_MEDIA_CACHE_CONTROL} from './cacheControl'
import {readGalleryImageDimensions} from './imageMetadata'
import {tagPngWithSrgbFixedLength} from './pngColorSpace'
import {
    GALLERY_NSFW_BLUR_CONTENT_TYPE,
    GALLERY_PREVIEW_CONTENT_TYPE,
    generateGalleryOutputsWithContainer,
    generateSquareImageWithContainer,
    PreviewContainerBusyError,
    PreviewValidationError,
} from './previewGeneration'
import {deleteR2Objects} from './r2Delete'
import {retainThumbnailOriginal, thumbnailOriginalObjectKey} from './thumbnailSources'
import {
    characterFolderImageObjectKey,
    characterMediaImageObjectKey,
    characterMediaImageUrl,
    characterMediaNsfwBlurImageObjectKey,
    characterMediaNsfwBlurImageUrl,
    characterMediaPreviewImageObjectKey,
    characterMediaPreviewImageUrl,
    characterProfileImageObjectKey,
    isAnimatedImageContentType,
    profilePhotoObjectKey,
} from './url'

const IMAGE_UPLOAD_DEADLINE_MS = 15 * 60 * 1_000
const IMAGE_FAILED_GALLERY_RETRY_RETENTION_MS = 24 * 60 * 60 * 1_000
const IMAGE_UPLOAD_RECONCILE_LIMIT = 50
// Animated AVIF previews can run two 300-second encode passes. Keep the lease
// longer than the worst case so reconciliation does not requeue a live task.
const IMAGE_TASK_LEASE_MS = 12 * 60 * 1_000
const IMAGE_TASK_MAX_SHARP_ATTEMPTS = 3
const IMAGE_TASK_STALE_MS = 2 * 60 * 1_000
export const IMAGE_OUTBOX_CLAIM_MS = 10_000
const IMAGE_OUTBOX_DEADLINE_RECOVERY_MS = 2 * 60_000
const IMAGE_CLEANUP_GRACE_MS = 60 * 60 * 1_000
const SQUARE_SOURCE_MAX_BYTES = 3 * 1024 * 1024
const IMAGE_UPLOAD_ACTIVE_JOB_LIMIT = 25
const IMAGE_UPLOAD_DAILY_JOB_LIMIT = 500
const IMAGE_UPLOAD_QUOTA_WINDOW_MS = 24 * 60 * 60 * 1_000
const IMAGE_UPLOAD_TERMINAL_RETENTION_MS = 7 * 24 * 60 * 60 * 1_000
const IMAGE_UPLOAD_ACTIVE_STATES_SQL = `'uploading', 'queued', 'processing', 'waiting_for_sources', 'publishing'`

export const ImageUploadKindSchema = z.enum(['gallery', 'user-profile', 'character-profile', 'folder-image'])
type ImageUploadKind = z.infer<typeof ImageUploadKindSchema>

type JobRow = {
    id: string
    user_id: string
    batch_id: string | null
    target_type: 'gallery_create' | 'gallery_replace' | 'user_profile' | 'character_profile' | 'folder_image'
    target_id: string
    state: ImageUploadInternalState
    generation: number
    idempotency_key: string
    last_retry_idempotency_key: string | null
    request_json: string
    result_json: string | null
    error_code: string | null
    error_message: string | null
    deadline_at: string
    created_at: string
    updated_at: string
}

type TaskRow = {
    id: string
    job_id: string
    source_id: string
    run_id: string
    recipe: 'gallery-sfw-v1' | 'gallery-nsfw-v1' | 'user-profile-v1' | 'character-profile-v1' | 'folder-image-v1'
    container_slot: 0 | 1 | 2
    state: 'queued' | 'processing' | 'ready' | 'failed' | 'canceled'
    sharp_attempts: number
    lease_id: string | null
    lease_expires_at: string | null
    output_json: string | null
    source_key: string
    source_content_type: string
    source_byte_size: number | null
    source_width: number | null
    source_height: number | null
    source_rating: 'sfw' | 'nsfw' | null
    user_id: string
    target_id: string
    target_type: JobRow['target_type']
    generation: number
    job_state: ImageUploadInternalState
    request_json: string
}

type FailedTaskReportRow = {
    id: string
    job_id: string
    run_id: string
    failure_event_id: string
    error_code: string
    error_message: string
}

type ImageUploadInternalState =
    | 'uploading'
    | 'queued'
    | 'processing'
    | 'waiting_for_sources'
    | 'publishing'
    | 'ready'
    | 'failed'
    | 'canceled'

export type ImageUploadStatus = {
    id: string
    batchId: string | null
    state: 'checking' | 'uploading' | 'waiting' | 'processing' | 'ready' | 'failed' | 'canceled'
    kind: ImageUploadKind
    result: Record<string, unknown> | null
    error: {code: string; message: string} | null
    createdAt: string
    updatedAt: string
}

type CreateSquareJobInput = {
    userId: string
    kind: Exclude<ImageUploadKind, 'gallery'>
    targetId: string
    idempotencyKey: string
    batchId?: string | null
    bytes: Uint8Array
    now?: Date
    currentTime?: () => Date
}

export type CompletedGalleryJobSource = {
    rating: 'sfw' | 'nsfw'
    objectKey: string
    contentType: string
    byteSize: number
    width: number
    height: number
    displayWidth: number
    displayHeight: number
}

type CreateGalleryJobInput = {
    userId: string
    characterId: string
    mediaId: string
    idempotencyKey: string
    sfwArtist: string
    nsfwArtist: string
    sources: CompletedGalleryJobSource[]
    now?: Date
    currentTime?: () => Date
}

export class ImageUploadConflictError extends Error {}

const IMAGE_UPLOAD_FAILURE_REPORT_PENDING_ERROR = 'The image upload failure report is pending. Try again later.'
export class ImageUploadValidationError extends Error {}
export class ImageUploadQuotaError extends Error {}

const UPLOAD_LIMIT_GUARD_SQL = `WHERE (
        SELECT COUNT(*) FROM image_upload_jobs AS active_jobs
        WHERE active_jobs.user_id = ? AND active_jobs.state IN (${IMAGE_UPLOAD_ACTIVE_STATES_SQL})
    ) < ?
    AND (
        SELECT COUNT(*) FROM image_upload_jobs AS recent_jobs
        WHERE recent_jobs.user_id = ? AND recent_jobs.created_at >= ?
    ) < ?`

export async function createGalleryImageUploadJob(env: MediaRuntimeBindings, input: CreateGalleryJobInput): Promise<ImageUploadStatus> {
    if (
        input.sources.length < 1 ||
        input.sources.length > 2 ||
        new Set(input.sources.map((source) => source.rating)).size !== input.sources.length
    ) {
        throw new ImageUploadValidationError('A gallery upload must contain one source for each selected rating')
    }

    await assertOwnedTarget(env.DB, input.userId, 'gallery_create', input.characterId)
    const requestJson = JSON.stringify({
        kind: 'gallery',
        targetId: input.characterId,
        mediaId: input.mediaId,
        sfwArtist: input.sfwArtist,
        nsfwArtist: input.nsfwArtist,
    })
    const existing = await env.DB.prepare(
        `SELECT id, user_id, batch_id, target_type, target_id, state, generation, idempotency_key,
                last_retry_idempotency_key, request_json, result_json, error_code, error_message,
                deadline_at, created_at, updated_at
         FROM image_upload_jobs
         WHERE user_id = ? AND idempotency_key = ?`,
    )
        .bind(input.userId, input.idempotencyKey)
        .first<JobRow>()

    if (existing) {
        if (existing.request_json !== requestJson)
            throw new ImageUploadConflictError('The idempotency key was already used for a different upload')
        return statusFromRow(existing)
    }

    const now = input.now ?? new Date()
    const nowText = toSqlTimestamp(now)
    const quotaWindowStart = toSqlTimestamp(new Date(now.getTime() - IMAGE_UPLOAD_QUOTA_WINDOW_MS))
    const jobId = crypto.randomUUID()
    const statements: D1PreparedStatement[] = [
        env.DB.prepare(
            `INSERT INTO image_upload_jobs (
                 id, user_id, target_type, target_id, state, idempotency_key, request_json,
                 deadline_at, created_at, updated_at
             )
             SELECT ?, ?, 'gallery_create', ?, 'queued', ?, ?, ?, ?, ?
             ${UPLOAD_LIMIT_GUARD_SQL}`,
        ).bind(
            jobId,
            input.userId,
            input.characterId,
            input.idempotencyKey,
            requestJson,
            toSqlTimestamp(new Date(now.getTime() + IMAGE_UPLOAD_DEADLINE_MS)),
            nowText,
            nowText,
            input.userId,
            IMAGE_UPLOAD_ACTIVE_JOB_LIMIT,
            input.userId,
            quotaWindowStart,
            IMAGE_UPLOAD_DAILY_JOB_LIMIT,
        ),
    ]

    for (const source of input.sources) {
        const sourceId = crypto.randomUUID()
        const taskId = crypto.randomUUID()
        const slot = 0
        statements.push(
            env.DB.prepare(
                `INSERT INTO image_upload_sources (
                     id, job_id, rating, state, object_key, content_type, byte_size, width, height, created_at, updated_at
                 )
                 SELECT ?, ?, ?, 'ready', ?, ?, ?, ?, ?, ?, ?
                 WHERE EXISTS (SELECT 1 FROM image_upload_jobs WHERE id = ?)`,
            ).bind(
                sourceId,
                jobId,
                source.rating,
                source.objectKey,
                source.contentType,
                source.byteSize,
                source.displayWidth,
                source.displayHeight,
                nowText,
                nowText,
                jobId,
            ),
            env.DB.prepare(
                `INSERT INTO image_processing_tasks (
                     id, job_id, source_id, run_id, recipe, container_slot, state, created_at, updated_at
                 )
                 SELECT ?, ?, ?, ?, ?, ?, 'queued', ?, ?
                 WHERE EXISTS (SELECT 1 FROM image_upload_jobs WHERE id = ?)`,
            ).bind(taskId, jobId, sourceId, crypto.randomUUID(), `gallery-${source.rating}-v1`, slot, nowText, nowText, jobId),
            env.DB.prepare(
                `INSERT INTO image_queue_outbox (id, task_id, container_slot, state, next_attempt_at, created_at)
                 SELECT ?, ?, ?, 'pending', ?, ?
                 WHERE EXISTS (SELECT 1 FROM image_processing_tasks WHERE id = ?)`,
            ).bind(crypto.randomUUID(), taskId, slot, nowText, nowText, taskId),
        )
    }

    const createResults = await env.DB.batch(statements)

    if ((createResults as [D1Result, ...D1Result[]])[0].meta.changes === 0) {
        await deleteR2Objects(
            env.MEDIA_BUCKET,
            input.sources.map((source) => source.objectKey),
            'image-upload-quota',
        )
        throw await uploadLimitError(env.DB, input.userId)
    }

    logDeferredImageDispatch(await dispatchImageUploadOutbox(env, now, input.currentTime ?? (() => new Date())))
    const created = await getOwnedImageUploadJob(env.DB, input.userId, jobId)
    if (!created) {
        await deleteR2Objects(
            env.MEDIA_BUCKET,
            input.sources.map((source) => source.objectKey),
            'image-upload-create-race',
        )
        throw new Error('Image upload job was not created')
    }
    return statusFromRow(created)
}

export async function createSquareImageUploadJob(env: MediaRuntimeBindings, input: CreateSquareJobInput): Promise<ImageUploadStatus> {
    validateSquareSource(input.bytes)
    const targetType = targetTypeForKind(input.kind)
    const requestJson = JSON.stringify({kind: input.kind, targetId: input.targetId})
    const existing = await env.DB.prepare(
        `SELECT id, user_id, batch_id, target_type, target_id, state, generation, idempotency_key,
                last_retry_idempotency_key, request_json, result_json, error_code, error_message,
                deadline_at, created_at, updated_at
         FROM image_upload_jobs
         WHERE user_id = ?
           AND idempotency_key = ?`,
    )
        .bind(input.userId, input.idempotencyKey)
        .first<JobRow>()

    if (existing) {
        if (existing.request_json !== requestJson) {
            throw new ImageUploadConflictError('The idempotency key was already used for a different upload')
        }

        return statusFromRow(existing)
    }

    await assertOwnedTarget(env.DB, input.userId, targetType, input.targetId)

    const now = input.now ?? new Date()
    const nowText = toSqlTimestamp(now)
    const quotaWindowStart = toSqlTimestamp(new Date(now.getTime() - IMAGE_UPLOAD_QUOTA_WINDOW_MS))
    const jobId = crypto.randomUUID()
    const sourceId = crypto.randomUUID()
    const taskId = crypto.randomUUID()
    const runId = crypto.randomUUID()
    const slot = 0
    const sourceKey = `image-sources/${input.userId}/${jobId}/${sourceId}.png`
    const deadlineAt = toSqlTimestamp(new Date(now.getTime() + IMAGE_UPLOAD_DEADLINE_MS))
    const recipe = recipeForKind(input.kind)

    await env.MEDIA_BUCKET.put(sourceKey, input.bytes, {
        httpMetadata: {
            cacheControl: 'private, no-store',
            contentType: 'image/png',
        },
    })

    try {
        const createResults = await env.DB.batch([
            env.DB.prepare(
                `INSERT INTO image_upload_jobs (
                     id, user_id, batch_id, target_type, target_id, state, idempotency_key,
                     request_json, deadline_at, created_at, updated_at
                 )
                 SELECT ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?
                 ${UPLOAD_LIMIT_GUARD_SQL}`,
            ).bind(
                jobId,
                input.userId,
                input.batchId ?? null,
                targetType,
                input.targetId,
                input.idempotencyKey,
                requestJson,
                deadlineAt,
                nowText,
                nowText,
                input.userId,
                IMAGE_UPLOAD_ACTIVE_JOB_LIMIT,
                input.userId,
                quotaWindowStart,
                IMAGE_UPLOAD_DAILY_JOB_LIMIT,
            ),
            env.DB.prepare(
                `INSERT INTO image_upload_sources (
                     id, job_id, state, object_key, content_type, byte_size, width, height, created_at, updated_at
                 )
                 SELECT ?, ?, 'ready', ?, 'image/png', ?, 512, 512, ?, ?
                 WHERE EXISTS (SELECT 1 FROM image_upload_jobs WHERE id = ?)`,
            ).bind(sourceId, jobId, sourceKey, input.bytes.byteLength, nowText, nowText, jobId),
            env.DB.prepare(
                `INSERT INTO image_processing_tasks (
                     id, job_id, source_id, run_id, recipe, container_slot, state, last_enqueued_at, created_at, updated_at
                 )
                 SELECT ?, ?, ?, ?, ?, ?, 'queued', NULL, ?, ?
                 WHERE EXISTS (SELECT 1 FROM image_upload_jobs WHERE id = ?)`,
            ).bind(taskId, jobId, sourceId, runId, recipe, slot, nowText, nowText, jobId),
            env.DB.prepare(
                `INSERT INTO image_queue_outbox (id, task_id, container_slot, state, next_attempt_at, created_at)
                 SELECT ?, ?, ?, 'pending', ?, ?
                 WHERE EXISTS (SELECT 1 FROM image_processing_tasks WHERE id = ?)`,
            ).bind(crypto.randomUUID(), taskId, slot, nowText, nowText, taskId),
        ])

        if ((createResults as [D1Result, ...D1Result[]])[0].meta.changes === 0) {
            throw await uploadLimitError(env.DB, input.userId)
        }
    } catch (error) {
        await env.MEDIA_BUCKET.delete(sourceKey)
        throw error
    }

    logDeferredImageDispatch(await dispatchImageUploadOutbox(env, now, input.currentTime ?? (() => new Date())))
    const created = await getOwnedImageUploadJob(env.DB, input.userId, jobId)

    if (!created) {
        await deleteR2Objects(env.MEDIA_BUCKET, [sourceKey], 'image-upload-create-race')
        throw new Error('Image upload job was not created')
    }

    return statusFromRow(created)
}

export async function getImageUploadStatus(db: D1Database, userId: string, jobId: string): Promise<ImageUploadStatus | null> {
    const job = await getOwnedImageUploadJob(db, userId, jobId)
    return job ? statusFromRow(job) : null
}

export async function getImageUploadBatchStatus(db: D1Database, userId: string, batchId: string): Promise<ImageUploadStatus[]> {
    const result = await db
        .prepare(
            `SELECT id, user_id, batch_id, target_type, target_id, state, generation, idempotency_key,
                    last_retry_idempotency_key, request_json, result_json, error_code, error_message,
                    deadline_at, created_at, updated_at
             FROM image_upload_jobs
             WHERE user_id = ?
               AND batch_id = ?
             ORDER BY created_at, id`,
        )
        .bind(userId, batchId)
        .all<JobRow>()
    return result.results.map(statusFromRow)
}

export async function cancelImageUploadJob(db: D1Database, userId: string, jobId: string, now = new Date()): Promise<boolean> {
    const nowText = toSqlTimestamp(now)
    const notBefore = toSqlTimestamp(new Date(now.getTime() + IMAGE_CLEANUP_GRACE_MS))
    const results = await db.batch([
        db
            .prepare(
                `UPDATE image_upload_jobs
                 SET state = 'canceled', updated_at = ?
                 WHERE id = ?
                   AND user_id = ?
                   AND state IN ('uploading', 'queued', 'processing', 'waiting_for_sources')`,
            )
            .bind(nowText, jobId, userId),
        db
            .prepare(
                `UPDATE image_processing_tasks
                 SET state = 'canceled', lease_id = NULL, lease_expires_at = NULL, updated_at = ?
                 WHERE job_id = ?
                   AND state IN ('queued', 'processing')
                   AND EXISTS (
                       SELECT 1
                       FROM image_upload_jobs AS jobs
                       WHERE jobs.id = image_processing_tasks.job_id
                         AND jobs.user_id = ?
                         AND jobs.state = 'canceled'
                   )`,
            )
            .bind(nowText, jobId, userId),
        canceledSourceCleanupStatement(db, jobId, notBefore, nowText, userId),
    ])
    return (results as [D1Result, ...D1Result[]])[0].meta.changes > 0
}

export async function retryImageUploadJob(
    env: MediaRuntimeBindings,
    userId: string,
    jobId: string,
    idempotencyKey: string,
    now = new Date(),
    currentTime: () => Date = () => new Date(),
): Promise<ImageUploadStatus | null> {
    const job = await getOwnedImageUploadJob(env.DB, userId, jobId)

    if (!job) {
        return null
    }

    if (job.last_retry_idempotency_key === idempotencyKey) {
        return statusFromRow(job)
    }

    if (job.state !== 'failed') {
        throw new ImageUploadConflictError('Only a failed upload can be retried')
    }

    if (env.IMAGE_PROCESSING_DLQ) {
        await reportPendingImageTaskFailures(env, {jobId})
    }

    if (await hasUnreportedImageTaskFailures(env.DB, jobId)) {
        throw new ImageUploadConflictError(IMAGE_UPLOAD_FAILURE_REPORT_PENDING_ERROR)
    }

    const tasks = await env.DB.prepare(
        `SELECT id, run_id, container_slot, output_json
         FROM image_processing_tasks
         WHERE job_id = ?
           AND state IN ('queued', 'processing', 'failed')
           AND EXISTS (
               SELECT 1 FROM image_upload_jobs
               WHERE id = ? AND state = 'failed' AND generation = ?
           )
         ORDER BY created_at, id`,
    )
        .bind(jobId, jobId, job.generation)
        .all<{id: string; run_id: string; container_slot: 0 | 1 | 2; output_json: string | null}>()

    if (tasks.results.length === 0) {
        if (job.error_code === 'gallery_capacity_exceeded') {
            const result = await env.DB.prepare(
                `UPDATE image_upload_jobs
                 SET state = 'queued', generation = generation + 1, last_retry_idempotency_key = ?, result_json = NULL,
                     error_code = NULL, error_message = NULL, deadline_at = ?, updated_at = ?
                 WHERE id = ? AND user_id = ? AND state = 'failed' AND generation = ?
                      AND (
                          SELECT COUNT(*) FROM image_upload_jobs AS active
                          WHERE active.user_id = ? AND active.state IN (${IMAGE_UPLOAD_ACTIVE_STATES_SQL})
                      ) < ?`,
            )
                .bind(
                    idempotencyKey,
                    toSqlTimestamp(new Date(now.getTime() + IMAGE_UPLOAD_DEADLINE_MS)),
                    toSqlTimestamp(now),
                    jobId,
                    userId,
                    job.generation,
                    userId,
                    IMAGE_UPLOAD_ACTIVE_JOB_LIMIT,
                )
                .run()

            if (result.meta.changes === 0) {
                return await retryActivationStatus(env.DB, userId, jobId, idempotencyKey, job.generation)
            }

            await publishGalleryJobIfReady(env, jobId, now)
            return await getImageUploadStatus(env.DB, userId, jobId)
        }

        return await concurrentRetryStatus(env.DB, userId, jobId, idempotencyKey, job.generation)
    }

    const nowText = toSqlTimestamp(now)
    const nextGeneration = job.generation + 1
    // Enforce the active-job limit inside the activation UPDATE so concurrent retries cannot exceed the cap.
    const statements: D1PreparedStatement[] = [
        env.DB.prepare(
            `UPDATE image_upload_jobs
             SET state = 'queued', generation = generation + 1, last_retry_idempotency_key = ?, result_json = NULL,
                 error_code = NULL, error_message = NULL, deadline_at = ?, updated_at = ?
             WHERE id = ? AND user_id = ? AND state = 'failed' AND generation = ?
                  AND (
                      SELECT COUNT(*) FROM image_upload_jobs AS active
                      WHERE active.user_id = ? AND active.state IN (${IMAGE_UPLOAD_ACTIVE_STATES_SQL})
                  ) < ?`,
        ).bind(
            idempotencyKey,
            toSqlTimestamp(new Date(now.getTime() + IMAGE_UPLOAD_DEADLINE_MS)),
            nowText,
            jobId,
            userId,
            job.generation,
            userId,
            IMAGE_UPLOAD_ACTIVE_JOB_LIMIT,
        ),
    ]

    for (const task of tasks.results) {
        // A retry gets a new task identity so queue messages from the previous run
        // cannot claim the new work, while keeping the v1 upload message format.
        const nextRunId = crypto.randomUUID()
        const nextTaskId = crypto.randomUUID()
        statements.push(
            env.DB.prepare(
                `INSERT INTO image_processing_tasks (
                     id, job_id, source_id, run_id, recipe, container_slot, state, sharp_attempts, created_at, updated_at
                 )
                 SELECT ?, ?, source_id, ?, recipe, container_slot, 'queued', 0, ?, ?
                 FROM image_processing_tasks
                 WHERE id = ? AND run_id = ?
                   AND state IN ('queued', 'processing', 'failed')
                   AND EXISTS (
                       SELECT 1 FROM image_upload_jobs
                       WHERE id = ? AND generation = ? AND state = 'queued' AND last_retry_idempotency_key = ?
                   )`,
            ).bind(nextTaskId, jobId, nextRunId, nowText, nowText, task.id, task.run_id, jobId, nextGeneration, idempotencyKey),
            env.DB.prepare(
                `DELETE FROM image_queue_outbox
                 WHERE task_id = ? AND state = 'pending'
                   AND EXISTS (
                       SELECT 1 FROM image_processing_tasks
                       WHERE id = ? AND run_id = ?
                   )`,
            ).bind(task.id, nextTaskId, nextRunId),
            env.DB.prepare(
                `DELETE FROM image_processing_attempts
                 WHERE task_id = ?
                   AND EXISTS (
                       SELECT 1 FROM image_processing_tasks
                       WHERE id = ? AND run_id = ?
                   )`,
            ).bind(task.id, nextTaskId, nextRunId),
            env.DB.prepare(
                `UPDATE image_processing_tasks
                 SET state = 'canceled', sharp_attempts = 0, lease_id = NULL, lease_expires_at = NULL,
                     last_enqueued_at = NULL, output_json = NULL, error_code = NULL, error_message = NULL,
                     failure_event_id = NULL, failure_reported_at = NULL, updated_at = ?
                 WHERE id = ? AND run_id = ?
                   AND EXISTS (
                       SELECT 1 FROM image_processing_tasks
                       WHERE id = ? AND run_id = ?
                   )`,
            ).bind(nowText, task.id, task.run_id, nextTaskId, nextRunId),
            env.DB.prepare(
                `INSERT INTO image_queue_outbox (id, task_id, container_slot, state, next_attempt_at, created_at)
                 SELECT ?, ?, ?, 'pending', ?, ?
                 WHERE EXISTS (
                     SELECT 1 FROM image_processing_tasks
                     WHERE id = ? AND run_id = ? AND state = 'queued'
                 )`,
            ).bind(crypto.randomUUID(), nextTaskId, task.container_slot, nowText, nowText, nextTaskId, nextRunId),
            ...(task.output_json ? cleanupStatementsForOutput(env.DB, jobId, task.output_json, now) : []),
        )
    }

    const results = await env.DB.batch(statements)

    if ((results as [D1Result, ...D1Result[]])[0].meta.changes === 0) {
        return await retryActivationStatus(env.DB, userId, jobId, idempotencyKey, job.generation)
    }

    logDeferredImageDispatch(await dispatchImageUploadOutbox(env, now, currentTime))
    return await getImageUploadStatus(env.DB, userId, jobId)
}

async function retryActivationStatus(
    db: D1Database,
    userId: string,
    jobId: string,
    idempotencyKey: string,
    expectedGeneration: number,
): Promise<ImageUploadStatus> {
    const current = await getOwnedImageUploadJob(db, userId, jobId)
    if (current?.last_retry_idempotency_key === idempotencyKey) return statusFromRow(current)
    if (current?.state === 'failed' && current.generation === expectedGeneration) {
        throw activeUploadJobLimitError()
    }
    throw new ImageUploadConflictError('The image upload retry changed. Reload the upload status and try again.')
}

async function concurrentRetryStatus(
    db: D1Database,
    userId: string,
    jobId: string,
    idempotencyKey: string,
    missingTaskGeneration?: number,
): Promise<ImageUploadStatus> {
    const current = await getOwnedImageUploadJob(db, userId, jobId)
    if (current?.last_retry_idempotency_key === idempotencyKey) return statusFromRow(current)
    if (current?.state === 'failed' && current.generation === missingTaskGeneration) {
        throw new Error('Image upload task was not found')
    }
    throw new ImageUploadConflictError('The image upload retry changed. Reload the upload status and try again.')
}

export async function consumeImageUploadProcessingMessage(
    message: Message,
    body: ImageUploadProcessingMessage,
    env: MediaRuntimeBindings,
    now = () => new Date(),
): Promise<void> {
    try {
        const action = await processImageTask(env, body, now())
        await reportPendingImageTaskFailures(env, {taskId: body.taskId})

        if (action === 'retry-capacity') {
            message.retry({delaySeconds: 1})
        } else if (action === 'retry-processing') {
            message.retry({delaySeconds: message.attempts <= 1 ? 1 : 3})
        } else {
            message.ack()
        }
    } catch (error) {
        console.error(
            JSON.stringify({
                event: 'image_task_system_error',
                messageId: message.id,
                taskId: body.taskId,
                error: errorMessage(error),
            }),
        )
        message.retry({delaySeconds: Math.min(60, 2 ** Math.min(6, message.attempts))})
    }
}

type ImageUploadDispatchResult = {sent: number; deferred: number}
type OutboxDispatchRow = {id: string; task_id: string; job_id: string}
type OutboxDispatchOutcome = 'sent' | 'deferred' | 'skipped'

async function dispatchImageUploadOutbox(
    env: MediaRuntimeBindings,
    now: Date,
    currentTime: () => Date = () => new Date(),
): Promise<ImageUploadDispatchResult> {
    const nowText = toSqlTimestamp(now)
    const rows = await env.DB.prepare(
        `SELECT outbox.id, outbox.task_id, tasks.job_id
         FROM image_queue_outbox AS outbox
         JOIN image_processing_tasks AS tasks ON tasks.id = outbox.task_id
         WHERE outbox.state = 'pending'
           AND outbox.next_attempt_at <= ?
           AND (outbox.sent_at IS NULL OR outbox.sent_at <= ?)
         ORDER BY outbox.created_at
         LIMIT ?`,
    )
        .bind(nowText, nowText, IMAGE_UPLOAD_RECONCILE_LIMIT)
        .all<OutboxDispatchRow>()
    let sent = 0
    let deferred = 0

    for (const row of rows.results) {
        const outcome = env.HONO ? await dispatchHandoffOutboxRow(env, row, now) : await dispatchDirectOutboxRow(env, row, now, currentTime)
        if (outcome === 'sent') sent += 1
        if (outcome === 'deferred') deferred += 1
    }

    return {sent, deferred}
}

async function dispatchDirectOutboxRow(
    env: MediaRuntimeBindings,
    row: OutboxDispatchRow,
    now: Date,
    currentTime: () => Date,
): Promise<OutboxDispatchOutcome> {
    const nowText = toSqlTimestamp(now)
    const claimExpiresAt = toSqlTimestamp(new Date(currentTime().getTime() + IMAGE_OUTBOX_CLAIM_MS))
    const message = {version: 1, kind: 'upload', taskId: row.task_id} satisfies ImageUploadProcessingMessage
    const claim = await env.DB.prepare(
        `UPDATE image_queue_outbox
         SET sent_at = ?
         WHERE id = ? AND state = 'pending' AND next_attempt_at <= ?
           AND (sent_at IS NULL OR sent_at <= ?)`,
    )
        .bind(claimExpiresAt, row.id, nowText, nowText)
        .run()

    if (claim.meta.changes === 0) return 'skipped'

    try {
        await sendUploadProcessingMessage(env, message, row.id)
        await env.DB.batch([
            env.DB.prepare(
                `UPDATE image_queue_outbox
                 SET state = 'sent', send_attempts = send_attempts + 1, sent_at = ?
                 WHERE id = ? AND state = 'pending' AND sent_at = ?`,
            ).bind(nowText, row.id, claimExpiresAt),
            env.DB.prepare(
                `UPDATE image_processing_tasks
                 SET last_enqueued_at = ?, updated_at = ?
                 WHERE id = ? AND state = 'queued'`,
            ).bind(nowText, nowText, row.task_id),
        ])
        return 'sent'
    } catch (error) {
        const nextAttempt = toSqlTimestamp(new Date(now.getTime() + 5_000))
        const failed = await env.DB.prepare(
            `UPDATE image_queue_outbox
             SET sent_at = NULL, send_attempts = send_attempts + 1, next_attempt_at = ?
             WHERE id = ? AND state = 'pending' AND sent_at = ?`,
        )
            .bind(nextAttempt, row.id, claimExpiresAt)
            .run()

        if (failed.meta.changes === 0) return 'skipped'

        logOutboxSendFailure(row, error)
        return 'deferred'
    }
}

async function dispatchHandoffOutboxRow(env: MediaRuntimeBindings, row: OutboxDispatchRow, now: Date): Promise<OutboxDispatchOutcome> {
    const nowText = toSqlTimestamp(now)
    const message = {version: 1, kind: 'upload', taskId: row.task_id} satisfies ImageUploadProcessingMessage

    try {
        await sendUploadProcessingMessage(env, message, row.id)
        return 'sent'
    } catch (error) {
        if (error instanceof ImageQueueHandoffConflictError) return 'skipped'

        const nextAttempt = toSqlTimestamp(new Date(now.getTime() + 5_000))
        const scheduled = await env.DB.prepare(
            `UPDATE image_queue_outbox
             SET sent_at = NULL, send_attempts = send_attempts + 1, next_attempt_at = ?
             WHERE id = ? AND state = 'pending' AND next_attempt_at <= ?
               AND (sent_at IS NULL OR sent_at <= ?)`,
        )
            .bind(nextAttempt, row.id, nowText, nowText)
            .run()

        if (scheduled.meta.changes > 0) {
            logOutboxSendFailure(row, error)
            return 'deferred'
        }

        const current = await env.DB.prepare(`SELECT state FROM image_queue_outbox WHERE id = ?`).bind(row.id).first<{state: string}>()
        return current?.state === 'pending' ? 'deferred' : 'skipped'
    }
}

function logOutboxSendFailure(row: OutboxDispatchRow, error: unknown): void {
    console.error(
        JSON.stringify({
            event: 'image_outbox_send_failed',
            outboxId: row.id,
            jobId: row.job_id,
            taskId: row.task_id,
            error: errorMessage(error),
        }),
    )
}

function logDeferredImageDispatch(result: ImageUploadDispatchResult): void {
    if (result.deferred === 0) return

    console.warn(
        JSON.stringify({
            event: 'image_upload_dispatch_deferred',
            sent: result.sent,
            deferred: result.deferred,
        }),
    )
}

export async function reconcileImageUploads(
    env: MediaRuntimeBindings,
    now = new Date(),
    currentTime: () => Date = () => new Date(),
): Promise<void> {
    const nowText = toSqlTimestamp(now)
    const staleText = toSqlTimestamp(new Date(now.getTime() - IMAGE_TASK_STALE_MS))
    const recoveryDeadline = toSqlTimestamp(new Date(now.getTime() + IMAGE_OUTBOX_DEADLINE_RECOVERY_MS))
    const maxPlausibleClaimExpiry = toSqlTimestamp(new Date(currentTime().getTime() + IMAGE_OUTBOX_CLAIM_MS + 5_000))
    await env.DB.prepare(
        `UPDATE image_queue_outbox
         SET sent_at = NULL
         WHERE state = 'pending'
           AND sent_at IS NOT NULL
           AND sent_at > ?
           AND exists (
               SELECT 1
               FROM image_processing_tasks AS tasks
               JOIN image_upload_jobs AS jobs ON jobs.id = tasks.job_id
               WHERE tasks.id = image_queue_outbox.task_id
                 AND jobs.deadline_at <= ?
           )`,
    )
        .bind(maxPlausibleClaimExpiry, recoveryDeadline)
        .run()
    logDeferredImageDispatch(await dispatchImageUploadOutbox(env, now, currentTime))

    const expired = await env.DB.prepare(
        `SELECT id, container_slot
         FROM image_processing_tasks
         WHERE state = 'processing'
           AND lease_expires_at <= ?
         ORDER BY lease_expires_at
         LIMIT ?`,
    )
        .bind(nowText, IMAGE_UPLOAD_RECONCILE_LIMIT)
        .all<{id: string; container_slot: 0 | 1 | 2}>()
    const stale = await env.DB.prepare(
        `SELECT id, container_slot
         FROM image_processing_tasks
         WHERE state = 'queued'
           AND (last_enqueued_at IS NULL OR last_enqueued_at <= ?)
         ORDER BY updated_at
         LIMIT ?`,
    )
        .bind(staleText, IMAGE_UPLOAD_RECONCILE_LIMIT)
        .all<{id: string; container_slot: 0 | 1 | 2}>()

    for (const task of [...expired.results, ...stale.results]) {
        const outboxId = crypto.randomUUID()
        await env.DB.batch([
            env.DB.prepare(
                `UPDATE image_processing_tasks
                 SET state = 'queued', lease_id = NULL, lease_expires_at = NULL, updated_at = ?
                 WHERE id = ?
                   AND (
                       (state = 'processing' AND lease_expires_at <= ?)
                       OR (state = 'queued' AND (last_enqueued_at IS NULL OR last_enqueued_at <= ?))
                   )`,
            ).bind(nowText, task.id, nowText, staleText),
            env.DB.prepare(
                `INSERT INTO image_queue_outbox (id, task_id, container_slot, state, next_attempt_at, created_at)
                 SELECT ?, ?, ?, 'pending', ?, ?
                 WHERE NOT EXISTS (
                     SELECT 1 FROM image_queue_outbox WHERE task_id = ? AND state = 'pending'
                 )
                   AND EXISTS (
                       SELECT 1 FROM image_processing_tasks
                       WHERE id = ? AND state = 'queued' AND lease_id IS NULL
                   )
                   AND changes() = 1`,
            ).bind(outboxId, task.id, task.container_slot, nowText, nowText, task.id, task.id),
        ])
    }

    await env.DB.batch([
        env.DB.prepare(
            `UPDATE image_upload_jobs
             SET state = 'failed', error_code = 'deadline_exceeded',
                 error_message = 'Image processing took too long. Try again.', updated_at = ?
             WHERE state IN ('uploading', 'queued', 'processing', 'waiting_for_sources')
               AND deadline_at <= ?`,
        ).bind(nowText, nowText),
        env.DB.prepare(
            `UPDATE image_processing_tasks
             SET state = 'failed', lease_id = NULL, lease_expires_at = NULL,
                 error_code = 'deadline_exceeded', error_message = 'Image processing took too long. Try again.',
                 failure_event_id = run_id, failure_reported_at = NULL, updated_at = ?
             WHERE job_id IN (
                 SELECT id FROM image_upload_jobs
                 WHERE state = 'failed' AND error_code = 'deadline_exceeded' AND updated_at = ?
             )
               AND state IN ('queued', 'processing')`,
        ).bind(nowText, nowText),
    ])
    await reportPendingImageTaskFailures(env)
    await expireAbandonedCapacityJobs(env.DB, now)

    const cleanup = await env.DB.prepare(
        `SELECT id, bucket, object_key, attempts
         FROM image_cleanup_tasks
         WHERE state = 'pending' AND not_before <= ?
         ORDER BY created_at
         LIMIT ?`,
    )
        .bind(nowText, IMAGE_UPLOAD_RECONCILE_LIMIT)
        .all<{id: string; bucket: 'media' | 'source'; object_key: string; attempts: number}>()

    for (const task of cleanup.results) {
        try {
            await env.MEDIA_BUCKET.delete(task.object_key)
            await env.DB.prepare(`UPDATE image_cleanup_tasks SET state = 'done', updated_at = ? WHERE id = ?`).bind(nowText, task.id).run()
        } catch (error) {
            await env.DB.prepare(
                `UPDATE image_cleanup_tasks
                 SET attempts = attempts + 1, state = CASE WHEN attempts >= 2 THEN 'failed' ELSE 'pending' END,
                     last_error = ?, updated_at = ?
                 WHERE id = ?`,
            )
                .bind(errorMessage(error), nowText, task.id)
                .run()
        }
    }

    await purgeExpiredTerminalUploadJobs(env.DB, now)
}

async function countActiveUploadJobs(db: D1Database, userId: string): Promise<number> {
    const count = await db
        .prepare(`SELECT COUNT(*) AS count FROM image_upload_jobs WHERE user_id = ? AND state IN (${IMAGE_UPLOAD_ACTIVE_STATES_SQL})`)
        .bind(userId)
        .first<number>('count')
    return Number(count)
}

function activeUploadJobLimitError(): ImageUploadQuotaError {
    return new ImageUploadQuotaError(
        `You can have at most ${IMAGE_UPLOAD_ACTIVE_JOB_LIMIT} image uploads in progress. Wait for one to finish before starting another.`,
    )
}

async function uploadLimitError(db: D1Database, userId: string): Promise<ImageUploadQuotaError> {
    if ((await countActiveUploadJobs(db, userId)) >= IMAGE_UPLOAD_ACTIVE_JOB_LIMIT) {
        return activeUploadJobLimitError()
    }

    return new ImageUploadQuotaError(`You can start at most ${IMAGE_UPLOAD_DAILY_JOB_LIMIT} image uploads per day. Try again later.`)
}

async function purgeExpiredTerminalUploadJobs(db: D1Database, now: Date): Promise<void> {
    const cutoff = toSqlTimestamp(new Date(now.getTime() - IMAGE_UPLOAD_TERMINAL_RETENTION_MS))
    const nowText = toSqlTimestamp(now)
    const notBefore = toSqlTimestamp(new Date(now.getTime() + IMAGE_CLEANUP_GRACE_MS))
    const expiredJobSelection = `
         SELECT jobs.id
         FROM image_upload_jobs AS jobs
         WHERE jobs.state IN ('ready', 'failed', 'canceled')
           AND jobs.updated_at <= ?
           AND NOT EXISTS (
               SELECT 1
               FROM image_cleanup_tasks AS cleanup
               WHERE cleanup.job_id = jobs.id
                 AND cleanup.state = 'pending'
           )`
    const expiredJobIds = `${expiredJobSelection}
         ORDER BY jobs.updated_at, jobs.id
         LIMIT ?`
    // Every statement re-evaluates its subquery, so scheduling cleanup for the first page shifts the LIMIT window.
    // Deleting from the shifted window would purge later jobs whose staged sources have no cleanup row and orphan
    // their R2 objects, so deletions use this stricter set: every staged source must already have a cleanup row.
    const deletableJobIds = `${expiredJobSelection}
           AND NOT EXISTS (
               SELECT 1
               FROM image_upload_sources AS staged
               WHERE staged.job_id = jobs.id
                 AND NOT EXISTS (
                     SELECT 1
                     FROM image_cleanup_tasks AS tracked
                     WHERE tracked.bucket = 'source' AND tracked.object_key = staged.object_key
                 )
           )
         ORDER BY jobs.updated_at, jobs.id
         LIMIT ?`
    const expiredTaskIds = `
         SELECT tasks.id
         FROM image_processing_tasks AS tasks
         WHERE tasks.job_id IN (${deletableJobIds})`
    const expiredSourceIds = `
         SELECT sources.id
         FROM image_upload_sources AS sources
         WHERE sources.job_id IN (${deletableJobIds})`
    // Schedule cleanup for staged sources that never received a cleanup row, so the purge does not orphan R2 objects.
    // Scheduled rows make those jobs await cleanup, so their rows go on a later pass once the objects are deleted.
    await db
        .prepare(
            `INSERT OR IGNORE INTO image_cleanup_tasks (id, job_id, bucket, object_key, state, not_before, created_at, updated_at)
             SELECT lower(hex(randomblob(16))), sources.job_id, 'source', sources.object_key, 'pending', ?, ?, ?
             FROM image_upload_sources AS sources
             WHERE sources.job_id IN (${expiredJobIds})
               AND NOT EXISTS (
                   SELECT 1 FROM image_cleanup_tasks AS cleanup
                   WHERE cleanup.bucket = 'source' AND cleanup.object_key = sources.object_key
               )`,
        )
        .bind(notBefore, nowText, nowText, cutoff, IMAGE_UPLOAD_RECONCILE_LIMIT)
        .run()
    await db.batch([
        db.prepare(`DELETE FROM image_queue_outbox WHERE task_id IN (${expiredTaskIds})`).bind(cutoff, IMAGE_UPLOAD_RECONCILE_LIMIT),
        db.prepare(`DELETE FROM image_processing_attempts WHERE task_id IN (${expiredTaskIds})`).bind(cutoff, IMAGE_UPLOAD_RECONCILE_LIMIT),
        db.prepare(`DELETE FROM image_processing_tasks WHERE job_id IN (${deletableJobIds})`).bind(cutoff, IMAGE_UPLOAD_RECONCILE_LIMIT),
        db.prepare(`DELETE FROM image_upload_parts WHERE source_id IN (${expiredSourceIds})`).bind(cutoff, IMAGE_UPLOAD_RECONCILE_LIMIT),
        db.prepare(`DELETE FROM image_upload_sources WHERE job_id IN (${deletableJobIds})`).bind(cutoff, IMAGE_UPLOAD_RECONCILE_LIMIT),
        db.prepare(`DELETE FROM image_upload_jobs WHERE id IN (${deletableJobIds})`).bind(cutoff, IMAGE_UPLOAD_RECONCILE_LIMIT),
        db.prepare(`DELETE FROM image_cleanup_tasks WHERE state = 'done' AND updated_at <= ?`).bind(cutoff),
    ])
}

async function expireAbandonedCapacityJobs(db: D1Database, now: Date): Promise<void> {
    const nowText = toSqlTimestamp(now)
    const abandonedBefore = toSqlTimestamp(new Date(now.getTime() - IMAGE_FAILED_GALLERY_RETRY_RETENTION_MS))
    const notBefore = toSqlTimestamp(new Date(now.getTime() + IMAGE_CLEANUP_GRACE_MS))
    const jobs = await db
        .prepare(
            `SELECT id
             FROM image_upload_jobs
             WHERE state = 'failed'
               AND error_code = 'gallery_capacity_exceeded'
               AND updated_at <= ?
             ORDER BY updated_at, id
             LIMIT ?`,
        )
        .bind(abandonedBefore, IMAGE_UPLOAD_RECONCILE_LIMIT)
        .all<{id: string}>()

    for (const job of jobs.results) {
        const tasks = await db
            .prepare(`SELECT output_json FROM image_processing_tasks WHERE job_id = ? AND state = 'ready' AND output_json IS NOT NULL`)
            .bind(job.id)
            .all<{output_json: string}>()
        const outputs = tasks.results.map((task) => JSON.parse(task.output_json) as GalleryTaskOutput)
        await db.batch([
            db
                .prepare(
                    `UPDATE image_upload_jobs
                     SET state = 'canceled', error_code = NULL, error_message = NULL, updated_at = ?
                     WHERE id = ?
                       AND state = 'failed'
                       AND error_code = 'gallery_capacity_exceeded'
                       AND updated_at <= ?`,
                )
                .bind(nowText, job.id, abandonedBefore),
            canceledSourceCleanupStatement(db, job.id, notBefore, nowText),
            ...outputs.flatMap((output) => canceledGalleryOutputCleanupStatements(db, job.id, output, notBefore, nowText)),
        ])
    }
}

async function processImageTask(
    env: MediaRuntimeBindings,
    message: ImageUploadProcessingMessage,
    now: Date,
): Promise<'ack' | 'retry-capacity' | 'retry-processing'> {
    const leaseId = crypto.randomUUID()
    const leaseExpiresAt = toSqlTimestamp(new Date(now.getTime() + IMAGE_TASK_LEASE_MS))
    const claim = await env.DB.prepare(
        `UPDATE image_processing_tasks
         SET state = 'processing', lease_id = ?, lease_expires_at = ?, updated_at = ?
         WHERE id = ?
           AND state = 'queued'
           AND sharp_attempts < ?
           AND EXISTS (
               SELECT 1 FROM image_upload_jobs
               WHERE id = image_processing_tasks.job_id
                 AND state IN ('queued', 'processing', 'waiting_for_sources')
                 AND deadline_at > ?
           )
         RETURNING id`,
    )
        .bind(leaseId, leaseExpiresAt, toSqlTimestamp(now), message.taskId, IMAGE_TASK_MAX_SHARP_ATTEMPTS, toSqlTimestamp(now))
        .first<{id: string}>()

    if (!claim) {
        return 'ack'
    }

    const task = await readTask(env.DB, message.taskId)

    if (task?.lease_id !== leaseId) return 'ack'

    const source = await env.MEDIA_BUCKET.get(task.source_key)

    if (!source || (!task.recipe.startsWith('gallery-') && source.size > SQUARE_SOURCE_MAX_BYTES)) {
        await failTask(env.DB, task, leaseId, 'source_unavailable', 'The uploaded source is not available.', now)
        return 'ack'
    }

    const startedAt = Date.now()
    if (task.recipe.startsWith('gallery-')) {
        return await processGalleryTask(env, task, leaseId, message, now, startedAt)
    }

    let generated: Awaited<ReturnType<typeof generateSquareImageWithContainer>>
    const sourceBytes = new Uint8Array(await source.arrayBuffer())

    try {
        generated = await generateSquareImageWithContainer(env, sourceBytes, task.id, {
            maxAttempts: 1,
            priority: 'interactive',
        })
    } catch (error) {
        return await handleTaskProcessingError(env.DB, task, leaseId, error, now, startedAt)
    }

    const outputKey = outputObjectKey(task)
    try {
        await retainThumbnailOriginal(env, outputKey, sourceBytes, task.source_content_type)
        await env.MEDIA_BUCKET.put(outputKey, generated.bytes, {
            httpMetadata: {
                cacheControl: REVOCABLE_MEDIA_CACHE_CONTROL,
                contentType: generated.contentType,
            },
        })
    } catch (error) {
        await Promise.allSettled([env.MEDIA_BUCKET.delete(outputKey), env.MEDIA_BUCKET.delete(thumbnailOriginalObjectKey(outputKey))])
        throw error
    }
    const result = await publishSquareOutput(
        env.DB,
        task,
        leaseId,
        outputKey,
        mediaObjectUrl(env.MEDIA_PUBLIC_BASE_URL, outputKey),
        now,
        Date.now() - startedAt,
    )

    if (!result) {
        const notBefore = toSqlTimestamp(new Date(now.getTime() + IMAGE_CLEANUP_GRACE_MS))
        const nowText = toSqlTimestamp(now)
        await env.DB.batch([
            env.DB.prepare(
                `INSERT OR IGNORE INTO image_cleanup_tasks (id, job_id, bucket, object_key, state, not_before, created_at, updated_at)
                 VALUES (?, ?, 'media', ?, 'pending', ?, ?, ?)`,
            ).bind(crypto.randomUUID(), task.job_id, outputKey, notBefore, nowText, nowText),
            env.DB.prepare(
                `INSERT OR IGNORE INTO image_cleanup_tasks (id, job_id, bucket, object_key, state, not_before, created_at, updated_at)
                 VALUES (?, ?, 'source', ?, 'pending', ?, ?, ?)`,
            ).bind(crypto.randomUUID(), task.job_id, thumbnailOriginalObjectKey(outputKey), notBefore, nowText, nowText),
        ])
    }

    return 'ack'
}

async function processGalleryTask(
    env: MediaRuntimeBindings,
    task: TaskRow,
    leaseId: string,
    _message: ImageUploadProcessingMessage,
    now: Date,
    startedAt: number,
): Promise<'ack' | 'retry-capacity' | 'retry-processing'> {
    if (!task.source_rating || !task.source_width || !task.source_height || task.source_byte_size === null) {
        await failTask(env.DB, task, leaseId, 'source_invalid', 'The uploaded source metadata is invalid.', now)
        return 'ack'
    }

    let generated: Awaited<ReturnType<typeof generateGalleryOutputsWithContainer>>

    try {
        generated = await generateGalleryOutputsWithContainer(
            env,
            async () => {
                const source = await env.MEDIA_BUCKET.get(task.source_key)
                if (!source) throw new PreviewValidationError('Gallery source is not available')
                return source.body
            },
            {width: task.source_width, height: task.source_height},
            task.source_rating === 'nsfw',
            task.id,
            {maxAttempts: 1, priority: 'interactive'},
        )
    } catch (error) {
        return await handleTaskProcessingError(env.DB, task, leaseId, error, now, startedAt)
    }

    if (!(await taskLeaseIsHeld(env.DB, task.id, leaseId))) {
        return 'ack'
    }

    const imageKey = fileStem(task.source_key)
    const previewKey = crypto.randomUUID()
    const blurKey = task.source_rating === 'nsfw' ? crypto.randomUUID() : null
    const previewObjectKey = characterMediaPreviewImageObjectKey(
        task.user_id,
        task.target_id,
        galleryMediaId(task),
        previewKey,
        task.source_rating,
        GALLERY_PREVIEW_CONTENT_TYPE,
    )
    const blurObjectKey = blurKey
        ? characterMediaNsfwBlurImageObjectKey(task.user_id, task.target_id, galleryMediaId(task), blurKey, GALLERY_NSFW_BLUR_CONTENT_TYPE)
        : null
    const source = await env.MEDIA_BUCKET.get(task.source_key)

    if (!source) {
        await failTask(env.DB, task, leaseId, 'source_unavailable', 'The uploaded source is not available.', now)
        return 'ack'
    }

    const imageObjectKey = characterMediaImageObjectKey(
        task.user_id,
        task.target_id,
        galleryMediaId(task),
        imageKey,
        task.source_rating,
        task.source_content_type,
    )
    const imageByteSize = await writeGalleryOutputs(
        env.MEDIA_BUCKET,
        task,
        source.body,
        imageObjectKey,
        previewObjectKey,
        blurObjectKey,
        generated,
    )

    const output = {
        rating: task.source_rating,
        imageKey,
        imageObjectKey,
        imageContentType: task.source_content_type,
        width: task.source_width,
        height: task.source_height,
        byteSize: imageByteSize,
        previewKey,
        previewObjectKey,
        previewWidth: generated.preview.width,
        previewHeight: generated.preview.height,
        previewByteSize: generated.preview.bytes.byteLength,
        previewAnimated: generated.preview.animated,
        blurKey,
        blurObjectKey,
    }
    const attemptNumber = task.sharp_attempts + 1
    const results = await env.DB.batch([
        env.DB.prepare(
            `INSERT INTO image_processing_attempts (
                 id, task_id, attempt_number, container_id, state, duration_ms, created_at, finished_at
             )
             SELECT ?, ?, ?, ?, 'ready', ?, ?, ?
             WHERE EXISTS (
                 SELECT 1 FROM image_processing_tasks
                 WHERE id = ? AND lease_id = ? AND state = 'processing'
             )`,
        ).bind(
            crypto.randomUUID(),
            task.id,
            attemptNumber,
            'myoc-docker-sharp-pool',
            Math.max(0, Date.now() - startedAt),
            toSqlTimestamp(now),
            toSqlTimestamp(now),
            task.id,
            leaseId,
        ),
        env.DB.prepare(
            `UPDATE image_processing_tasks
             SET state = 'ready', sharp_attempts = ?, lease_id = NULL, lease_expires_at = NULL,
                 output_json = ?, error_code = NULL, error_message = NULL, updated_at = ?
             WHERE id = ? AND lease_id = ? AND state = 'processing'`,
        ).bind(attemptNumber, JSON.stringify(output), toSqlTimestamp(now), task.id, leaseId),
    ])

    if ((results as [D1Result, D1Result])[1].meta.changes === 0) {
        // The image key is shared by retries of the same source. A winning
        // attempt may have published it, so delete only the attempt-unique
        // preview and blur objects.
        await env.MEDIA_BUCKET.delete(previewObjectKey)
        if (blurObjectKey) await env.MEDIA_BUCKET.delete(blurObjectKey)
        return 'ack'
    }

    if (!(await publishGalleryJobIfReady(env, task.job_id, now))) {
        const current = await env.DB.prepare(`SELECT state FROM image_upload_jobs WHERE id = ?`).bind(task.job_id).first<{state: string}>()
        if (current?.state === 'canceled') await queueGalleryOutputCleanup(env.DB, task.job_id, output, now)
    }

    return 'ack'
}

type GalleryTaskOutput = {
    rating: 'sfw' | 'nsfw'
    imageKey: string
    imageObjectKey: string
    imageContentType: string
    width: number
    height: number
    byteSize: number
    previewKey: string
    previewObjectKey: string
    previewWidth: number
    previewHeight: number
    previewByteSize: number
    previewAnimated: boolean
    blurKey: string | null
    blurObjectKey: string | null
}

async function writeGalleryOutputs(
    bucket: R2Bucket,
    task: TaskRow,
    source: ReadableStream,
    imageObjectKey: string,
    previewObjectKey: string,
    blurObjectKey: string | null,
    generated: Awaited<ReturnType<typeof generateGalleryOutputsWithContainer>>,
): Promise<number> {
    const blur = generated.blur
    let imageBody: ReadableStream

    if (task.source_content_type === 'image/png') {
        imageBody = await tagPngWithSrgbFixedLength(source, task.source_byte_size as number, {bucket, key: imageObjectKey})
    } else {
        imageBody = source
    }
    const [imageObject] = await Promise.all([
        Promise.resolve().then(() =>
            bucket.put(imageObjectKey, imageBody, {
                httpMetadata: {cacheControl: REVOCABLE_MEDIA_CACHE_CONTROL, contentType: task.source_content_type},
            }),
        ),
        Promise.resolve().then(() =>
            bucket.put(previewObjectKey, generated.preview.bytes, {
                httpMetadata: {cacheControl: REVOCABLE_MEDIA_CACHE_CONTROL, contentType: GALLERY_PREVIEW_CONTENT_TYPE},
            }),
        ),
        ...(blurObjectKey && blur
            ? [
                  Promise.resolve().then(() =>
                      bucket.put(blurObjectKey, blur.bytes, {
                          httpMetadata: {cacheControl: REVOCABLE_MEDIA_CACHE_CONTROL, contentType: GALLERY_NSFW_BLUR_CONTENT_TYPE},
                      }),
                  ),
              ]
            : []),
    ])
    return imageObject?.size ?? (task.source_byte_size as number)
}

async function handleTaskProcessingError(
    db: D1Database,
    task: TaskRow,
    leaseId: string,
    error: unknown,
    now: Date,
    startedAt: number,
): Promise<'ack' | 'retry-capacity' | 'retry-processing'> {
    if (error instanceof PreviewContainerBusyError) {
        await releaseTaskLease(db, task.id, leaseId, now)
        return 'retry-capacity'
    }

    const attemptNumber = task.sharp_attempts + 1
    const terminal = error instanceof PreviewValidationError || attemptNumber >= IMAGE_TASK_MAX_SHARP_ATTEMPTS
    await recordFailedAttempt(db, task, leaseId, attemptNumber, error, terminal, now, Date.now() - startedAt)
    return terminal ? 'ack' : 'retry-processing'
}

async function publishGalleryJobIfReady(env: MediaRuntimeBindings, jobId: string, now: Date): Promise<boolean> {
    const job = await env.DB.prepare(
        `SELECT id, user_id, batch_id, target_type, target_id, state, generation, idempotency_key,
                    last_retry_idempotency_key, request_json, result_json, error_code, error_message,
                    deadline_at, created_at, updated_at
             FROM image_upload_jobs
             WHERE id = ?`,
    )
        .bind(jobId)
        .first<JobRow>()

    if (job?.target_type !== 'gallery_create' || !['queued', 'processing', 'waiting_for_sources'].includes(job.state)) {
        return false
    }

    const pending = await env.DB.prepare(
        `SELECT COUNT(*) AS count FROM image_processing_tasks WHERE job_id = ? AND state NOT IN ('ready', 'canceled')`,
    )
        .bind(jobId)
        .first<number>('count')

    if (Number(pending) !== 0) {
        await env.DB.prepare(
            `UPDATE image_upload_jobs SET state = 'waiting_for_sources', updated_at = ? WHERE id = ? AND state != 'canceled'`,
        )
            .bind(toSqlTimestamp(now), jobId)
            .run()
        return false
    }

    const tasks = await env.DB.prepare(`SELECT output_json FROM image_processing_tasks WHERE job_id = ? AND state = 'ready' ORDER BY id`)
        .bind(jobId)
        .all<{output_json: string}>()
    const outputs = tasks.results.map((row) => JSON.parse(row.output_json) as GalleryTaskOutput)
    const sfw = outputs.find((output) => output.rating === 'sfw') ?? null
    const nsfw = outputs.find((output) => output.rating === 'nsfw') ?? null
    const sfwInsert = galleryInsertVariant(sfw)
    const nsfwInsert = galleryInsertVariant(nsfw)
    const request = JSON.parse(job.request_json) as {
        mediaId: string
        sfwArtist: string
        nsfwArtist: string
    }
    const nowText = toSqlTimestamp(now)
    const media = galleryPublicResult(env.MEDIA_PUBLIC_BASE_URL, job, request, sfw, nsfw, nowText)
    const results = await env.DB.batch([
        env.DB.prepare(
            `INSERT INTO character_media (
                 id, user_id, character_id, sfw_image_key, nsfw_image_key, sfw_content_type, nsfw_content_type,
                 sfw_artist, nsfw_artist, sfw_width, sfw_height, sfw_byte_size,
                 sfw_preview_image_key, sfw_preview_content_type, sfw_preview_width, sfw_preview_height, sfw_preview_byte_size,
                 sfw_preview_animated,
                 nsfw_width, nsfw_height, nsfw_byte_size, nsfw_preview_image_key, nsfw_preview_content_type,
                 nsfw_preview_width, nsfw_preview_height, nsfw_preview_byte_size, nsfw_preview_animated,
                 nsfw_blur_image_key, nsfw_blur_content_type, created_at, updated_at
             )
             SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
             WHERE EXISTS (
                 SELECT 1 FROM image_upload_jobs
                 WHERE id = ? AND generation = ? AND state IN ('queued', 'processing', 'waiting_for_sources')
             )
               AND (
                   SELECT COUNT(*)
                   FROM character_media
                   WHERE user_id = ?
                     AND character_id = ?
               ) < ?`,
        ).bind(
            request.mediaId,
            job.user_id,
            job.target_id,
            sfwInsert.imageKey,
            nsfwInsert.imageKey,
            sfwInsert.imageContentType,
            nsfwInsert.imageContentType,
            request.sfwArtist,
            request.nsfwArtist,
            sfwInsert.width,
            sfwInsert.height,
            sfwInsert.byteSize,
            sfwInsert.previewKey,
            GALLERY_PREVIEW_CONTENT_TYPE,
            sfwInsert.previewWidth,
            sfwInsert.previewHeight,
            sfwInsert.previewByteSize,
            Number(sfwInsert.previewAnimated),
            nsfwInsert.width,
            nsfwInsert.height,
            nsfwInsert.byteSize,
            nsfwInsert.previewKey,
            GALLERY_PREVIEW_CONTENT_TYPE,
            nsfwInsert.previewWidth,
            nsfwInsert.previewHeight,
            nsfwInsert.previewByteSize,
            Number(nsfwInsert.previewAnimated),
            nsfwInsert.blurKey,
            GALLERY_NSFW_BLUR_CONTENT_TYPE,
            nowText,
            nowText,
            job.id,
            job.generation,
            job.user_id,
            job.target_id,
            GALLERY_MAX_MEDIA_PER_CHARACTER,
        ),
        env.DB.prepare(
            `INSERT OR IGNORE INTO admin_image_review_queue (media_id, created_at, queued_at)
             SELECT id, created_at, ? FROM character_media WHERE id = ?`,
        ).bind(nowText, request.mediaId),
        env.DB.prepare(
            `UPDATE image_upload_jobs
             SET state = 'ready', result_json = ?, error_code = NULL, error_message = NULL, updated_at = ?
             WHERE id = ? AND generation = ? AND state IN ('queued', 'processing', 'waiting_for_sources')
               AND EXISTS (
                   SELECT 1
                   FROM character_media
                   WHERE id = ?
                     AND user_id = ?
                     AND character_id = ?
               )`,
        ).bind(JSON.stringify({media}), nowText, job.id, job.generation, request.mediaId, job.user_id, job.target_id),
        successfulSourceCleanupStatement(env.DB, job.id, job.generation, now),
    ])
    const [mediaResult, , jobResult] = results as [D1Result, D1Result, D1Result, ...D1Result[]]

    if (mediaResult.meta.changes === 0 && jobResult.meta.changes === 0) {
        await env.DB.prepare(
            `UPDATE image_upload_jobs
             SET state = 'failed', error_code = 'gallery_capacity_exceeded',
                 error_message = ?, updated_at = ?
             WHERE id = ?
               AND generation = ?
               AND state IN ('queued', 'processing', 'waiting_for_sources')
               AND NOT EXISTS (
                   SELECT 1
                   FROM character_media
                   WHERE id = ?
                     AND user_id = ?
                     AND character_id = ?
               )`,
        )
            .bind(
                `Characters can contain ${GALLERY_MAX_MEDIA_PER_CHARACTER} gallery images or fewer`,
                nowText,
                job.id,
                job.generation,
                request.mediaId,
                job.user_id,
                job.target_id,
            )
            .run()
    }

    return jobResult.meta.changes > 0
}

type GalleryInsertVariant = {
    imageKey: string | null
    imageContentType: string | null
    width: number | null
    height: number | null
    byteSize: number | null
    previewKey: string | null
    previewWidth: number | null
    previewHeight: number | null
    previewByteSize: number | null
    previewAnimated: boolean
    blurKey: string | null
}

function galleryInsertVariant(output: GalleryTaskOutput | null): GalleryInsertVariant {
    if (!output) {
        return {
            imageKey: null,
            imageContentType: null,
            width: null,
            height: null,
            byteSize: null,
            previewKey: null,
            previewWidth: null,
            previewHeight: null,
            previewByteSize: null,
            previewAnimated: false,
            blurKey: null,
        }
    }

    return {...output, previewAnimated: output.previewAnimated === true}
}

function galleryPublicResult(
    baseUrl: string,
    job: JobRow,
    request: {mediaId: string; sfwArtist: string; nsfwArtist: string},
    sfw: GalleryTaskOutput | null,
    nsfw: GalleryTaskOutput | null,
    now: string,
): Record<string, unknown> {
    const sfwResult = galleryPublicVariant(baseUrl, job, request.mediaId, sfw)
    const nsfwResult = galleryPublicVariant(baseUrl, job, request.mediaId, nsfw)

    return {
        id: request.mediaId,
        sfwImageKey: sfwResult.imageKey,
        nsfwImageKey: nsfwResult.imageKey,
        sfwContentType: sfwResult.imageContentType,
        nsfwContentType: nsfwResult.imageContentType,
        sfwImageUrl: sfwResult.imageUrl,
        nsfwImageUrl: nsfwResult.imageUrl,
        sfwPreviewImageKey: sfwResult.previewKey,
        nsfwPreviewImageKey: nsfwResult.previewKey,
        nsfwBlurImageKey: nsfwResult.blurKey,
        sfwPreviewImageUrl: sfwResult.previewUrl,
        nsfwPreviewImageUrl: nsfwResult.previewUrl,
        nsfwBlurImageUrl: nsfwResult.blurUrl,
        sfwArtist: request.sfwArtist,
        nsfwArtist: request.nsfwArtist,
        sfwWidth: sfwResult.width,
        sfwHeight: sfwResult.height,
        sfwByteSize: sfwResult.byteSize,
        nsfwWidth: nsfwResult.width,
        nsfwHeight: nsfwResult.height,
        nsfwByteSize: nsfwResult.byteSize,
        sfwPreviewWidth: sfwResult.previewWidth,
        sfwPreviewHeight: sfwResult.previewHeight,
        sfwPreviewByteSize: sfwResult.previewByteSize,
        nsfwPreviewWidth: nsfwResult.previewWidth,
        nsfwPreviewHeight: nsfwResult.previewHeight,
        nsfwPreviewByteSize: nsfwResult.previewByteSize,
        createdAt: now,
        updatedAt: now,
    }
}

type GalleryPublicVariant = GalleryInsertVariant & {
    imageUrl: string | null
    previewUrl: string | null
    blurUrl: string | null
}

function galleryPublicVariant(baseUrl: string, job: JobRow, mediaId: string, output: GalleryTaskOutput | null): GalleryPublicVariant {
    const values = galleryInsertVariant(output)

    if (!output) {
        return {...values, imageUrl: null, previewUrl: null, blurUrl: null}
    }

    return {
        ...values,
        imageUrl: characterMediaImageUrl(
            baseUrl,
            job.user_id,
            job.target_id,
            mediaId,
            output.imageKey,
            output.rating,
            output.imageContentType,
        ),
        previewUrl:
            output.previewKey && (!isAnimatedImageContentType(output.imageContentType) || values.previewAnimated)
                ? characterMediaPreviewImageUrl(
                      baseUrl,
                      job.user_id,
                      job.target_id,
                      mediaId,
                      output.previewKey,
                      output.rating,
                      GALLERY_PREVIEW_CONTENT_TYPE,
                  )
                : null,
        blurUrl: output.blurKey
            ? characterMediaNsfwBlurImageUrl(baseUrl, job.user_id, job.target_id, mediaId, output.blurKey, GALLERY_NSFW_BLUR_CONTENT_TYPE)
            : null,
    }
}

async function queueGalleryOutputCleanup(db: D1Database, jobId: string, output: GalleryTaskOutput, now: Date): Promise<void> {
    const notBefore = toSqlTimestamp(new Date(now.getTime() + IMAGE_CLEANUP_GRACE_MS))
    const nowText = toSqlTimestamp(now)
    await db.batch(canceledGalleryOutputCleanupStatements(db, jobId, output, notBefore, nowText))
}

function canceledSourceCleanupStatement(
    db: D1Database,
    jobId: string,
    notBefore: string,
    nowText: string,
    userId?: string,
): D1PreparedStatement {
    return db
        .prepare(
            `INSERT OR IGNORE INTO image_cleanup_tasks (
                 id, job_id, bucket, object_key, state, not_before, created_at, updated_at
             )
             SELECT lower(hex(randomblob(16))), sources.job_id, 'source', sources.object_key,
                    'pending', ?, ?, ?
             FROM image_upload_sources AS sources
             JOIN image_upload_jobs AS jobs ON jobs.id = sources.job_id
             WHERE sources.job_id = ?
               AND jobs.state = 'canceled'
               AND (? IS NULL OR jobs.user_id = ?)`,
        )
        .bind(notBefore, nowText, nowText, jobId, userId ?? null, userId ?? null)
}

function canceledGalleryOutputCleanupStatements(
    db: D1Database,
    jobId: string,
    output: GalleryTaskOutput,
    notBefore: string,
    nowText: string,
): D1PreparedStatement[] {
    const keys = [output.imageObjectKey, output.previewObjectKey, output.blurObjectKey].filter((key): key is string => Boolean(key))
    return keys.map((key) =>
        db
            .prepare(
                `INSERT OR IGNORE INTO image_cleanup_tasks (
                     id, job_id, bucket, object_key, state, not_before, created_at, updated_at
                 )
                 SELECT ?, ?, 'media', ?, 'pending', ?, ?, ?
                 WHERE EXISTS (
                     SELECT 1 FROM image_upload_jobs WHERE id = ? AND state = 'canceled'
                 )`,
            )
            .bind(crypto.randomUUID(), jobId, key, notBefore, nowText, nowText, jobId),
    )
}

function galleryMediaId(task: TaskRow): string {
    const request = JSON.parse(task.request_json) as {mediaId: string}
    return request.mediaId
}

function fileStem(key: string): string {
    const file = key.slice(key.lastIndexOf('/') + 1)
    return file.replace(/\.[^.]+$/, '')
}

async function taskLeaseIsHeld(db: D1Database, taskId: string, leaseId: string): Promise<boolean> {
    const row = await db
        .prepare(
            `SELECT 1 AS held
             FROM image_processing_tasks
             WHERE id = ? AND lease_id = ? AND state = 'processing'`,
        )
        .bind(taskId, leaseId)
        .first<{held: number}>()

    return row?.held === 1
}

function successfulSourceCleanupStatement(db: D1Database, jobId: string, generation: number, now: Date): D1PreparedStatement {
    const nowText = toSqlTimestamp(now)
    return db
        .prepare(
            `INSERT OR IGNORE INTO image_cleanup_tasks (
                 id, job_id, bucket, object_key, state, not_before, created_at, updated_at
             )
             SELECT lower(hex(randomblob(16))), sources.job_id, 'source', sources.object_key,
                    'pending', ?, ?, ?
             FROM image_upload_sources AS sources
             JOIN image_upload_jobs AS jobs ON jobs.id = sources.job_id
             WHERE jobs.id = ? AND jobs.generation = ? AND jobs.state = 'ready'`,
        )
        .bind(toSqlTimestamp(new Date(now.getTime() + IMAGE_CLEANUP_GRACE_MS)), nowText, nowText, jobId, generation)
}

async function publishSquareOutput(
    db: D1Database,
    task: TaskRow,
    leaseId: string,
    outputKey: string,
    outputUrl: string,
    now: Date,
    durationMs: number,
): Promise<boolean> {
    const key = fileStem(outputKey)
    const old = await currentTargetImage(db, task)
    const targetUpdate = targetUpdateStatement(db, task, leaseId, key, now)
    const attemptNumber = task.sharp_attempts + 1
    const resultJson = JSON.stringify({contentType: 'image/avif', key, objectKey: outputKey, url: outputUrl})
    const statements = [
        targetUpdate,
        // changes() checks the target update immediately before this statement in the batch.
        db
            .prepare(
                `UPDATE image_processing_tasks
             SET state = 'ready', sharp_attempts = ?, lease_id = NULL, lease_expires_at = NULL,
                 output_json = ?, error_code = NULL, error_message = NULL, updated_at = ?
             WHERE id = ? AND lease_id = ? AND state = 'processing' AND changes() = 1`,
            )
            .bind(attemptNumber, resultJson, toSqlTimestamp(now), task.id, leaseId),
        db
            .prepare(
                `INSERT INTO image_processing_attempts (
                     id, task_id, attempt_number, container_id, state, duration_ms, created_at, finished_at
                 )
                 SELECT ?, ?, ?, ?, 'ready', ?, ?, ?
                 WHERE EXISTS (
                     SELECT 1 FROM image_processing_tasks
                     WHERE id = ? AND state = 'ready' AND output_json = ?
                 )`,
            )
            .bind(
                crypto.randomUUID(),
                task.id,
                attemptNumber,
                'myoc-docker-sharp-pool',
                Math.max(0, durationMs),
                toSqlTimestamp(now),
                toSqlTimestamp(now),
                task.id,
                resultJson,
            ),
        db
            .prepare(
                `UPDATE image_upload_jobs
             SET state = 'ready', result_json = ?, error_code = NULL, error_message = NULL, updated_at = ?
             WHERE id = ? AND generation = ? AND state IN ('queued', 'processing', 'waiting_for_sources')
               AND EXISTS (
                   SELECT 1 FROM image_processing_tasks
                   WHERE id = ? AND state = 'ready' AND output_json = ?
               )`,
            )
            .bind(resultJson, toSqlTimestamp(now), task.job_id, task.generation, task.id, resultJson),
        successfulSourceCleanupStatement(db, task.job_id, task.generation, now),
    ]

    if (old) {
        statements.push(
            db
                .prepare(
                    `INSERT OR IGNORE INTO image_cleanup_tasks (
                     id, job_id, bucket, object_key, state, not_before, created_at, updated_at
                 )
                 SELECT ?, ?, 'media', ?, 'pending', ?, ?, ?
                 WHERE EXISTS (
                     SELECT 1 FROM image_upload_jobs
                     WHERE id = ? AND state = 'ready' AND result_json = ?
                 )`,
                )
                .bind(
                    crypto.randomUUID(),
                    task.job_id,
                    old,
                    toSqlTimestamp(new Date(now.getTime() + IMAGE_CLEANUP_GRACE_MS)),
                    toSqlTimestamp(now),
                    toSqlTimestamp(now),
                    task.job_id,
                    resultJson,
                ),
            db
                .prepare(
                    `INSERT OR IGNORE INTO image_cleanup_tasks (
                     id, job_id, bucket, object_key, state, not_before, created_at, updated_at
                 )
                 SELECT ?, ?, 'source', ?, 'pending', ?, ?, ?
                 WHERE EXISTS (
                     SELECT 1 FROM image_upload_jobs
                     WHERE id = ? AND state = 'ready' AND result_json = ?
                 )`,
                )
                .bind(
                    crypto.randomUUID(),
                    task.job_id,
                    thumbnailOriginalObjectKey(old),
                    toSqlTimestamp(new Date(now.getTime() + IMAGE_CLEANUP_GRACE_MS)),
                    toSqlTimestamp(now),
                    toSqlTimestamp(now),
                    task.job_id,
                    resultJson,
                ),
        )
    }

    const results = await db.batch(statements)
    const [targetResult, , , jobResult] = results as [D1Result, D1Result, D1Result, D1Result, ...D1Result[]]
    return targetResult.meta.changes > 0 && jobResult.meta.changes > 0
}

function targetUpdateStatement(db: D1Database, task: TaskRow, leaseId: string, key: string, now: Date): D1PreparedStatement {
    const nowText = toSqlTimestamp(now)

    if (task.target_type === 'user_profile') {
        return db
            .prepare(
                `UPDATE users
                 SET profile_photo_key = ?, profile_photo_content_type = 'image/avif'
                 WHERE id = ?
                   AND EXISTS (SELECT 1 FROM image_upload_jobs WHERE id = ? AND generation = ? AND state != 'canceled')
                   AND EXISTS (
                       SELECT 1 FROM image_processing_tasks
                       WHERE id = ? AND lease_id = ? AND state = 'processing'
                   )`,
            )
            .bind(key, task.user_id, task.job_id, task.generation, task.id, leaseId)
    }

    if (task.target_type === 'character_profile') {
        return db
            .prepare(
                `UPDATE characters
                 SET profile_image_key = ?, profile_image_content_type = 'image/avif', updated_at = ?
                 WHERE id = ? AND user_id = ?
                   AND EXISTS (SELECT 1 FROM image_upload_jobs WHERE id = ? AND generation = ? AND state != 'canceled')
                   AND EXISTS (
                       SELECT 1 FROM image_processing_tasks
                       WHERE id = ? AND lease_id = ? AND state = 'processing'
                   )`,
            )
            .bind(key, nowText, task.target_id, task.user_id, task.job_id, task.generation, task.id, leaseId)
    }

    return db
        .prepare(
            `UPDATE character_folders
             SET folder_image_key = ?, folder_image_content_type = 'image/avif', updated_at = ?
             WHERE id = ? AND user_id = ?
               AND EXISTS (SELECT 1 FROM image_upload_jobs WHERE id = ? AND generation = ? AND state != 'canceled')
               AND EXISTS (
                   SELECT 1 FROM image_processing_tasks
                   WHERE id = ? AND lease_id = ? AND state = 'processing'
               )`,
        )
        .bind(key, nowText, task.target_id, task.user_id, task.job_id, task.generation, task.id, leaseId)
}

async function currentTargetImage(db: D1Database, task: TaskRow): Promise<string | null> {
    if (task.target_type === 'user_profile') {
        const row = await db
            .prepare(`SELECT profile_photo_key AS image_key FROM users WHERE id = ?`)
            .bind(task.user_id)
            .first<{image_key: string | null}>()
        return row?.image_key ? profilePhotoObjectKey(task.user_id, row.image_key) : null
    }

    if (task.target_type === 'character_profile') {
        const row = await db
            .prepare(`SELECT profile_image_key AS image_key FROM characters WHERE id = ? AND user_id = ?`)
            .bind(task.target_id, task.user_id)
            .first<{image_key: string | null}>()
        return row?.image_key ? characterProfileImageObjectKey(task.user_id, task.target_id, row.image_key) : null
    }

    const row = await db
        .prepare(`SELECT folder_image_key AS image_key FROM character_folders WHERE id = ? AND user_id = ?`)
        .bind(task.target_id, task.user_id)
        .first<{image_key: string | null}>()
    return row?.image_key ? characterFolderImageObjectKey(task.user_id, task.target_id, row.image_key) : null
}

function outputObjectKey(task: TaskRow): string {
    const key = `avif-${crypto.randomUUID()}`

    if (task.target_type === 'user_profile') {
        return profilePhotoObjectKey(task.user_id, key)
    }

    if (task.target_type === 'character_profile') {
        return characterProfileImageObjectKey(task.user_id, task.target_id, key)
    }

    return characterFolderImageObjectKey(task.user_id, task.target_id, key)
}

async function readTask(db: D1Database, taskId: string): Promise<TaskRow | null> {
    return await db
        .prepare(
            `SELECT tasks.*, sources.object_key AS source_key, sources.content_type AS source_content_type,
                    sources.byte_size AS source_byte_size, sources.width AS source_width,
                    sources.height AS source_height, sources.rating AS source_rating,
                    jobs.user_id, jobs.target_id, jobs.target_type, jobs.generation, jobs.state AS job_state,
                    jobs.request_json
             FROM image_processing_tasks AS tasks
             JOIN image_upload_sources AS sources ON sources.id = tasks.source_id
             JOIN image_upload_jobs AS jobs ON jobs.id = tasks.job_id
             WHERE tasks.id = ?`,
        )
        .bind(taskId)
        .first<TaskRow>()
}

async function releaseTaskLease(db: D1Database, taskId: string, leaseId: string, now: Date): Promise<void> {
    await db
        .prepare(
            `UPDATE image_processing_tasks
         SET state = 'queued', lease_id = NULL, lease_expires_at = NULL, updated_at = ?
         WHERE id = ? AND lease_id = ? AND state = 'processing'`,
        )
        .bind(toSqlTimestamp(now), taskId, leaseId)
        .run()
}

async function recordFailedAttempt(
    db: D1Database,
    task: TaskRow,
    leaseId: string,
    attemptNumber: number,
    error: unknown,
    terminal: boolean,
    now: Date,
    durationMs: number,
): Promise<void> {
    const code = error instanceof PreviewValidationError ? 'invalid_image' : 'processor_failed'
    const message = code === 'invalid_image' ? 'The image could not be processed.' : 'Image processing failed. Try again.'
    const nextState = terminal ? 'failed' : 'queued'
    const statements = [
        db
            .prepare(
                `INSERT INTO image_processing_attempts (
                 id, task_id, attempt_number, container_id, state, error_code, duration_ms, created_at, finished_at
             )
             SELECT ?, ?, ?, ?, 'failed', ?, ?, ?, ?
             WHERE EXISTS (
                 SELECT 1 FROM image_processing_tasks
                 WHERE id = ? AND lease_id = ? AND state = 'processing'
             )`,
            )
            .bind(
                crypto.randomUUID(),
                task.id,
                attemptNumber,
                'myoc-docker-sharp-pool',
                code,
                Math.max(0, durationMs),
                toSqlTimestamp(now),
                toSqlTimestamp(now),
                task.id,
                leaseId,
            ),
        db
            .prepare(
                `UPDATE image_processing_tasks
             SET state = ?, sharp_attempts = ?, lease_id = NULL, lease_expires_at = NULL,
                 error_code = ?, error_message = ?,
                 failure_event_id = CASE WHEN ? THEN run_id END,
                 failure_reported_at = NULL, updated_at = ?
             WHERE id = ? AND lease_id = ? AND state = 'processing'`,
            )
            .bind(nextState, attemptNumber, code, message, Number(terminal), toSqlTimestamp(now), task.id, leaseId),
    ]

    if (terminal) {
        statements.push(
            db
                .prepare(
                    `UPDATE image_upload_jobs
                 SET state = 'failed', error_code = ?, error_message = ?, updated_at = ?
                 WHERE id = ? AND state IN ('queued', 'processing', 'waiting_for_sources')
                   AND EXISTS (
                       SELECT 1 FROM image_processing_tasks
                       WHERE id = ? AND state = 'failed' AND failure_event_id = ?
                   )`,
                )
                .bind(code, message, toSqlTimestamp(now), task.job_id, task.id, task.run_id),
        )
    }

    await db.batch(statements)
}

async function failTask(db: D1Database, task: TaskRow, leaseId: string, code: string, message: string, now: Date): Promise<void> {
    await db.batch([
        db
            .prepare(
                `UPDATE image_processing_tasks
             SET state = 'failed', lease_id = NULL, lease_expires_at = NULL,
                 error_code = ?, error_message = ?, failure_event_id = run_id,
                 failure_reported_at = NULL, updated_at = ?
             WHERE id = ? AND lease_id = ?`,
            )
            .bind(code, message, toSqlTimestamp(now), task.id, leaseId),
        db
            .prepare(
                `UPDATE image_upload_jobs
             SET state = 'failed', error_code = ?, error_message = ?, updated_at = ?
             WHERE id = ? AND state IN ('queued', 'processing', 'waiting_for_sources')
               AND EXISTS (
                   SELECT 1 FROM image_processing_tasks
                   WHERE id = ? AND state = 'failed' AND failure_event_id = ?
               )`,
            )
            .bind(code, message, toSqlTimestamp(now), task.job_id, task.id, task.run_id),
    ])
}

const IMAGE_QUEUE_HANDOFF_BASE_URL = 'https://myoc-backend/api/internal/image-queue'

async function sendUploadProcessingMessage(
    env: MediaRuntimeBindings,
    message: ImageUploadProcessingMessage,
    outboxId: string,
): Promise<void> {
    if (env.HONO) {
        await sendImageQueueHandoff(env.HONO, '/upload', {outboxId, message})
        return
    }

    if (!env.IMAGE_PROCESSING_QUEUE) {
        throw new Error('Image processing queue binding is not configured.')
    }

    await env.IMAGE_PROCESSING_QUEUE.send(message, {contentType: 'json'})
}

async function sendUploadFailureMessage(
    env: Pick<MediaRuntimeBindings, 'IMAGE_PROCESSING_DLQ'>,
    message: ImageProcessingFailureMessage,
): Promise<void> {
    if (!env.IMAGE_PROCESSING_DLQ) {
        throw new Error('Image processing dead-letter queue binding is not configured.')
    }

    await env.IMAGE_PROCESSING_DLQ.send(message, {contentType: 'json'})
}

class ImageQueueHandoffConflictError extends Error {}

async function sendImageQueueHandoff(handoff: Fetcher, path: string, payload: {outboxId: string; message: unknown}): Promise<void> {
    const response = await handoff.fetch(`${IMAGE_QUEUE_HANDOFF_BASE_URL}${path}`, {
        method: 'POST',
        headers: {
            'content-type': 'application/json',
        },
        body: JSON.stringify(payload),
    })
    await response.body?.cancel().catch(() => undefined)

    if (response.status === 409) {
        throw new ImageQueueHandoffConflictError('Image queue handoff outbox item was already claimed or is not due')
    }

    if (!response.ok) {
        throw new Error(`Image queue handoff failed with status ${response.status}`)
    }
}

export async function hasUnreportedImageTaskFailures(db: D1Database, jobId: string): Promise<boolean> {
    const row = await db
        .prepare(
            `SELECT 1
             FROM image_processing_tasks
             WHERE job_id = ? AND state = 'failed' AND failure_event_id IS NOT NULL AND failure_reported_at IS NULL
             LIMIT 1`,
        )
        .bind(jobId)
        .first<number>()

    return row !== null
}

async function reportPendingImageTaskFailures(
    env: Pick<MediaRuntimeBindings, 'DB' | 'IMAGE_PROCESSING_DLQ'>,
    filter: {jobId?: string; taskId?: string} = {},
): Promise<void> {
    const conditions = ["state = 'failed'", 'failure_event_id IS NOT NULL', 'failure_reported_at IS NULL']
    const values: string[] = []

    if (filter.jobId) {
        conditions.push('job_id = ?')
        values.push(filter.jobId)
    }

    if (filter.taskId) {
        conditions.push('id = ?')
        values.push(filter.taskId)
    }

    const failures = await env.DB.prepare(
        `SELECT id, job_id, run_id, failure_event_id, error_code, error_message
         FROM image_processing_tasks
         WHERE ${conditions.join(' AND ')}
         ORDER BY updated_at, id
         LIMIT ?`,
    )
        .bind(...values, IMAGE_UPLOAD_RECONCILE_LIMIT)
        .all<FailedTaskReportRow>()

    for (const failure of failures.results) {
        try {
            await recordAdminErrorLog(env.DB, {
                source: 'image-processing',
                messageId: failure.failure_event_id,
                jobId: failure.job_id,
                taskId: failure.id,
                errorCode: failure.error_code,
                errorMessage: failure.error_message,
            })
            const failureMessage = {
                version: 1,
                kind: 'upload',
                taskId: failure.id,
                failureId: failure.failure_event_id,
                jobId: failure.job_id,
                errorCode: failure.error_code,
                error: failure.error_message.slice(0, 2_000),
            } satisfies ImageProcessingFailureMessage
            await sendUploadFailureMessage(env, failureMessage)
            await env.DB.prepare(
                `UPDATE image_processing_tasks
                 SET failure_reported_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND state = 'failed' AND failure_event_id = ? AND failure_reported_at IS NULL`,
            )
                .bind(failure.id, failure.failure_event_id)
                .run()
        } catch (error) {
            console.error(
                JSON.stringify({
                    event: 'image_task_failure_report_failed',
                    taskId: failure.id,
                    failureId: failure.failure_event_id,
                    error: errorMessage(error),
                }),
            )
        }
    }
}

async function getOwnedImageUploadJob(db: D1Database, userId: string, jobId: string): Promise<JobRow | null> {
    return await db
        .prepare(
            `SELECT id, user_id, batch_id, target_type, target_id, state, generation, idempotency_key,
                    last_retry_idempotency_key, request_json, result_json, error_code, error_message,
                    deadline_at, created_at, updated_at
             FROM image_upload_jobs
             WHERE id = ? AND user_id = ?`,
        )
        .bind(jobId, userId)
        .first<JobRow>()
}

function statusFromRow(row: JobRow): ImageUploadStatus {
    const request = JSON.parse(row.request_json) as {kind: ImageUploadKind}
    return {
        id: row.id,
        batchId: row.batch_id,
        state: publicState(row.state),
        kind: request.kind,
        result: row.result_json ? (JSON.parse(row.result_json) as Record<string, unknown>) : null,
        error: row.error_code && row.error_message ? {code: row.error_code, message: row.error_message} : null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    }
}

function publicState(state: ImageUploadInternalState): ImageUploadStatus['state'] {
    if (state === 'uploading') return 'uploading'
    if (state === 'processing' || state === 'publishing') return 'processing'
    if (state === 'ready' || state === 'failed' || state === 'canceled') return state
    return 'waiting'
}

function validateSquareSource(bytes: Uint8Array): void {
    if (bytes.byteLength === 0 || bytes.byteLength > SQUARE_SOURCE_MAX_BYTES) {
        throw new ImageUploadValidationError('The cropped PNG must be 3 MB or smaller')
    }

    const dimensions = readGalleryImageDimensions(bytes, 'image/png')

    if (dimensions?.width !== 512 || dimensions.height !== 512) {
        throw new ImageUploadValidationError('The cropped PNG must be exactly 512x512 pixels')
    }
}

async function assertOwnedTarget(db: D1Database, userId: string, targetType: JobRow['target_type'], targetId: string): Promise<void> {
    if (targetType === 'user_profile') {
        if (targetId !== userId) throw new ImageUploadValidationError('The profile target is invalid')
        return
    }

    const row = await (targetType === 'character_profile' || targetType === 'gallery_create' || targetType === 'gallery_replace'
        ? db.prepare(`SELECT id FROM characters WHERE id = ? AND user_id = ?`)
        : db.prepare(`SELECT id FROM character_folders WHERE id = ? AND user_id = ?`)
    )
        .bind(targetId, userId)
        .first<{id: string}>()

    if (!row) {
        throw new ImageUploadValidationError(targetType === 'character_profile' ? 'Character not found' : 'Folder not found')
    }
}

function targetTypeForKind(kind: Exclude<ImageUploadKind, 'gallery'>): JobRow['target_type'] {
    if (kind === 'user-profile') return 'user_profile'
    if (kind === 'character-profile') return 'character_profile'
    return 'folder_image'
}

function recipeForKind(kind: Exclude<ImageUploadKind, 'gallery'>): TaskRow['recipe'] {
    if (kind === 'user-profile') return 'user-profile-v1'
    if (kind === 'character-profile') return 'character-profile-v1'
    return 'folder-image-v1'
}

function cleanupStatementsForOutput(db: D1Database, jobId: string, outputJson: string, now: Date): D1PreparedStatement[] {
    const parsed = JSON.parse(outputJson) as {objectKey?: unknown}
    return typeof parsed.objectKey === 'string'
        ? [
              db
                  .prepare(
                      `INSERT OR IGNORE INTO image_cleanup_tasks (
                       id, job_id, bucket, object_key, state, not_before, created_at, updated_at
                   ) VALUES (?, ?, 'media', ?, 'pending', ?, ?, ?)`,
                  )
                  .bind(
                      crypto.randomUUID(),
                      jobId,
                      parsed.objectKey,
                      toSqlTimestamp(new Date(now.getTime() + IMAGE_CLEANUP_GRACE_MS)),
                      toSqlTimestamp(now),
                      toSqlTimestamp(now),
                  ),
              db
                  .prepare(
                      `INSERT OR IGNORE INTO image_cleanup_tasks (
                       id, job_id, bucket, object_key, state, not_before, created_at, updated_at
                   ) VALUES (?, ?, 'source', ?, 'pending', ?, ?, ?)`,
                  )
                  .bind(
                      crypto.randomUUID(),
                      jobId,
                      thumbnailOriginalObjectKey(parsed.objectKey),
                      toSqlTimestamp(new Date(now.getTime() + IMAGE_CLEANUP_GRACE_MS)),
                      toSqlTimestamp(now),
                      toSqlTimestamp(now),
                  ),
          ]
        : []
}

function errorMessage(error: unknown): string {
    return (error instanceof Error && error.message ? error.message : String(error)).slice(0, 2_000)
}

function trimTrailingSlashes(value: string): string {
    let end = value.length

    while (end > 0 && value[end - 1] === '/') {
        end -= 1
    }

    return value.slice(0, end)
}

function mediaObjectUrl(baseUrl: string, key: string): string {
    const encodedKey = key.split('/').map(encodeURIComponent).join('/')
    return `${trimTrailingSlashes(baseUrl)}/${encodedKey}`
}
