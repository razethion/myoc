import {Hono} from 'hono'
import {isInternalServiceRequest} from '../../lib/http/internalService'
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

    const body = await readHandoffJson(c.req.raw)
    if (body === null) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid JSON body'}, 400)
    }

    const parsed = ImageProcessingMessageSchema.safeParse(body)
    if (!parsed.success || parsed.data.kind !== 'upload') {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid upload processing message'}, 400)
    }

    try {
        await c.env.IMAGE_PROCESSING_QUEUE.send(parsed.data, {contentType: 'json'})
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
