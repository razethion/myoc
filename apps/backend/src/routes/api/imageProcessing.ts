import {type Context, Hono} from 'hono'
import {getCurrentUser} from '../../lib/auth/session'
import {
    createImageAdmissionToken,
    createImageOverflowToken,
    verifyImageAdmissionToken,
    verifyImageOverflowToken,
} from '../../lib/http/imageAdmission'
import {checkRateLimit, isInternalServiceRequest} from '../../lib/http/internalService'
import {jsonResponse} from '../../lib/http/jsonResponse'
import {readJsonUpTo} from '../../lib/http/requestBody'
import {ErrorResponseSchema, ImageAdmissionResponseSchema, OkResponseSchema} from '../../lib/http/responseSchemas'
import {MEDIA_PREVIEW_TOTAL_CONTAINER_COUNT, WEB_IMAGE_PROCESSING_CONTAINER_COUNT} from '../../lib/media/previewGeneration'
import type {Bindings} from '../../types/bindings'

const ALLOWED_IMAGE_OPERATIONS = new Set(['preview', 'blur', 'square', 'height-chart'])
const ADMISSION_JSON_MAX_BYTES = 1024
const ADMISSION_RATE_LIMIT_KEY = 'image-processing-proxy'
const SUBJECT_ID_MAX_LENGTH = 200
const BACKEND_IMAGE_PROCESSING_START_INDEX = WEB_IMAGE_PROCESSING_CONTAINER_COUNT
const BACKEND_IMAGE_PROCESSING_CONTAINER_COUNT = MEDIA_PREVIEW_TOTAL_CONTAINER_COUNT - WEB_IMAGE_PROCESSING_CONTAINER_COUNT

export const imageProcessingRoutes = new Hono<{Bindings: Bindings}>()

imageProcessingRoutes.get('/', (c) => {
    if (!isInternalServiceRequest(c.req.raw)) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Not found'}, 404)
    }

    return jsonResponse(c, OkResponseSchema, {ok: true})
})

imageProcessingRoutes.post('/admit', async (c) => {
    if (!isInternalServiceRequest(c.req.raw)) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Not found'}, 404)
    }

    const currentUser = await getCurrentUser(c)
    if (!currentUser) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const body = await readJsonUpTo<{operation?: unknown; subject?: unknown}>(c.req.raw, ADMISSION_JSON_MAX_BYTES).catch(() => null)
    const record = body && !body.tooLarge && typeof body.value === 'object' && body.value !== null ? body.value : null
    const operation = typeof record?.operation === 'string' ? record.operation : null
    const subject = typeof record?.subject === 'string' ? record.subject : null

    if (!operation || !ALLOWED_IMAGE_OPERATIONS.has(operation) || !subject) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid image processing request'}, 400)
    }

    if (!(await isAuthorizedImageProcessingSubject(c.env.DB, currentUser.id, subject))) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing subject is not authorized'}, 403)
    }

    const rateLimit = await checkRateLimit(c.env.IMAGE_PROCESSING_INTERNAL_RATE_LIMITER, ADMISSION_RATE_LIMIT_KEY)

    if (rateLimit === 'unavailable') {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }

    if (rateLimit === 'limited') {
        c.header('Retry-After', '60')
        return jsonResponse(c, ErrorResponseSchema, {error: 'Too many image processing requests'}, 429)
    }

    const token = c.env.PREVIEW_PROCESSOR_TOKEN
    if (!token) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }

    let admissionToken: string
    try {
        admissionToken = await createImageAdmissionToken(token, operation, subject)
    } catch {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }

    return jsonResponse(c, ImageAdmissionResponseSchema, {token: admissionToken})
})

imageProcessingRoutes.post('/:containerIndex/images/:operation', async (c) => {
    if (!isInternalServiceRequest(c.req.raw)) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Not found'}, 404)
    }

    const containerIndex = Number(c.req.param('containerIndex'))
    const operation = c.req.param('operation')

    if (
        !Number.isInteger(containerIndex) ||
        containerIndex < 0 ||
        containerIndex >= WEB_IMAGE_PROCESSING_CONTAINER_COUNT ||
        !ALLOWED_IMAGE_OPERATIONS.has(operation)
    ) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid image processing request'}, 400)
    }

    const token = c.env.PREVIEW_PROCESSOR_TOKEN
    if (!token || !c.env.MYOC_DOCKER_SHARP_CONTAINER) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }

    const admissionToken = c.req.header('x-image-admission')
    if (!admissionToken) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing admission is required'}, 403)
    }

    const admission = await verifyImageAdmissionToken(token, admissionToken, operation)
    if (!admission) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid image processing admission'}, 403)
    }

    const admissionLimit = await checkRateLimit(c.env.IMAGE_PROCESSING_ADMISSION_RATE_LIMITER, `admission:${admission.nonce}`)
    if (admissionLimit === 'unavailable') {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }
    if (admissionLimit === 'limited') {
        c.header('Retry-After', '60')
        return jsonResponse(c, ErrorResponseSchema, {error: 'Too many image processing attempts'}, 429)
    }

    const response = await forwardToContainer(c, containerIndex, token)

    if (response.status === 429) {
        let overflowToken: string | null = null
        try {
            overflowToken = await createImageOverflowToken(token, operation, admission.subject)
        } catch {
            overflowToken = null
        }

        if (overflowToken) {
            const headers = new Headers(response.headers)
            headers.set('x-image-overflow-token', overflowToken)
            // Internal service-binding response wrapper that forwards a busy container status plus
            // backend-signed overflow admission for the Web Worker; it is not a public body proxy.
            // nosemgrep: myoc.routes.no-image-body-proxy
            return await new Response(response.body, {
                headers,
                status: response.status,
                statusText: response.statusText,
            })
        }
    }

    return response
})

