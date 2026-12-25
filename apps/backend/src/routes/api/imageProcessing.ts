import {type Context, Hono} from 'hono'
import {getCurrentUser} from '../../lib/auth/session'
import {
    createImageAdmissionToken,
    createImageOverflowToken,
    digestImageSourceUrl,
    verifyImageAdmissionToken,
    verifyImageOverflowToken,
    verifyImageRenewalToken,
} from '../../lib/http/imageAdmission'
import {checkRateLimit, isInternalServiceRequest} from '../../lib/http/internalService'
import {jsonResponse} from '../../lib/http/jsonResponse'
import {readJsonUpTo} from '../../lib/http/requestBody'
import {ErrorResponseSchema, ImageAdmissionResponseSchema, OkResponseSchema} from '../../lib/http/responseSchemas'
import {MEDIA_PREVIEW_TOTAL_CONTAINER_COUNT, WEB_IMAGE_PROCESSING_CONTAINER_COUNT} from '../../lib/media/previewGeneration'
import type {Bindings} from '../../types/bindings'

const ALLOWED_IMAGE_OPERATIONS = new Set(['preview', 'blur', 'square', 'height-chart'])
const ADMISSION_JSON_MAX_BYTES = 16 * 1024
const PREVIEW_BODY_MAX_BYTES = 4096
const IMAGE_SOURCE_URL_MAX_LENGTH = 2048
const ADMISSION_AGGREGATE_RATE_LIMIT_KEY = 'image-processing-proxy'
const ADMISSION_CALLER_RATE_LIMIT_PREFIX = 'image-processing-proxy:caller'
const SUBJECT_ID_MAX_LENGTH = 200
const BACKEND_IMAGE_PROCESSING_START_INDEX = WEB_IMAGE_PROCESSING_CONTAINER_COUNT
const BACKEND_IMAGE_PROCESSING_CONTAINER_COUNT = MEDIA_PREVIEW_TOTAL_CONTAINER_COUNT - WEB_IMAGE_PROCESSING_CONTAINER_COUNT

type ImageProcessingSubjectRecord = {
    kind: 'user' | 'character' | 'folder' | 'media'
    id: string
    characterId?: string
}

type AdmissionRequest = {
    operation: string
    subject: string
    sourceUrl: string | null
}

type VerifiedAdmission = {
    subject: string
    sourceHash: string | null
}

type ProcessingRoute = {
    containerIndex: number
    operation: string
}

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

    const request = await readAdmissionRequest(c)
    if (request instanceof Response) {
        return request
    }

    const sourceContext = await resolveAdmissionSource(c, currentUser.id, request)
    if (sourceContext instanceof Response) {
        return sourceContext
    }

    const token = c.env.PREVIEW_PROCESSOR_TOKEN
    if (!token) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }

    const renewalToken = c.req.header('x-image-renewal')
    if (renewalToken) {
        return await renewAdmissionToken(c, renewalToken, token, request, currentUser.id, sourceContext.sourceHash)
    }

    return await issueAdmissionToken(c, token, request, currentUser.id, sourceContext.sourceHash)
})

imageProcessingRoutes.post('/:containerIndex/images/:operation', async (c) => {
    const route = parseProcessingRoute(c, 0, WEB_IMAGE_PROCESSING_CONTAINER_COUNT)
    if (route instanceof Response) {
        return route
    }

    const token = c.env.PREVIEW_PROCESSOR_TOKEN
    if (!token || !c.env.MYOC_DOCKER_SHARP_CONTAINER) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }

    const admissionToken = c.req.header('x-image-admission')
    if (!admissionToken) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing admission is required'}, 403)
    }

    const admission = await verifyImageAdmissionToken(token, admissionToken, route.operation)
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

    const previewBody = await resolvePreviewBody(c, route.operation, admission.sourceHash)
    if (previewBody instanceof Response) {
        return previewBody
    }

    const response = await forwardToContainer(c, route.containerIndex, token, previewBody)
    return await attachBusyOverflowAdmission(response, token, route.operation, admission)
})

