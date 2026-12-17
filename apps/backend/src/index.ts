import {Hono} from 'hono'

export {ContainerProxy} from '@cloudflare/containers'

import {consumeImageProcessingDeadLetterQueue} from './lib/admin/deadLetterQueue'
import {runAdminJob} from './lib/admin/jobs'
import {consumeMediaPreviewRegenerationMessage} from './lib/admin/mediaPreviewQueue'
import {consumeThumbnailRegenerationMessage} from './lib/admin/thumbnailRegeneration'
import {securityHeaders} from './lib/http/securityHeaders'
import {consumeImageUploadProcessingMessage, reconcileImageUploads} from './lib/media/imageUploadJobs'
import {apiRoutes} from './routes/api'
import {pageRoutes, renderNotFoundPage} from './routes/pages'
import type {Bindings} from './types/bindings'
import {ImageProcessingFailureMessageSchema, ImageProcessingMessageSchema} from './types/imageProcessing'

export {MyocDockerSharpContainer} from './containers/MyocDockerSharpContainer'
export {RegenerateMediaPreviewsWorkflow} from './workflows/RegenerateMediaPreviewsWorkflow'

const D1_BACKUP_CRON = '0 8 * * *'
const R2_MEDIA_CLEANUP_CRON = '0 9 * * *'
const LEADERBOARD_REFRESH_CRON = '0 10 * * *'
const IMAGE_UPLOAD_RECONCILE_CRON = '* * * * *'

const app = new Hono<{Bindings: Bindings}>()

app.use('*', securityHeaders)
app.route('/api', apiRoutes)
app.route('/', pageRoutes)

app.notFound(async (c) => renderNotFoundPage(c))

const worker = app as typeof app & {
    queue: (batch: MessageBatch, env: Bindings, ctx: ExecutionContext) => Promise<void>
    scheduled: (event: ScheduledEvent, env: Bindings, ctx: ExecutionContext) => void
}

worker.queue = async (batch, env, _ctx) => {
    if (batch.queue === env.IMAGE_PROCESSING_DLQ_NAME) {
        await consumeImageProcessingDeadLetterQueue(batch, env)
        return
    }

    if (batch.queue === env.IMAGE_UPLOAD_QUEUE_NAME) {
        await consumeImageUploadQueue(batch, env)
        return
    }

    await consumeImageProcessingQueue(batch, env)
}

export async function consumeImageUploadQueue(batch: MessageBatch, env: Bindings, now = () => new Date()): Promise<void> {
    await Promise.all(
        batch.messages.map(async (message) => {
            const failure = ImageProcessingFailureMessageSchema.safeParse(message.body)

            if (failure.success && failure.data.kind === 'upload') {
                // The web Worker reports upload failures through this isolated upload
                // queue, then marks the task reported so a retry can proceed. Validate
                // the durable failure log instead of the task's current run state so a
                // retry cannot make the queued dead-letter copy stale.
                const recorded = await env.DB.prepare(
                    `SELECT 1
                     FROM admin_error_logs
                     WHERE source = 'image-processing'
                       AND message_id = ?
                       AND job_id = ?
                       AND task_id = ?
                       AND error_code = ?
                     LIMIT 1`,
                )
                    .bind(failure.data.failureId, failure.data.jobId, failure.data.taskId, failure.data.errorCode)
                    .first<number>()

                if (recorded === null) {
                    console.error(
                        JSON.stringify({
                            event: 'image_upload_failure_report_rejected',
                            messageId: message.id,
                            taskId: failure.data.taskId,
                        }),
                    )
                    message.ack()
                    return
                }

                await env.IMAGE_PROCESSING_DLQ.send(failure.data, {contentType: 'json'})
                message.ack()
                return
            }

            const parsed = ImageProcessingMessageSchema.safeParse(message.body)

            if (!parsed.success || parsed.data.kind !== 'upload') {
                console.error(
                    JSON.stringify({
                        event: 'image_upload_queue_invalid_message',
                        messageId: message.id,
                    }),
                )
                message.ack()
                return
            }

            await consumeImageUploadProcessingMessage(message, parsed.data, env, now)
        }),
    )
}

export async function consumeImageProcessingQueue(batch: MessageBatch, env: Bindings, now = () => new Date()): Promise<void> {
    await Promise.all(
        batch.messages.map(async (message) => {
            const parsed = ImageProcessingMessageSchema.safeParse(message.body)

            if (!parsed.success) {
                console.error(
                    JSON.stringify({
                        event: 'image_processing_invalid_message',
                        messageId: message.id,
                    }),
                )
                message.ack()
                return
            }

            if (parsed.data.kind === 'upload') {
                await consumeImageUploadProcessingMessage(message, parsed.data, env, now)
                return
            }

            if (parsed.data.kind === 'media-regeneration') {
                await consumeMediaPreviewRegenerationMessage(message, parsed.data, env, now)
                return
            }

            await consumeThumbnailRegenerationMessage(message, parsed.data, env, now)
        }),
    )
}

worker.scheduled = (event, env, ctx) => {
    if (event.cron === IMAGE_UPLOAD_RECONCILE_CRON) {
        ctx.waitUntil(reconcileImageUploads(env))
        return
    }

    if (event.cron === D1_BACKUP_CRON) {
        ctx.waitUntil(
            runAdminJob(env, 'd1-backup', {
                cron: event.cron,
                triggerSource: 'cron',
            }),
        )
        return
    }

    if (event.cron === R2_MEDIA_CLEANUP_CRON) {
        ctx.waitUntil(
            runAdminJob(env, 'r2-media-cleanup', {
                cron: event.cron,
                triggerSource: 'cron',
            }),
        )
        return
    }

    if (event.cron === LEADERBOARD_REFRESH_CRON) {
        ctx.waitUntil(
            runAdminJob(env, 'leaderboard-refresh', {
                cron: event.cron,
                triggerSource: 'cron',
            }),
        )
        return
    }

    console.warn('Unhandled scheduled cron trigger', {
        cron: event.cron,
    })
}

// Cloudflare Workers loads this default export from wrangler.jsonc.
// noinspection JSUnusedGlobalSymbols
export default worker
