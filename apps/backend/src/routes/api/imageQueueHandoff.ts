import {Hono} from 'hono'
import {z} from 'zod'
import {toSqlTimestamp} from '../../lib/auth/session'
import {checkInternalRateLimit, isInternalServiceRequest} from '../../lib/http/internalService'
import {jsonResponse} from '../../lib/http/jsonResponse'
import {readJsonUpTo} from '../../lib/http/requestBody'
import {ErrorResponseSchema, OkResponseSchema} from '../../lib/http/responseSchemas'
import {IMAGE_OUTBOX_CLAIM_MS} from '../../lib/media/imageUploadJobs'
import type {Bindings} from '../../types/bindings'
import {ImageProcessingMessageSchema} from '../../types/imageProcessing'

const HANDOFF_JSON_MAX_BYTES = 64 * 1024
const UploadHandoffRequestSchema = z
    .object({
        outboxId: z.string().min(1).max(200),
        message: ImageProcessingMessageSchema,
    })
    .strict()

export const imageQueueHandoffRoutes = new Hono<{Bindings: Bindings}>()

imageQueueHandoffRoutes.post('/upload', async (c) => {
    if (!isInternalServiceRequest(c.req.raw)) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Not found'}, 404)
    }

    const rateLimit = await checkInternalRateLimit(c.env, 'image-queue-upload-handoff')

    if (rateLimit === 'unavailable') {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing queue is unavailable'}, 503)
    }

    if (rateLimit === 'limited') {
        c.header('Retry-After', '60')
        return jsonResponse(c, ErrorResponseSchema, {error: 'Too many image queue handoff requests'}, 429)
    }

    const body = await readHandoffJson(c.req.raw)
    if (body === null) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid JSON body'}, 400)
    }

    const parsed = UploadHandoffRequestSchema.safeParse(body)
    if (!parsed.success || parsed.data.message.kind !== 'upload') {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid upload processing message'}, 400)
    }

    const {outboxId, message} = parsed.data
    if (!message.runId) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid upload processing message'}, 400)
    }

    const nowDate = new Date()
    const now = toSqlTimestamp(nowDate)
    const claimExpiresAt = toSqlTimestamp(new Date(nowDate.getTime() + IMAGE_OUTBOX_CLAIM_MS))
    const claim = await c.env.DB.prepare(
        `UPDATE image_queue_outbox
         SET sent_at = ?
         WHERE id = ?
           AND task_id = ?
           AND state = 'pending'
           AND next_attempt_at <= ?
           AND (sent_at IS NULL OR sent_at <= ?)
           AND EXISTS (
               SELECT 1 FROM image_processing_tasks
               WHERE id = ? AND run_id = ?
           )`,
    )
        .bind(claimExpiresAt, outboxId, message.taskId, now, now, message.taskId, message.runId)
        .run()

    if (claim.meta.changes === 0) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'No pending upload outbox item'}, 409)
    }

    try {
        await c.env.IMAGE_PROCESSING_QUEUE.send(message, {contentType: 'json'})
        await c.env.DB.batch([
            c.env.DB.prepare(
                `UPDATE image_queue_outbox
                 SET state = 'sent', send_attempts = send_attempts + 1, sent_at = ?
                 WHERE id = ? AND task_id = ? AND state = 'pending' AND sent_at = ?`,
            ).bind(now, outboxId, message.taskId, claimExpiresAt),
            c.env.DB.prepare(
                `UPDATE image_processing_tasks
                 SET last_enqueued_at = ?, updated_at = ?
                 WHERE id = ? AND state = 'queued' AND run_id = ?`,
            ).bind(now, now, message.taskId, message.runId),
        ])
    } catch (error) {
        const nextAttempt = toSqlTimestamp(new Date(nowDate.getTime() + 5_000))
        await c.env.DB.prepare(
            `UPDATE image_queue_outbox
             SET sent_at = NULL, send_attempts = send_attempts + 1, next_attempt_at = ?
             WHERE id = ? AND task_id = ? AND state = 'pending' AND sent_at = ?`,
        )
            .bind(nextAttempt, outboxId, message.taskId, claimExpiresAt)
            .run()
        const task = await c.env.DB.prepare('SELECT job_id FROM image_processing_tasks WHERE id = ?')
            .bind(message.taskId)
            .first<{job_id: string}>()
        console.error('Image upload queue handoff failed', {
            outboxId,
            jobId: task?.job_id ?? null,
            taskId: message.taskId,
            error: error instanceof Error ? error.message : String(error),
        })
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing queue is unavailable'}, 503)
    }

    return jsonResponse(c, OkResponseSchema, {ok: true}, 202)
})

async function readHandoffJson(request: Request): Promise<unknown> {
    try {
        const result = await readJsonUpTo<unknown>(request, HANDOFF_JSON_MAX_BYTES)
        return result.tooLarge ? null : result.value
    } catch {
        return null
    }
}
