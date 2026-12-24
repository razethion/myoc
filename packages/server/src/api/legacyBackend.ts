import type {ApiContext} from './types'

const INTERNAL_IMAGE_PROCESSING_URL = 'https://myoc-backend/api/internal/image-processing'

type InternalBackendRequestInit = RequestInit & {duplex?: 'half'}

export async function fallbackToLegacyBackendForImageProcessing(c: ApiContext): Promise<Response | null> {
    const backend = c.env.HONO

    if (!backend) {
        return null
    }

    let capabilityResponse: Response

    try {
        capabilityResponse = await backend.fetch(INTERNAL_IMAGE_PROCESSING_URL, {method: 'GET'})
    } catch {
        return null
    }

    if (capabilityResponse.ok) {
        return null
    }

    await capabilityResponse.body?.cancel().catch(() => undefined)

    if (capabilityResponse.status !== 404 && capabilityResponse.status !== 405) {
        return null
    }

    const init: InternalBackendRequestInit = {
        headers: c.request.headers,
        method: c.request.method,
        redirect: c.request.redirect,
    }

    if (c.request.body) {
        init.body = c.request.body
        init.duplex = 'half'
    }

    return await backend.fetch(c.url.toString(), init)
}
