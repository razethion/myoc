import {z} from 'zod'
import {jsonError, jsonResponse} from '../http/json'
import {readFormDataUpTo} from '../http/requestBody'
import {ErrorResponseSchema, responseSchema} from '../http/responseSchemas'
import {
    cancelImageUploadJob,
    createSquareImageUploadJob,
    getImageUploadBatchStatus,
    getImageUploadStatus,
    hasUnreportedImageTaskFailures,
    IMAGE_UPLOAD_FAILURE_REPORT_PENDING_ERROR,
    ImageUploadConflictError,
    ImageUploadKindSchema,
    ImageUploadQuotaError,
    ImageUploadValidationError,
    retryImageUploadJob,
} from '../media/imageUploadJobs'
import {enforceImageUploadRateLimits, IMAGE_UPLOAD_RETRY_AFTER_SECONDS} from '../media/imageUploadRateLimit'
import {NON_HTML_CONTENT_SECURITY_POLICY} from '../securityHeaders'
import type {ApiContext} from './types'

const IMAGE_UPLOAD_FORM_MAX_BYTES = 3 * 1024 * 1024 + 64 * 1024
const IDEMPOTENCY_KEY_MAX_LENGTH = 200
const SquareImageUploadKindSchema = z.enum(['user-profile', 'character-profile', 'folder-image'])
const ImageUploadStatusSchema = z
    .object({
        id: z.string(),
        batchId: z.string().nullable(),
        state: z.enum(['checking', 'uploading', 'waiting', 'processing', 'ready', 'failed', 'canceled']),
        kind: ImageUploadKindSchema,
        result: z.record(z.string(), z.unknown()).nullable(),
        error: z.object({code: z.string(), message: z.string()}).strict().nullable(),
        createdAt: z.string(),
        updatedAt: z.string(),
    })
    .strict()
const ImageUploadResponseSchema = responseSchema({job: ImageUploadStatusSchema, statusUrl: z.string()})
const ImageUploadBatchResponseSchema = responseSchema({jobs: z.array(ImageUploadStatusSchema)})

export async function handleCreateImageUpload(c: ApiContext): Promise<Response> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const limited = await enforceImageUploadRateLimits(c, currentUser.id)

    if (limited) {
        return limited
    }

    const idempotencyKey = readIdempotencyKey(c.header('idempotency-key'))

    if (!idempotencyKey) {
        return jsonResponse(ErrorResponseSchema, {error: 'A valid Idempotency-Key header is required'}, 400)
    }

    const form = await readFormDataUpTo(c.request, IMAGE_UPLOAD_FORM_MAX_BYTES)

    if (!form) {
        return jsonResponse(ErrorResponseSchema, {error: 'Image upload is too large'}, 413)
    }

    const kind = SquareImageUploadKindSchema.safeParse(form.get('kind'))
    const targetId = form.get('targetId')
    const batchId = form.get('batchId')
    const source = form.get('source')

    if (!kind.success || typeof targetId !== 'string' || targetId.length === 0 || !(source instanceof File)) {
        return jsonResponse(ErrorResponseSchema, {error: 'Image upload data is invalid'}, 400)
    }

    if (source.type.toLowerCase() !== 'image/png') {
        return jsonResponse(ErrorResponseSchema, {error: 'The cropped image must be a PNG image'}, 400)
    }

    try {
        const job = await createSquareImageUploadJob(c.env, {
            userId: currentUser.id,
            kind: kind.data,
            targetId,
            idempotencyKey,
            batchId: typeof batchId === 'string' && batchId ? batchId : null,
            bytes: new Uint8Array(await source.arrayBuffer()),
        })
        return jsonResponse(ImageUploadResponseSchema, {job, statusUrl: `/api/image-uploads/${encodeURIComponent(job.id)}`}, 202)
    } catch (error) {
        const mapped = imageUploadErrorResponse(c, error)

        if (mapped) {
            return mapped
        }

        throw error
    }
}

export async function handleGetImageUploadStatus(c: ApiContext): Promise<Response> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const job = await getImageUploadStatus(c.env.DB, currentUser.id, c.param('jobId'))

    if (!job) {
        return jsonResponse(ErrorResponseSchema, {error: 'Image upload not found'}, 404)
    }

    const etag = jobEtag(job.id, job.updatedAt, job.state)

    if (c.header('if-none-match') === etag) {
        return new Response(null, {headers: {etag, 'Content-Security-Policy': NON_HTML_CONTENT_SECURITY_POLICY}, status: 304})
    }

    return jsonResponse(ImageUploadResponseSchema, {job, statusUrl: c.url.pathname}, 200, {etag})
}

