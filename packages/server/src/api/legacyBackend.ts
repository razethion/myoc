import {jsonError} from '../http/json'
import type {ApiContext} from './types'

const INTERNAL_IMAGE_PROCESSING_URL = 'https://myoc-backend/api/internal/image-processing'

type ImageProcessingOperation = 'preview' | 'blur' | 'square' | 'height-chart'

export type ImageProcessingAdmission = {kind: 'local'} | {kind: 'token'; token: string} | {kind: 'response'; response: Response}

type InternalBackendRequestInit = RequestInit & {duplex?: 'half'}

async function forwardToLegacyBackend(c: ApiContext, request: Request = c.request): Promise<Response | null> {
    const backend = c.env.HONO

    if (!backend) {
        return null
    }

    const init: InternalBackendRequestInit = {
        headers: request.headers,
        method: request.method,
        redirect: request.redirect,
    }

    if (request.body) {
        init.body = request.body
        init.duplex = 'half'
    }

    return await backend.fetch(c.url.toString(), init)
}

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
        await capabilityResponse.body?.cancel().catch(() => undefined)
        return null
    }

    await capabilityResponse.body?.cancel().catch(() => undefined)

    if (capabilityResponse.status !== 404 && capabilityResponse.status !== 405) {
        return null
    }

    return await forwardToLegacyBackend(c)
}

export async function acquireImageProcessingAdmission(
    c: ApiContext,
    operation: ImageProcessingOperation,
    fallbackRequest: Request = c.request,
): Promise<ImageProcessingAdmission> {
    const backend = c.env.HONO

    if (!backend) {
        return {kind: 'local'}
    }

    let admissionResponse: Response

    try {
        admissionResponse = await backend.fetch(`${INTERNAL_IMAGE_PROCESSING_URL}/admit`, {
            method: 'POST',
            headers: {'content-type': 'application/json'},
            body: JSON.stringify({operation}),
        })
    } catch {
        return await fallbackAfterAdmissionFailure(c, fallbackRequest)
    }

    if (!admissionResponse.ok) {
        await admissionResponse.body?.cancel().catch(() => undefined)
        return await fallbackAfterAdmissionFailure(c, fallbackRequest)
    }

    let token: unknown

    try {
        const body = await admissionResponse.json()
        token = body && typeof body === 'object' ? (body as {token?: unknown}).token : null
    } catch {
        token = null
    }

    if (typeof token !== 'string' || token.length === 0) {
        return await fallbackAfterAdmissionFailure(c, fallbackRequest)
    }

    return {kind: 'token', token}
}

async function fallbackAfterAdmissionFailure(c: ApiContext, fallbackRequest: Request): Promise<ImageProcessingAdmission> {
    try {
        const fallback = await forwardToLegacyBackend(c, fallbackRequest)
        if (fallback) {
            return {kind: 'response', response: fallback}
        }
    } catch {
        // Fall through to the service unavailable response.
    }

    return {kind: 'response', response: jsonError('Image processing service is unavailable', 503)}
}