imageProcessingRoutes.post('/overflow/:containerIndex/images/:operation', async (c) => {
    const route = parseProcessingRoute(
        c,
        BACKEND_IMAGE_PROCESSING_START_INDEX,
        BACKEND_IMAGE_PROCESSING_START_INDEX + BACKEND_IMAGE_PROCESSING_CONTAINER_COUNT,
    )
    if (route instanceof Response) {
        return route
    }

    const token = c.env.PREVIEW_PROCESSOR_TOKEN
    if (!token || !c.env.MYOC_DOCKER_SHARP_CONTAINER) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }

    const overflowToken = c.req.header('x-image-overflow')
    if (!overflowToken) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image overflow admission is required'}, 403)
    }

    const overflow = await verifyImageOverflowToken(token, overflowToken, route.operation)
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

    const previewBody = await resolvePreviewBody(c, route.operation, overflow.sourceHash)
    if (previewBody instanceof Response) {
        return previewBody
    }

    return await forwardToContainer(c, route.containerIndex, token, previewBody)
})

async function readAdmissionRequest(c: Context<{Bindings: Bindings}>): Promise<AdmissionRequest | Response> {
    const body = await readJsonUpTo<{operation?: unknown; subject?: unknown; sourceUrl?: unknown}>(
        c.req.raw,
        ADMISSION_JSON_MAX_BYTES,
    ).catch(() => null)
    const record = body && !body.tooLarge && typeof body.value === 'object' && body.value !== null ? body.value : null
    const operation = typeof record?.operation === 'string' ? record.operation : null
    const subject = typeof record?.subject === 'string' ? record.subject : null
    const sourceUrl = typeof record?.sourceUrl === 'string' ? record.sourceUrl : null

    if (!operation || !ALLOWED_IMAGE_OPERATIONS.has(operation) || !subject) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid image processing request'}, 400)
    }

    if (operation === 'preview') {
        if (!sourceUrl || !isValidPreviewSourceUrl(sourceUrl)) {
            return jsonResponse(c, ErrorResponseSchema, {error: 'Preview image source is required'}, 400)
        }
    } else if (sourceUrl !== null) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid image processing request'}, 400)
    }

    return {operation, subject, sourceUrl}
}

async function resolveAdmissionSource(
    c: Context<{Bindings: Bindings}>,
    userId: string,
    request: AdmissionRequest,
): Promise<{sourceHash?: string} | Response> {
    const subjectRecord = await resolveImageProcessingSubject(c.env.DB, userId, request.subject)
    if (!subjectRecord) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing subject is not authorized'}, 403)
    }

    if (request.operation !== 'preview') {
        return {}
    }

    if (!request.sourceUrl || !isAuthorizedPreviewSource(c.env.MEDIA_PUBLIC_BASE_URL, userId, subjectRecord, request.sourceUrl)) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing source is not authorized'}, 403)
    }

    return {sourceHash: await digestImageSourceUrl(request.sourceUrl)}
}

async function checkAdmissionBudget(c: Context<{Bindings: Bindings}>, userId: string): Promise<Response | null> {
    const callerRateLimit = await checkRateLimit(
        c.env.IMAGE_PROCESSING_ADMISSION_CALLER_RATE_LIMITER,
        `${ADMISSION_CALLER_RATE_LIMIT_PREFIX}:${userId}`,
    )
    if (callerRateLimit === 'unavailable') {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }
    if (callerRateLimit === 'limited') {
        c.header('Retry-After', '60')
        return jsonResponse(c, ErrorResponseSchema, {error: 'Too many image processing requests'}, 429)
    }

    const aggregateRateLimit = await checkRateLimit(c.env.IMAGE_PROCESSING_INTERNAL_RATE_LIMITER, ADMISSION_AGGREGATE_RATE_LIMIT_KEY)
    if (aggregateRateLimit === 'unavailable') {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }
    if (aggregateRateLimit === 'limited') {
        c.header('Retry-After', '60')
        return jsonResponse(c, ErrorResponseSchema, {error: 'Too many image processing requests'}, 429)
    }

    return null
}

async function issueAdmissionToken(
    c: Context<{Bindings: Bindings}>,
    token: string,
    request: AdmissionRequest,
    userId: string,
    sourceHash?: string,
): Promise<Response> {
    const budgetResponse = await checkAdmissionBudget(c, userId)
    if (budgetResponse) {
        return budgetResponse
    }

    try {
        const admissionToken = await createImageAdmissionToken(token, request.operation, request.subject, sourceHash)
        return jsonResponse(c, ImageAdmissionResponseSchema, {token: admissionToken})
    } catch {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }
}

