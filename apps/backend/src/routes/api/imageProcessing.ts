import {type Context, Hono} from 'hono'
import {createImageAdmissionToken, verifyImageAdmissionToken} from '../../lib/http/imageAdmission'
import {checkInternalRateLimit, checkRateLimit, isInternalServiceRequest} from '../../lib/http/internalService'
import {jsonResponse} from '../../lib/http/jsonResponse'
import {readJsonUpTo} from '../../lib/http/requestBody'
import {ErrorResponseSchema, ImageAdmissionResponseSchema, OkResponseSchema} from '../../lib/http/responseSchemas'
import {WEB_IMAGE_PROCESSING_CONTAINER_COUNT} from '../../lib/media/previewGeneration'
import type {Bindings} from '../../types/bindings'

const ALLOWED_IMAGE_OPERATIONS = new Set(['preview', 'blur', 'square', 'height-chart'])
const ADMISSION_JSON_MAX_BYTES = 1024
const ADMISSION_RATE_LIMIT_KEY = 'image-processing-proxy'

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

    const body = await readJsonUpTo<{operation?: unknown}>(c.req.raw, ADMISSION_JSON_MAX_BYTES).catch(() => null)
    const operation = body && !body.tooLarge && typeof body.value === 'object' && body.value !== null ? body.value.operation : null

    if (typeof operation !== 'string' || !ALLOWED_IMAGE_OPERATIONS.has(operation)) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid image processing request'}, 400)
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
        admissionToken = await createImageAdmissionToken(token, operation)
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
    const containerNamespace = c.env.MYOC_DOCKER_SHARP_CONTAINER

    if (!containerNamespace || !token) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }

    const limitResponse = await checkProxyRequestAdmission(c, token, operation)
    if (limitResponse) {
        return limitResponse
    }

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
})

async function checkProxyRequestAdmission(c: Context<{Bindings: Bindings}>, token: string, operation: string): Promise<Response | null> {
    const admissionToken = c.req.header('x-image-admission')

    if (admissionToken) {
        const admission = await verifyImageAdmissionToken(token, admissionToken, operation)

        if (admission) {
            const admissionLimit = await checkRateLimit(c.env.IMAGE_PROCESSING_ADMISSION_RATE_LIMITER, `admission:${admission.nonce}`)

            if (admissionLimit === 'unavailable') {
                return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
            }

            if (admissionLimit === 'ok') {
                return null
            }
        }
    }

    const rateLimit = await checkInternalRateLimit(c.env, ADMISSION_RATE_LIMIT_KEY)

    if (rateLimit === 'unavailable') {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }

    if (rateLimit === 'limited') {
        c.header('Retry-After', '60')
        return jsonResponse(c, ErrorResponseSchema, {error: 'Too many image processing requests'}, 429)
    }

    return null
}
