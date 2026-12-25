import {jsonError} from '../http/json'
import type {CurrentUser} from '../session'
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
    currentUser: CurrentUser,
    operation: ImageProcessingOperation,
    subject: string,
    sourceUrl?: string,
    renewalToken?: string,
): Promise<ImageProcessingAdmission> {
    const backend = c.env.HONO

    if (!backend) {
        return {kind: 'local'}
    }

    const headers: Record<string, string> = {
        'content-type': 'application/json',
        'x-csrf-token': currentUser.csrfToken,
        cookie: c.request.headers.get('cookie') ?? '',
    }

    if (renewalToken) {
        headers['x-image-renewal'] = renewalToken
    }

    const payload: {operation: ImageProcessingOperation; subject: string; sourceUrl?: string} = {operation, subject}
    if (sourceUrl) {
        payload.sourceUrl = sourceUrl
    }

    let admissionResponse: Response

    try {
        admissionResponse = await backend.fetch(`${INTERNAL_IMAGE_PROCESSING_URL}/admit`, {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
        })
    } catch {
        return {kind: 'response', response: jsonError('Image processing service is unavailable', 503)}
    }

    if (!admissionResponse.ok) {
        return {kind: 'response', response: admissionResponse}
    }

    let token: unknown

    try {
        const body = await admissionResponse.json()
        token = body && typeof body === 'object' ? (body as {token?: unknown}).token : null
    } catch {
        token = null
    }

    if (typeof token !== 'string' || token.length === 0) {
        await admissionResponse.body?.cancel().catch(() => undefined)
        return {kind: 'response', response: jsonError('Image processing service is unavailable', 503)}
    }

    return {kind: 'token', token}
}