imageProcessingRoutes.post('/overflow/:containerIndex/images/:operation', async (c) => {
    if (!isInternalServiceRequest(c.req.raw)) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Not found'}, 404)
    }

    const containerIndex = Number(c.req.param('containerIndex'))
    const operation = c.req.param('operation')

    if (
        !Number.isInteger(containerIndex) ||
        containerIndex < BACKEND_IMAGE_PROCESSING_START_INDEX ||
        containerIndex >= BACKEND_IMAGE_PROCESSING_START_INDEX + BACKEND_IMAGE_PROCESSING_CONTAINER_COUNT ||
        !ALLOWED_IMAGE_OPERATIONS.has(operation)
    ) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid image processing request'}, 400)
    }

    const token = c.env.PREVIEW_PROCESSOR_TOKEN
    if (!token || !c.env.MYOC_DOCKER_SHARP_CONTAINER) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }

    const overflowToken = c.req.header('x-image-overflow')
    if (!overflowToken) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image overflow admission is required'}, 403)
    }

    const overflow = await verifyImageOverflowToken(token, overflowToken, operation)
    if (!overflow) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid image overflow admission'}, 403)
    }

    const overflowLimit = await checkRateLimit(c.env.IMAGE_PROCESSING_ADMISSION_RATE_LIMITER, `overflow:${overflow.nonce}`)
    if (overflowLimit === 'unavailable') {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }
    if (overflowLimit === 'limited') {
        c.header('Retry-After', '60')
        return jsonResponse(c, ErrorResponseSchema, {error: 'Too many image processing attempts'}, 429)
    }

    return await forwardToContainer(c, containerIndex, token)
})

async function forwardToContainer(c: Context<{Bindings: Bindings}>, containerIndex: number, token: string): Promise<Response> {
    const containerNamespace = c.env.MYOC_DOCKER_SHARP_CONTAINER
    if (!containerNamespace) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }

    const operation = c.req.param('operation')
    const container = containerNamespace.get(containerNamespace.idFromName(`myoc-docker-sharp-${containerIndex}`))
    const init: RequestInit & {duplex?: 'half'} = {
        method: 'POST',
        headers: {
            authorization: `Bearer ${token}`,
            'content-type': c.req.header('content-type') ?? 'application/octet-stream',
        },
    }

    if (c.req.raw.body) {
        init.body = c.req.raw.body
        init.duplex = 'half'
    }

    try {
        const search = new URL(c.req.raw.url).search
        const response = await container.fetch(`https://container/images/${operation}${search}`, init)
        // The Web Worker cannot access the private Sharp container namespace. This service-binding-only
        // endpoint forwards only allow-listed image operations without exposing the container itself.
        // nosemgrep: myoc.routes.no-image-body-proxy
        return new Response(response.body, {
            headers: response.headers,
            status: response.status,
            statusText: response.statusText,
        })
    } catch (error) {
        console.error('Image processing proxy failed', {
            containerIndex,
            operation,
            error: error instanceof Error ? error.message : String(error),
        })
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service failed'}, 502)
    }
}

async function isAuthorizedImageProcessingSubject(db: D1Database, userId: string, subject: string): Promise<boolean> {
    if (subject.length > SUBJECT_ID_MAX_LENGTH) {
        return false
    }

    const separator = subject.indexOf(':')
    if (separator <= 0 || separator !== subject.lastIndexOf(':')) {
        return false
    }

    const kind = subject.slice(0, separator)
    const id = subject.slice(separator + 1)

    if (!id || id.length > SUBJECT_ID_MAX_LENGTH) {
        return false
    }

    if (kind === 'user') {
        return id === userId
    }

    if (kind === 'character') {
        return (await db.prepare('SELECT 1 AS ok FROM characters WHERE id = ? AND user_id = ? LIMIT 1').bind(id, userId).first()) !== null
    }

    if (kind === 'folder') {
        return (
            (await db.prepare('SELECT 1 AS ok FROM character_folders WHERE id = ? AND user_id = ? LIMIT 1').bind(id, userId).first()) !==
            null
        )
    }

    if (kind === 'media') {
        return (
            (await db.prepare('SELECT 1 AS ok FROM character_media WHERE id = ? AND user_id = ? LIMIT 1').bind(id, userId).first()) !== null
        )
    }

    return false
}