async function renewAdmissionToken(
    c: Context<{Bindings: Bindings}>,
    renewalToken: string,
    token: string,
    request: AdmissionRequest,
    userId: string,
    sourceHash?: string,
): Promise<Response> {
    const renewal = await verifyImageRenewalToken(token, renewalToken, request.operation, request.subject, sourceHash ?? null)
    if (!renewal) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid image processing admission renewal'}, 403)
    }

    const renewalLimit = await checkRateLimit(c.env.IMAGE_PROCESSING_ADMISSION_RATE_LIMITER, `renewal:${renewal.nonce}`)
    if (renewalLimit === 'unavailable') {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }
    if (renewalLimit === 'limited') {
        c.header('Retry-After', '60')
        return jsonResponse(c, ErrorResponseSchema, {error: 'Too many image processing requests'}, 429)
    }

    const budgetResponse = await checkAdmissionBudget(c, userId)
    if (budgetResponse) {
        return budgetResponse
    }

    try {
        const renewedToken = await createImageAdmissionToken(token, request.operation, request.subject, sourceHash, renewal.renewableUntil)
        return jsonResponse(c, ImageAdmissionResponseSchema, {token: renewedToken})
    } catch {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Image processing service is unavailable'}, 503)
    }
}

function parseProcessingRoute(c: Context<{Bindings: Bindings}>, startIndex: number, endIndex: number): ProcessingRoute | Response {
    if (!isInternalServiceRequest(c.req.raw)) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Not found'}, 404)
    }

    const containerIndex = Number(c.req.param('containerIndex'))
    const operation = c.req.param('operation') ?? ''

    if (
        !Number.isInteger(containerIndex) ||
        containerIndex < startIndex ||
        containerIndex >= endIndex ||
        !ALLOWED_IMAGE_OPERATIONS.has(operation)
    ) {
        return jsonResponse(c, ErrorResponseSchema, {error: 'Invalid image processing request'}, 400)
    }

    return {containerIndex, operation}
}

async function resolvePreviewBody(
    c: Context<{Bindings: Bindings}>,
    operation: string,
    sourceHash: string | null,
): Promise<string | undefined | Response> {
    if (operation !== 'preview') {
        return undefined
    }

    const validated = await validatePreviewRequestBody(c, sourceHash)
    if (validated.response) {
        return validated.response
    }

    return validated.body
}

