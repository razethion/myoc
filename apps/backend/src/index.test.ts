import {beforeEach, describe, expect, it, vi} from 'vitest'
import worker from './index'
import {consumeImageProcessingDeadLetterQueue} from './lib/admin/deadLetterQueue'
import {runAdminJob} from './lib/admin/jobs'
import {consumeMediaPreviewRegenerationMessage} from './lib/admin/mediaPreviewQueue'
import {consumeThumbnailRegenerationMessage} from './lib/admin/thumbnailRegeneration'
import {consumeImageUploadProcessingMessage, reconcileImageUploads} from './lib/media/imageUploadJobs'
import {useTestDatabase} from './test/d1'
import {createWorkerEnv} from './test/workerBindings'
import type {Bindings} from './types/bindings'
import type {ImageProcessingFailureMessage} from './types/imageProcessing'

vi.mock('./lib/admin/jobs', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./lib/admin/jobs')>()

    return {
        ...actual,
        runAdminJob: vi.fn(async () => ({
            jobName: 'd1-backup',
            runId: 'run-1',
            status: 'success',
        })),
    }
})

vi.mock('./lib/media/imageUploadJobs', async (importOriginal) => {
    const actual = await importOriginal<typeof import('./lib/media/imageUploadJobs')>()
    return {
        ...actual,
        consumeImageUploadProcessingMessage: vi.fn(async () => undefined),
        reconcileImageUploads: vi.fn(async () => undefined),
    }
})

vi.mock('./lib/admin/mediaPreviewQueue', () => ({
    consumeMediaPreviewRegenerationMessage: vi.fn(async () => undefined),
}))

vi.mock('./lib/admin/thumbnailRegeneration', () => ({
    consumeThumbnailRegenerationMessage: vi.fn(async () => undefined),
}))

vi.mock('./lib/admin/deadLetterQueue', () => ({
    consumeImageProcessingDeadLetterQueue: vi.fn(async () => undefined),
}))

const env = createWorkerEnv()
const db = useTestDatabase()

describe('worker scheduled handler', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it.each([
        ['* * * * *', 'image-upload-reconcile'],
        ['0 8 * * *', 'd1-backup'],
        ['0 9 * * *', 'r2-media-cleanup'],
        ['0 10 * * *', 'leaderboard-refresh'],
    ] as const)('runs the %s cron as %s', async (cron, jobName) => {
        const {ctx, waitUntilPromises} = createExecutionContext()

        worker.scheduled({cron} as ScheduledEvent, env, ctx)

        if (jobName === 'image-upload-reconcile') {
            expect(reconcileImageUploads).toHaveBeenCalledWith(env)
            expect(runAdminJob).not.toHaveBeenCalled()
        } else {
            expect(runAdminJob).toHaveBeenCalledWith(env, jobName, {
                cron,
                triggerSource: 'cron',
            })
        }
        expect(ctx.waitUntil).toHaveBeenCalledTimes(1)
        await Promise.all(waitUntilPromises)
    })

    it('warns without scheduling work for unknown cron triggers', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const {ctx} = createExecutionContext()

        try {
            worker.scheduled({cron: '15 4 * * *'} as ScheduledEvent, env, ctx)

            expect(runAdminJob).not.toHaveBeenCalled()
            expect(ctx.waitUntil).not.toHaveBeenCalled()
            expect(warn).toHaveBeenCalledWith('Unhandled scheduled cron trigger', {
                cron: '15 4 * * *',
            })
        } finally {
            warn.mockRestore()
        }
    })
})

