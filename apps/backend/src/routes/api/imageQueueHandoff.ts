import {Hono} from 'hono'
import {toSqlTimestamp} from '../../lib/auth/session'
import {checkInternalRateLimit, isInternalServiceRequest} from '../../lib/http/internalService'
import {jsonResponse} from '../../lib/http/jsonResponse'
import {readJsonUpTo} from '../../lib/http/requestBody'
import {ErrorResponseSchema, OkResponseSchema} from '../../lib/http/responseSchemas'
import type {Bindings} from '../../types/bindings'
import {ImageProcessingMessageSchema} from '../../types/imageProcessing'

const HANDOFF_JSON_MAX_BYTES = 64 * 1024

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

    const parsed = ImageProcessingMessageSchema.safeParse(body)
    if (!parsed.success || parsed.data.kind !== 'upload') {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid upload processing message'}, 400)
    }

    const now = toSqlTimestamp(new Date())
    const pendingOutbox = await c.env.DB.prepare(
        `SELECT id
         FROM image_queue_outbox
         WHERE task_id = ? AND state = 'pending' AND next_attempt_at <= ?
         LIMIT 1`,
    )
        .bind(parsed.data.taskId, now)
        .first<{id: string}>()

    if (!pendingOutbox) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'No pending upload outbox item'}, 409)
    }

    try {
        await c.env.IMAGE_PROCESSING_QUEUE.send(parsed.data, {contentType: 'json'})
        await c.env.DB.batch([
            c.env.DB.prepare(
                `UPDATE image_queue_outbox
                 SET state = 'sent', send_attempts = send_attempts + 1, sent_at = ?
                 WHERE id = ? AND state = 'pending'`,
            ).bind(now, pendingOutbox.id),
            c.env.DB.prepare(
                `UPDATE image_processing_tasks
                 SET last_enqueued_at = ?, updated_at = ?
                 WHERE id = ? AND state = 'queued'`,
            ).bind(now, now, parsed.data.taskId),
        ])
    } catch (error) {
        console.error('Image upload queue handoff failed', {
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