async function attachBusyOverflowAdmission(
    response: Response,
    token: string,
    operation: string,
    admission: VerifiedAdmission,
): Promise<Response> {
    if (response.status !== 429) {
        return response
    }

    let overflowToken: string | null = null
    try {
        overflowToken = await createImageOverflowToken(token, operation, admission.subject, admission.sourceHash ?? undefined)
    } catch {
        overflowToken = null
    }

    if (!overflowToken) {
        return response
    }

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

async function validatePreviewRequestBody(
    c: Context<{Bindings: Bindings}>,
    sourceHash: string | null,
): Promise<{response?: Response; body?: string}> {
    const parsed = await readJsonUpTo<unknown>(c.req.raw, PREVIEW_BODY_MAX_BYTES).catch(() => null)

    if (!parsed || parsed.tooLarge || typeof parsed.value !== 'object' || parsed.value === null) {
        return {response: jsonResponse(c, ErrorResponseSchema, {error: 'Invalid preview image request'}, 400)}
    }

    const imageUrl = (parsed.value as {imageUrl?: unknown}).imageUrl

    if (typeof imageUrl !== 'string' || !isValidPreviewSourceUrl(imageUrl)) {
        return {response: jsonResponse(c, ErrorResponseSchema, {error: 'Invalid preview image request'}, 400)}
    }

    if (!sourceHash || (await digestImageSourceUrl(imageUrl)) !== sourceHash) {
        return {response: jsonResponse(c, ErrorResponseSchema, {error: 'Image processing source is not authorized'}, 403)}
    }

    return {body: JSON.stringify({imageUrl})}
}

function isValidPreviewSourceUrl(sourceUrl: string): boolean {
    if (sourceUrl.length === 0 || sourceUrl.length > IMAGE_SOURCE_URL_MAX_LENGTH) {
        return false
    }

    return new TextEncoder().encode(JSON.stringify({imageUrl: sourceUrl})).byteLength <= PREVIEW_BODY_MAX_BYTES
}

async function forwardToContainer(
    c: Context<{Bindings: Bindings}>,
    containerIndex: number,
    token: string,
    previewBody?: string,
): Promise<Response> {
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

    if (previewBody !== undefined) {
        init.body = previewBody
    } else if (c.req.raw.body) {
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

function parseImageProcessingSubject(subject: string): {kind: string; id: string} | null {
    if (subject.length > SUBJECT_ID_MAX_LENGTH) {
        return null
    }

    const separator = subject.indexOf(':')
    if (separator <= 0 || separator !== subject.lastIndexOf(':')) {
        return null
    }

    const kind = subject.slice(0, separator)
    const id = subject.slice(separator + 1)

    if (!id || id.length > SUBJECT_ID_MAX_LENGTH) {
        return null
    }

    return {kind, id}
}

async function resolveImageProcessingSubject(
    db: D1Database,
    userId: string,
    subject: string,
): Promise<ImageProcessingSubjectRecord | null> {
    const parsed = parseImageProcessingSubject(subject)
    if (!parsed) {
        return null
    }

    const {kind, id} = parsed

    if (kind === 'user') {
        return id === userId ? {kind, id} : null
    }

    if (kind === 'character') {
        const exists = await db.prepare('SELECT 1 AS ok FROM characters WHERE id = ? AND user_id = ? LIMIT 1').bind(id, userId).first()
        return exists ? {kind, id} : null
    }

    if (kind === 'folder') {
        const exists = await db
            .prepare('SELECT 1 AS ok FROM character_folders WHERE id = ? AND user_id = ? LIMIT 1')
            .bind(id, userId)
            .first()
        return exists ? {kind, id} : null
    }

    if (kind === 'media') {
        const row = await db
            .prepare('SELECT character_id FROM character_media WHERE id = ? AND user_id = ? LIMIT 1')
            .bind(id, userId)
            .first<{character_id: string}>()
        return row ? {kind, id, characterId: row.character_id} : null
    }

    return null
}

function isAuthorizedPreviewSource(
    baseUrl: string | undefined,
    userId: string,
    subject: ImageProcessingSubjectRecord,
    sourceUrl: string,
): boolean {
    const segments = previewSourceSegments(baseUrl, sourceUrl)

    if (!segments || segments.length < 7) {
        return false
    }

    if (segments[0] !== 'characters' || segments[1] !== userId || segments[3] !== 'media') {
        return false
    }

    if (segments[5] !== 'sfw' && segments[5] !== 'nsfw') {
        return false
    }

    if (subject.kind === 'character') {
        return segments[2] === subject.id
    }

    if (subject.kind === 'media') {
        return segments[2] === subject.characterId && segments[4] === subject.id
    }

    return false
}

function previewSourceSegments(baseUrl: string | undefined, sourceUrl: string): string[] | null {
    if (!baseUrl) {
        return null
    }

    let base: URL
    let candidate: URL

    try {
        base = new URL(baseUrl)
        candidate = new URL(sourceUrl)
    } catch {
        return null
    }

    if (
        candidate.origin !== base.origin ||
        candidate.username ||
        candidate.password ||
        base.username ||
        base.password ||
        candidate.search ||
        candidate.hash
    ) {
        return null
    }

    const baseSegments = decodePathSegments(base.pathname)
    const sourceSegments = decodePathSegments(candidate.pathname)

    if (!baseSegments || !sourceSegments || sourceSegments.length <= baseSegments.length) {
        return null
    }

    for (let index = 0; index < baseSegments.length; index += 1) {
        if (sourceSegments[index] !== baseSegments[index]) {
            return null
        }
    }

    return sourceSegments.slice(baseSegments.length)
}

function decodePathSegments(pathname: string): string[] | null {
    const segments: string[] = []

    for (const segment of pathname.split('/')) {
        if (!segment) continue

        try {
            segments.push(decodeURIComponent(segment))
        } catch {
            return null
        }
    }

    return segments
}