describe('worker queue handler', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('acknowledges malformed work so it cannot block the queue', async () => {
        const ack = vi.fn()
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const batch = {
            queue: 'myoc-image-processing',
            messages: [
                {
                    ack,
                    attempts: 1,
                    body: {version: 2},
                    id: 'invalid-preview-task',
                    retry: vi.fn(),
                    timestamp: new Date(),
                },
            ],
        } as unknown as MessageBatch

        try {
            await worker.queue(batch, env, {} as ExecutionContext)
            expect(ack).toHaveBeenCalledOnce()
        } finally {
            error.mockRestore()
        }
    })

    it.each([
        [{version: 1, kind: 'upload', taskId: '00000000-0000-4000-8000-000000000001'}, consumeImageUploadProcessingMessage],
        [{version: 1, kind: 'media-regeneration', taskId: 'preview-task', runId: 'preview-run'}, consumeMediaPreviewRegenerationMessage],
        [
            {version: 1, kind: 'thumbnail-regeneration', taskId: 'thumbnail-task', runId: 'thumbnail-run'},
            consumeThumbnailRegenerationMessage,
        ],
    ] as const)('routes $kind work by its validated message kind', async (body, consumer) => {
        const message = {
            ack: vi.fn(),
            attempts: 1,
            body,
            id: 'message-1',
            retry: vi.fn(),
            timestamp: new Date(),
        } as unknown as Message
        const batch = {
            queue: 'myoc-image-processing',
            messages: [message],
        } as unknown as MessageBatch

        await worker.queue(batch, env, {} as ExecutionContext)

        expect(consumer).toHaveBeenCalledWith(message, body, env, expect.any(Function))
        for (const other of [
            consumeImageUploadProcessingMessage,
            consumeMediaPreviewRegenerationMessage,
            consumeThumbnailRegenerationMessage,
        ]) {
            if (other !== consumer) expect(other).not.toHaveBeenCalled()
        }
        expect(consumeImageProcessingDeadLetterQueue).not.toHaveBeenCalled()
    })

    it('routes upload processing messages on the dedicated upload queue', async () => {
        const body = {version: 1, kind: 'upload', taskId: '00000000-0000-4000-8000-000000000001'} as const
        const message = {
            ack: vi.fn(),
            attempts: 1,
            body,
            id: 'upload-message-1',
            retry: vi.fn(),
            timestamp: new Date(),
        } as unknown as Message
        const batch = {
            queue: env.IMAGE_UPLOAD_QUEUE_NAME,
            messages: [message],
        } as unknown as MessageBatch

        await worker.queue(batch, env, {} as ExecutionContext)

        expect(consumeImageUploadProcessingMessage).toHaveBeenCalledWith(message, body, env, expect.any(Function))
        expect(consumeMediaPreviewRegenerationMessage).not.toHaveBeenCalled()
        expect(consumeThumbnailRegenerationMessage).not.toHaveBeenCalled()
        expect(consumeImageProcessingDeadLetterQueue).not.toHaveBeenCalled()
    })

    it('rejects non-upload processing messages on the dedicated upload queue', async () => {
        const ack = vi.fn()
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const batch = {
            queue: env.IMAGE_UPLOAD_QUEUE_NAME,
            messages: [
                {
                    ack,
                    attempts: 1,
                    body: {version: 1, kind: 'media-regeneration', taskId: 'preview-task', runId: 'preview-run'},
                    id: 'upload-invalid-kind',
                    retry: vi.fn(),
                    timestamp: new Date(),
                },
            ],
        } as unknown as MessageBatch

        try {
            await worker.queue(batch, env, {} as ExecutionContext)
            expect(ack).toHaveBeenCalledOnce()
            expect(consumeImageUploadProcessingMessage).not.toHaveBeenCalled()
            expect(consumeMediaPreviewRegenerationMessage).not.toHaveBeenCalled()
            expect(consumeImageProcessingDeadLetterQueue).not.toHaveBeenCalled()
        } finally {
            error.mockRestore()
        }
    })

    it('forwards a verified upload failure report to the dead-letter queue', async () => {
        const taskId = crypto.randomUUID()
        const jobId = crypto.randomUUID()
        const failureId = crypto.randomUUID()
        const body = {
            version: 1,
            kind: 'upload',
            taskId,
            failureId,
            jobId,
            errorCode: 'invalid_image',
            error: 'The uploaded image could not be processed.',
        } as const satisfies ImageProcessingFailureMessage
        const deadLetter = createTestQueue<ImageProcessingFailureMessage>()
        const testEnv = createWorkerEnv({
            DB: db,
            IMAGE_PROCESSING_DLQ: deadLetter.queue as unknown as Bindings['IMAGE_PROCESSING_DLQ'],
        })
        await db
            .prepare(
                `INSERT INTO admin_error_logs (source, message_id, job_id, task_id, error_code, error_message)
                 VALUES ('image-processing', ?, ?, ?, ?, ?)`,
            )
            .bind(failureId, jobId, taskId, body.errorCode, body.error)
            .run()
        const ack = vi.fn()
        const batch = {
            queue: testEnv.IMAGE_UPLOAD_QUEUE_NAME,
            messages: [
                {
                    ack,
                    attempts: 1,
                    body,
                    id: 'upload-failure-report',
                    retry: vi.fn(),
                    timestamp: new Date(),
                },
            ],
        } as unknown as MessageBatch

        await worker.queue(batch, testEnv, {} as ExecutionContext)

        expect(ack).toHaveBeenCalledOnce()
        expect(deadLetter.messages).toEqual([{body}])
        expect(consumeImageUploadProcessingMessage).not.toHaveBeenCalled()
        expect(consumeImageProcessingDeadLetterQueue).not.toHaveBeenCalled()
    })

    it('leaves a verified upload failure report unacknowledged when dead-letter forwarding fails', async () => {
        const taskId = crypto.randomUUID()
        const jobId = crypto.randomUUID()
        const failureId = crypto.randomUUID()
        const body = {
            version: 1,
            kind: 'upload',
            taskId,
            failureId,
            jobId,
            errorCode: 'invalid_image',
            error: 'The uploaded image could not be processed.',
        } as const satisfies ImageProcessingFailureMessage
        const deadLetter = createTestQueue<ImageProcessingFailureMessage>()
        vi.mocked(deadLetter.queue.send).mockRejectedValueOnce(new Error('Dead-letter queue unavailable'))
        const testEnv = createWorkerEnv({
            DB: db,
            IMAGE_PROCESSING_DLQ: deadLetter.queue as unknown as Bindings['IMAGE_PROCESSING_DLQ'],
        })
        await db
            .prepare(
                `INSERT INTO admin_error_logs (source, message_id, job_id, task_id, error_code, error_message)
                 VALUES ('image-processing', ?, ?, ?, ?, ?)`,
            )
            .bind(failureId, jobId, taskId, body.errorCode, body.error)
            .run()
        const ack = vi.fn()
        const batch = {
            queue: testEnv.IMAGE_UPLOAD_QUEUE_NAME,
            messages: [
                {
                    ack,
                    attempts: 1,
                    body,
                    id: 'failed-upload-failure-forward',
                    retry: vi.fn(),
                    timestamp: new Date(),
                },
            ],
        } as unknown as MessageBatch

        await expect(worker.queue(batch, testEnv, {} as ExecutionContext)).rejects.toThrow('Dead-letter queue unavailable')

        expect(ack).not.toHaveBeenCalled()
        expect(deadLetter.messages).toEqual([])
        expect(consumeImageUploadProcessingMessage).not.toHaveBeenCalled()
    })

    it.each(['jobId', 'taskId', 'errorCode'] as const)('rejects an upload failure report with a mismatched %s', async (mismatch) => {
        const recordedTaskId = crypto.randomUUID()
        const recordedJobId = crypto.randomUUID()
        const failureId = crypto.randomUUID()
        const error = 'The uploaded image could not be processed.'
        await db
            .prepare(
                `INSERT INTO admin_error_logs (source, message_id, job_id, task_id, error_code, error_message)
                     VALUES ('image-processing', ?, ?, ?, 'invalid_image', ?)`,
            )
            .bind(failureId, recordedJobId, recordedTaskId, error)
            .run()
        const body = {
            version: 1,
            kind: 'upload',
            taskId: mismatch === 'taskId' ? crypto.randomUUID() : recordedTaskId,
            failureId,
            jobId: mismatch === 'jobId' ? crypto.randomUUID() : recordedJobId,
            errorCode: mismatch === 'errorCode' ? 'processor_failed' : 'invalid_image',
            error,
        } as const satisfies ImageProcessingFailureMessage
        const deadLetter = createTestQueue<ImageProcessingFailureMessage>()
        const testEnv = createWorkerEnv({
            DB: db,
            IMAGE_PROCESSING_DLQ: deadLetter.queue as unknown as Bindings['IMAGE_PROCESSING_DLQ'],
        })
        const ack = vi.fn()
        const errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const batch = {
            queue: testEnv.IMAGE_UPLOAD_QUEUE_NAME,
            messages: [
                {
                    ack,
                    attempts: 1,
                    body,
                    id: 'mismatched-upload-failure',
                    retry: vi.fn(),
                    timestamp: new Date(),
                },
            ],
        } as unknown as MessageBatch

        try {
            await worker.queue(batch, testEnv, {} as ExecutionContext)
            expect(ack).toHaveBeenCalledOnce()
            expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('image_upload_failure_report_rejected'))
            expect(deadLetter.messages).toEqual([])
            expect(consumeImageUploadProcessingMessage).not.toHaveBeenCalled()
        } finally {
            errorLog.mockRestore()
        }
    })

    it('rejects an upload failure report without a durable failure record', async () => {
        const body = {
            version: 1,
            kind: 'upload',
            taskId: crypto.randomUUID(),
            failureId: crypto.randomUUID(),
            jobId: crypto.randomUUID(),
            errorCode: 'invalid_image',
            error: 'The uploaded image could not be processed.',
        } as const
        const deadLetter = createTestQueue<ImageProcessingFailureMessage>()
        const testEnv = createWorkerEnv({
            DB: db,
            IMAGE_PROCESSING_DLQ: deadLetter.queue as unknown as Bindings['IMAGE_PROCESSING_DLQ'],
        })
        const ack = vi.fn()
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const batch = {
            queue: testEnv.IMAGE_UPLOAD_QUEUE_NAME,
            messages: [
                {
                    ack,
                    attempts: 1,
                    body,
                    id: 'rejected-upload-failure',
                    retry: vi.fn(),
                    timestamp: new Date(),
                },
            ],
        } as unknown as MessageBatch

        try {
            await worker.queue(batch, testEnv, {} as ExecutionContext)
            expect(ack).toHaveBeenCalledOnce()
            expect(error).toHaveBeenCalledWith(expect.stringContaining('image_upload_failure_report_rejected'))
            expect(deadLetter.messages).toEqual([])
            expect(consumeImageUploadProcessingMessage).not.toHaveBeenCalled()
        } finally {
            error.mockRestore()
        }
    })

    it('rejects a regeneration failure payload on the dedicated upload queue', async () => {
        const ack = vi.fn()
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
        const batch = {
            queue: env.IMAGE_UPLOAD_QUEUE_NAME,
            messages: [
                {
                    ack,
                    attempts: 1,
                    body: {
                        version: 1,
                        kind: 'media-regeneration',
                        taskId: 'preview-task',
                        runId: 'preview-run',
                        errorCode: 'failed',
                        error: 'Regeneration failed.',
                    },
                    id: 'invalid-regeneration-failure',
                    retry: vi.fn(),
                    timestamp: new Date(),
                },
            ],
        } as unknown as MessageBatch

        try {
            await worker.queue(batch, env, {} as ExecutionContext)
            expect(ack).toHaveBeenCalledOnce()
            expect(consumeImageUploadProcessingMessage).not.toHaveBeenCalled()
            expect(consumeImageProcessingDeadLetterQueue).not.toHaveBeenCalled()
        } finally {
            error.mockRestore()
        }
    })

    it('routes the shared dead-letter queue to its consumer', async () => {
        const batch = {
            queue: env.IMAGE_PROCESSING_DLQ_NAME,
            messages: [],
        } as unknown as MessageBatch

        await worker.queue(batch, env, {} as ExecutionContext)

        expect(consumeImageProcessingDeadLetterQueue).toHaveBeenCalledWith(batch, env)
        expect(consumeImageUploadProcessingMessage).not.toHaveBeenCalled()
        expect(consumeMediaPreviewRegenerationMessage).not.toHaveBeenCalled()
        expect(consumeThumbnailRegenerationMessage).not.toHaveBeenCalled()
    })
})

function createTestQueue<T>() {
    const messages: Array<{body: T}> = []
    const queue = {
        send: vi.fn(async (body: T) => {
            messages.push({body})
        }),
    }
    return {messages, queue}
}

function createExecutionContext(): {
    ctx: ExecutionContext
    waitUntilPromises: Array<Promise<unknown>>
} {
    const waitUntilPromises: Array<Promise<unknown>> = []
    const ctx = {
        waitUntil: vi.fn((promise: Promise<unknown>) => {
            waitUntilPromises.push(promise)
        }),
    } as unknown as ExecutionContext

    return {ctx, waitUntilPromises}
}
