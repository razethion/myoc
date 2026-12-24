import {Hono} from 'hono'
import {isInternalServiceRequest} from '../../lib/http/internalService'
import {jsonResponse} from '../../lib/http/jsonResponse'
import {ErrorResponseSchema} from '../../lib/http/responseSchemas'
import {MEDIA_PREVIEW_TOTAL_CONTAINER_COUNT} from '../../lib/media/previewGeneration'
import type {Bindings} from '../../types/bindings'

const ALLOWED_IMAGE_OPERATIONS = new Set(['preview', 'blur', 'square', 'height-chart'])

export const imageProcessingRoutes = new Hono<{Bindings: Bindings}>()

imageProcessingRoutes.post('/:containerIndex/images/:operation', async (c) => {
    if (!isInternalServiceRequest(c.req.raw)) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Not found'}, 404)
    }

    const containerIndex = Number(c.req.param('containerIndex'))
    const operation = c.req.param('operation')

    if (
        !Number.isInteger(containerIndex) ||
        containerIndex < 0 ||
        containerIndex >= MEDIA_PREVIEW_TOTAL_CONTAINER_COUNT ||
        !ALLOWED_IMAGE_OPERATIONS.has(operation)
    ) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid image processing request'}, 400)
    }

    const containerNamespace = c.env.MYOC_DOCKER_SHARP_CONTAINER
    const token = c.env.PREVIEW_PROCESSOR_TOKEN

    if (!containerNamespace || !token) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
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