export async function handleRetryImageUpload(c: ApiContext): Promise<Response> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const backend = c.env.HONO

    if (backend && (await hasUnreportedImageTaskFailures(c.env.DB, c.param('jobId')))) {
        return await delegateRetryToBackend(c, backend, currentUser.csrfToken)
    }

    const limited = await enforceImageUploadRateLimits(c, currentUser.id)

    if (limited) {
        return limited
    }

    const idempotencyKey = readIdempotencyKey(c.header('idempotency-key'))

    if (!idempotencyKey) {
        return jsonResponse(ErrorResponseSchema, {error: 'A valid Idempotency-Key header is required'}, 400)
    }

    try {
        const job = await retryImageUploadJob(c.env, currentUser.id, c.param('jobId'), idempotencyKey)

        if (!job) {
            return jsonResponse(ErrorResponseSchema, {error: 'Image upload not found'}, 404)
        }

        return jsonResponse(ImageUploadResponseSchema, {job, statusUrl: c.url.pathname.replace(/\/retry$/, '')}, 202)
    } catch (error) {
        if (backend && error instanceof ImageUploadConflictError && error.message === IMAGE_UPLOAD_FAILURE_REPORT_PENDING_ERROR) {
            return await delegateRetryToBackend(c, backend, currentUser.csrfToken)
        }

        const mapped = imageUploadErrorResponse(c, error)

        if (mapped) {
            return mapped
        }

        throw error
    }
}

async function delegateRetryToBackend(c: ApiContext, backend: Fetcher, csrfToken: string): Promise<Response> {
    const retryUrl = new URL(`/api/image-uploads/${encodeURIComponent(c.param('jobId'))}/retry`, c.url)
    const headers = new Headers(c.request.headers)
    headers.delete('content-length')
    headers.delete('expect')
    headers.delete('transfer-encoding')
    headers.set('x-csrf-token', csrfToken)

    return await backend.fetch(retryUrl.toString(), {
        headers,
        method: 'POST',
    })
}

export async function handleCancelImageUpload(c: ApiContext): Promise<Response> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    await cancelImageUploadJob(c.env.DB, currentUser.id, c.param('jobId'))
    const job = await getImageUploadStatus(c.env.DB, currentUser.id, c.param('jobId'))

    if (!job) {
        return jsonResponse(ErrorResponseSchema, {error: 'Image upload not found'}, 404)
    }

    return jsonResponse(ImageUploadResponseSchema, {job, statusUrl: c.url.pathname})
}

export async function handleGetImageUploadBatch(c: ApiContext): Promise<Response> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const jobs = await getImageUploadBatchStatus(c.env.DB, currentUser.id, c.param('batchId'))
    return jsonResponse(ImageUploadBatchResponseSchema, {jobs})
}

function imageUploadErrorResponse(_c: ApiContext, error: unknown): Response | null {
    if (error instanceof ImageUploadConflictError) {
        return jsonResponse(ErrorResponseSchema, {error: error.message}, 409)
    }

    if (error instanceof ImageUploadValidationError) {
        return jsonResponse(ErrorResponseSchema, {error: error.message}, 400)
    }

    if (error instanceof ImageUploadQuotaError) {
        return jsonError(error.message, 429, {'Retry-After': String(IMAGE_UPLOAD_RETRY_AFTER_SECONDS)})
    }

    return null
}

function readIdempotencyKey(value: string | null | undefined): string | null {
    const normalized = value?.trim() ?? ''
    return normalized.length >= 8 && normalized.length <= IDEMPOTENCY_KEY_MAX_LENGTH ? normalized : null
}

function jobEtag(jobId: string, updatedAt: string, state: string): string {
    const source = `${jobId}:${updatedAt}:${state}`
    let hash = 2_166_136_261
    for (let index = 0; index < source.length; index += 1) hash = Math.imul(hash ^ source.charCodeAt(index), 16_777_619)
    return `W/"${(hash >>> 0).toString(16)}"`
}
