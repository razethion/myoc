import {Hono} from 'hono'
import {jsonResponse} from '../../lib/http/jsonResponse'
import {readJsonUpTo} from '../../lib/http/requestBody'
import {ErrorResponseSchema, OkResponseSchema} from '../../lib/http/responseSchemas'
import type {Bindings} from '../../types/bindings'
import {ImageProcessingFailureMessageSchema, ImageProcessingMessageSchema} from '../../types/imageProcessing'

const HANDOFF_JSON_MAX_BYTES = 64 * 1024

export const imageQueueHandoffRoutes = new Hono<{Bindings: Bindings}>()

imageQueueHandoffRoutes.post('/upload', async (c) => {
    if (!(await hasValidHandoffToken(c.req.raw, c.env.PREVIEW_PROCESSOR_TOKEN))) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Authentication required'}, 401)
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

imageQueueHandoffRoutes.post('/upload-failure', async (c) => {
    if (!(await hasValidHandoffToken(c.req.raw, c.env.PREVIEW_PROCESSOR_TOKEN))) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const body = await readHandoffJson(c.req.raw)
    if (body === null) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid JSON body'}, 400)
    }

    const parsed = ImageProcessingFailureMessageSchema.safeParse(body)
    if (!parsed.success || parsed.data.kind !== 'upload') {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid upload failure message'}, 400)
    }

    try {
        await c.env.IMAGE_PROCESSING_DLQ.send(parsed.data, {contentType: 'json'})
    } catch (error) {
        console.error('Image upload failure handoff failed', {
            error: error instanceof Error ? error.message : String(error),
        })
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing dead-letter queue is unavailable'}, 503)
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

async function hasValidHandoffToken(request: Request, expectedToken: string | undefined): Promise<boolean> {
    if (!expectedToken) {
        return false
    }

    const authorization = request.headers.get('authorization') ?? ''
    if (!authorization.startsWith('Bearer ')) {
        return false
    }

    const providedDigest = await sha256(authorization.slice('Bearer '.length))
    const expectedDigest = await sha256(expectedToken)
    let mismatch = 0

    for (let index = 0; index < providedDigest.length; index += 1) {
        mismatch |= (providedDigest[index] ?? 0) ^ (expectedDigest[index] ?? 0)
    }

    return mismatch === 0
}

async function sha256(value: string): Promise<Uint8Array> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
    return new Uint8Array(digest)
}
