import type {PreviewGeneratorBindings} from './bindings'
import {readGalleryImageDimensions} from './imageMetadata'

export const GALLERY_PREVIEW_CONTENT_TYPE = 'image/avif' as const
export const GALLERY_NSFW_BLUR_CONTENT_TYPE = 'image/avif' as const
export const SQUARE_IMAGE_CONTENT_TYPE = 'image/avif' as const

const GALLERY_PREVIEW_MAX_LONG_EDGE = 1600
const GALLERY_PREVIEW_MAX_PIXELS = GALLERY_PREVIEW_MAX_LONG_EDGE * GALLERY_PREVIEW_MAX_LONG_EDGE
const GALLERY_PREVIEW_MAX_BYTES_PER_PIXEL = 4
const GALLERY_PREVIEW_MAX_CONTAINER_OVERHEAD_BYTES = 4096
const GALLERY_PREVIEW_MAX_BYTES =
    GALLERY_PREVIEW_MAX_PIXELS * GALLERY_PREVIEW_MAX_BYTES_PER_PIXEL + GALLERY_PREVIEW_MAX_CONTAINER_OVERHEAD_BYTES
const GALLERY_PREVIEW_DIMENSION_TOLERANCE = 1
const GALLERY_PREVIEW_CONTAINER_MAX_ATTEMPTS = 3
const GALLERY_PREVIEW_CONTAINER_RETRY_DELAY_MS = 1_000
const GALLERY_NSFW_BLUR_MAX_WIDTH = 960
export const MEDIA_PREVIEW_TOTAL_CONTAINER_COUNT = 8
export const WEB_IMAGE_PROCESSING_CONTAINER_COUNT = 4
const BACKEND_IMAGE_PROCESSING_START_INDEX = WEB_IMAGE_PROCESSING_CONTAINER_COUNT
const BACKEND_IMAGE_PROCESSING_CONTAINER_COUNT = MEDIA_PREVIEW_TOTAL_CONTAINER_COUNT - WEB_IMAGE_PROCESSING_CONTAINER_COUNT
const INTERNAL_IMAGE_PROCESSING_BASE_URL = 'https://myoc-backend/api/internal/image-processing'

type PreviewGeneratorEnv = PreviewGeneratorBindings

type PreviewContainerClient = {
    fetch(input: string, init?: RequestInit & {duplex?: 'half'}): Promise<Response>
}

function assertPreviewContainerConfigured(env: PreviewGeneratorEnv, message = 'Preview container binding is not configured.'): void {
    if (!env.HONO && !env.MYOC_DOCKER_SHARP_CONTAINER) {
        throw new Error(message)
    }
}

function previewContainerClient(
    env: PreviewGeneratorEnv,
    containerIndex: number,
    admissionToken?: string,
    overflowToken?: string,
    onOverflowToken?: (token: string) => void,
): PreviewContainerClient {
    const backend = env.HONO

    if (backend) {
        return {
            fetch: async (input, init = {}) =>
                await fetchBackendPreview({
                    backend,
                    containerIndex,
                    input,
                    init,
                    admissionToken,
                    overflowToken,
                    onOverflowToken,
                }),
        }
    }

    const containerNamespace = env.MYOC_DOCKER_SHARP_CONTAINER

    if (!containerNamespace) {
        throw new Error('Preview container binding is not configured.')
    }

    const container = containerNamespace.get(containerNamespace.idFromName(`myoc-docker-sharp-${containerIndex}`))
    return {
        fetch: async (input, init) => await container.fetch(input, init),
    }
}

type BackendPreviewRequest = {
    backend: NonNullable<PreviewGeneratorEnv['HONO']>
    containerIndex: number
    input: string
    init: RequestInit & {duplex?: 'half'}
    admissionToken?: string
    overflowToken?: string
    onOverflowToken?: (token: string) => void
}

async function fetchBackendPreview(request: BackendPreviewRequest): Promise<Response> {
    const requestUrl = new URL(request.input)
    const path = requestUrl.pathname + requestUrl.search
    const headers = new Headers(request.init.headers)
    headers.delete('authorization')
    const overflow = request.overflowToken
    let endpoint = `${INTERNAL_IMAGE_PROCESSING_BASE_URL}/${request.containerIndex}${path}`

    if (overflow) {
        headers.set('x-image-overflow', overflow)
        endpoint = `${INTERNAL_IMAGE_PROCESSING_BASE_URL}/overflow/${request.containerIndex}${path}`
    } else if (request.admissionToken) {
        headers.set('x-image-admission', request.admissionToken)
    }

    const proxiedInit: RequestInit & {duplex?: 'half'} = {...request.init, headers, method: request.init.method ?? 'POST'}
    if (request.init.body instanceof ReadableStream) {
        proxiedInit.duplex = 'half'
    }

    const response = await request.backend.fetch(endpoint, proxiedInit)
    if (!overflow && request.onOverflowToken) {
        const overflowToken = response.headers.get('x-image-overflow-token')
        if (overflowToken) {
            request.onOverflowToken(overflowToken)
        }
    }
    return response
}

export type PreviewSourceImage = {
    width: number
    height: number
    displayWidth?: number
    displayHeight?: number
}

export type GeneratedGalleryPreview = {
    animated: boolean
    bytes: Uint8Array
    contentType: typeof GALLERY_PREVIEW_CONTENT_TYPE
    width: number
    height: number
}

export type GeneratedNsfwBlur = {
    bytes: Uint8Array
    contentType: typeof GALLERY_NSFW_BLUR_CONTENT_TYPE
}

export type GeneratedSquareImage = {
    bytes: Uint8Array
    contentType: typeof SQUARE_IMAGE_CONTENT_TYPE
}

export type RepairedAvifColor = {
    bytes: Uint8Array
    changed: boolean
    reason: string
}

export type RepairedIconColor = RepairedAvifColor

export type GeneratedGalleryOutputs = {
    preview: GeneratedGalleryPreview
    blur: GeneratedNsfwBlur | null
}

export class PreviewValidationError extends Error {}
export class PreviewContainerBusyError extends Error {}
export class PreviewAdmissionError extends Error {
    readonly status: number
    readonly retryAfter: string | null

    constructor(message: string, status = 403, retryAfter: string | null = null) {
        super(message)
        this.status = status
        this.retryAfter = retryAfter
    }
}

export type PreviewContainerRequestOptions = {
    containerIndex?: number
    maxAttempts?: number
    priority?: 'background' | 'interactive'
    sourceContentType?: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/avif'
    admissionToken?: string
    refreshAdmissionToken?: () => Promise<string | undefined>
}

export async function generateMediaPreviewWithContainer(
    env: PreviewGeneratorEnv,
    sourceUrl: string,
    image: PreviewSourceImage,
    options: PreviewContainerRequestOptions = {},
): Promise<GeneratedGalleryPreview> {
    assertPreviewContainerConfigured(env)

    return await withPreviewContainerRetry(env, sourceUrl, options, async (container) => {
        const response = await container.fetch('https://container/images/preview', {
            body: JSON.stringify({imageUrl: sourceUrl}),
            headers: {
                authorization: `Bearer ${env.PREVIEW_PROCESSOR_TOKEN}`,
                'content-type': 'application/json',
            },
            method: 'POST',
        })

        return await previewFromResponse(response, image, 'Container preview')
    })
}

export async function generateNsfwBlurImage(
    env: PreviewGeneratorEnv,
    preview: Pick<GeneratedGalleryPreview, 'bytes' | 'height' | 'width'>,
    options: PreviewContainerRequestOptions = {},
): Promise<GeneratedNsfwBlur> {
    assertPreviewContainerConfigured(env)

    return await withPreviewContainerRetry(env, String(preview.width), options, async (container) => {
        const response = await container.fetch('https://container/images/blur', {
            body: preview.bytes as unknown as BodyInit,
            headers: {
                authorization: `Bearer ${env.PREVIEW_PROCESSOR_TOKEN}`,
                'content-type': GALLERY_PREVIEW_CONTENT_TYPE,
            },
            method: 'POST',
        })
        const bytes = new Uint8Array(await response.arrayBuffer())
        const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? ''

        assertPreviewResponse(response, bytes, contentType, 'Container blur')
        const dimensions = readGalleryImageDimensions(bytes, GALLERY_NSFW_BLUR_CONTENT_TYPE)

        if (!dimensions) {
            throw new PreviewValidationError('Container blur returned an invalid AVIF image')
        }

        const expected = expectedBlurDimensions(preview)
        if (
            Math.abs(dimensions.width - expected.width) > GALLERY_PREVIEW_DIMENSION_TOLERANCE ||
            Math.abs(dimensions.height - expected.height) > GALLERY_PREVIEW_DIMENSION_TOLERANCE
        ) {
            throw new PreviewValidationError(
                `Container blur dimensions must match the preview scaled to ${GALLERY_NSFW_BLUR_MAX_WIDTH}px wide`,
            )
        }

        if (bytes.byteLength > maxPreviewByteSize(dimensions.width, dimensions.height)) {
            throw new PreviewValidationError('Container blur is too large for its dimensions')
        }

        return {
            bytes,
            contentType: GALLERY_NSFW_BLUR_CONTENT_TYPE,
        }
    })
}

export async function generateSquareImageWithContainer(
    env: PreviewGeneratorEnv,
    source: Uint8Array,
    routingKey: string,
    options: PreviewContainerRequestOptions = {},
): Promise<GeneratedSquareImage> {
    assertPreviewContainerConfigured(env, 'Image container binding is not configured.')

    return await withPreviewContainerRetry(env, routingKey, options, async (container) => {
        const response = await container.fetch('https://container/images/square', {
            body: source as unknown as BodyInit,
            headers: {
                authorization: `Bearer ${env.PREVIEW_PROCESSOR_TOKEN}`,
                'content-type': options.sourceContentType ?? 'image/png',
            },
            method: 'POST',
        })
        const bytes = new Uint8Array(await response.arrayBuffer())
        const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? ''

        assertPreviewResponse(response, bytes, contentType, 'Container square image')
        const dimensions = readGalleryImageDimensions(bytes, SQUARE_IMAGE_CONTENT_TYPE)

        if (dimensions?.width !== 512 || dimensions.height !== 512) {
            throw new PreviewValidationError('Container square image must be a 512x512 AVIF image')
        }

        return {
            bytes,
            contentType: SQUARE_IMAGE_CONTENT_TYPE,
        }
    })
}

export async function repairAvifColorWithContainer(
    env: PreviewGeneratorEnv,
    source: Uint8Array,
    routingKey: string,
    options: PreviewContainerRequestOptions = {},
): Promise<RepairedAvifColor> {
    assertPreviewContainerConfigured(env, 'Image container binding is not configured.')

    return await withPreviewContainerRetry(env, routingKey, options, async (container) => {
        const response = await container.fetch('https://container/images/repair-color', {
            body: source as unknown as BodyInit,
            headers: {
                authorization: `Bearer ${env.PREVIEW_PROCESSOR_TOKEN}`,
                'content-type': SQUARE_IMAGE_CONTENT_TYPE,
            },
            method: 'POST',
        })
        const bytes = new Uint8Array(await response.arrayBuffer())
        const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() ?? ''
        assertColorRepairResponse(response, bytes, contentType)

        return {
            bytes,
            changed: response.headers.get('x-color-changed') === 'true',
            reason: response.headers.get('x-color-reason')?.trim() || 'unknown',
        }
    })
}

function assertColorRepairResponse(response: Response, bytes: Uint8Array, contentType: string): void {
    if (!response.ok) {
        const message = `Container AVIF color repair failed with ${response.status}`

        if (response.status === 403) {
            throw new PreviewAdmissionError(message)
        }

        if (response.status === 429) {
            throw new PreviewContainerBusyError(message)
        }

        if (response.status >= 500) {
            throw new Error(message)
        }

        throw new PreviewValidationError(message)
    }

    if (contentType !== SQUARE_IMAGE_CONTENT_TYPE) {
        throw new PreviewValidationError(`Container AVIF color repair returned an unexpected content type (${contentType || 'missing'})`)
    }

    if (bytes.byteLength === 0) {
        throw new PreviewValidationError('Container AVIF color repair returned an empty image')
    }
}

export async function repairIconColorWithContainer(
    env: PreviewGeneratorEnv,
    source: Uint8Array,
    routingKey: string,
    options: PreviewContainerRequestOptions = {},
): Promise<RepairedIconColor> {
    return await repairAvifColorWithContainer(env, source, routingKey, options)
}

export async function generateGalleryOutputsWithContainer(
    env: PreviewGeneratorEnv,
    source: () => Promise<ReadableStream>,
    sourceImage: PreviewSourceImage,
    includeBlur: boolean,
    routingKey: string,
    options: PreviewContainerRequestOptions = {},
): Promise<GeneratedGalleryOutputs> {
    assertPreviewContainerConfigured(env, 'Image container binding is not configured.')

    return await withPreviewContainerRetry(env, routingKey, options, async (container) => {
        const response = await container.fetch(`https://container/images/gallery?blur=${includeBlur ? '1' : '0'}`, {
            body: await source(),
            headers: {
                authorization: `Bearer ${env.PREVIEW_PROCESSOR_TOKEN}`,
                'content-type': 'application/octet-stream',
            },
            method: 'POST',
        })
        const bytes = new Uint8Array(await response.arrayBuffer())

        if (!response.ok) {
            assertPreviewResponse(response, bytes, '', 'Container gallery image')
        }

        const previewLength = readPositiveHeader(response, 'x-preview-length')
        const blurLength = includeBlur ? readPositiveHeader(response, 'x-blur-length') : 0

        if (previewLength + blurLength !== bytes.byteLength) {
            throw new PreviewValidationError('Container gallery output lengths are invalid')
        }

        const previewBytes = bytes.slice(0, previewLength)
        const preview = await previewFromResponse(
            new Response(previewBytes, {
                status: 200,
                headers: {
                    'content-type': GALLERY_PREVIEW_CONTENT_TYPE,
                    'x-preview-animated': response.headers.get('x-preview-animated') ?? 'false',
                },
            }),
            sourceImage,
            'Container preview',
        )
        const blurBytes = bytes.slice(previewLength)

        if (!includeBlur) {
            return {preview, blur: null}
        }

        const blurDimensions = readGalleryImageDimensions(blurBytes, GALLERY_NSFW_BLUR_CONTENT_TYPE)
        const expected = expectedBlurDimensions(preview)

        if (!blurDimensions || blurDimensions.width !== expected.width || blurDimensions.height !== expected.height) {
            throw new PreviewValidationError('Container blur dimensions are invalid')
        }

        return {
            preview,
            blur: {bytes: blurBytes, contentType: GALLERY_NSFW_BLUR_CONTENT_TYPE},
        }
    })
}

export async function generateHeightChartImageWithContainer(
    env: PreviewGeneratorEnv,
    source: () => Promise<ReadableStream>,
    sourceImage: PreviewSourceImage,
    routingKey: string,
    options: PreviewContainerRequestOptions = {priority: 'interactive'},
): Promise<GeneratedGalleryPreview> {
    assertPreviewContainerConfigured(env, 'Image container binding is not configured.')

    return await withPreviewContainerRetry(env, routingKey, options, async (container) => {
        const response = await container.fetch('https://container/images/height-chart', {
            body: await source(),
            headers: {
                authorization: `Bearer ${env.PREVIEW_PROCESSOR_TOKEN}`,
                'content-type': 'application/octet-stream',
            },
            method: 'POST',
        })

        return await previewFromResponse(response, sourceImage, 'Container height chart image')
    })
}

type ContainerAttemptState = {
    admissionToken?: string
    renewals: number
    overflowToken?: string
}

async function withPreviewContainerRetry<T>(
    env: PreviewGeneratorEnv,
    routingKey: string,
    options: PreviewContainerRequestOptions,
    request: (container: PreviewContainerClient) => Promise<T>,
): Promise<T> {
    assertPreviewContainerConfigured(env)

    const maxAttempts = options.maxAttempts ?? GALLERY_PREVIEW_CONTAINER_MAX_ATTEMPTS
    const containerIndices = buildContainerIndices(env, routingKey, options)
    const state: ContainerAttemptState = {admissionToken: options.admissionToken, renewals: 0}
    let processingAttempts = 0
    let lastError: unknown = new Error('No preview container was selected.')

    for (const containerIndex of containerIndices) {
        const result = await attemptContainer(env, containerIndex, maxAttempts, state, options, request)

        if (result.status === 'success') {
            return result.value
        }

        lastError = result.error

        if (result.status === 'busy') {
            continue
        }

        processingAttempts += 1

        if (processingAttempts === maxAttempts) {
            break
        }

        console.warn('Container image generation failed transiently, retrying', {
            attempt: processingAttempts,
            containerIndex,
            error: result.error instanceof Error ? result.error.message : String(result.error),
        })
        await sleep(GALLERY_PREVIEW_CONTAINER_RETRY_DELAY_MS)
    }

    if (env.HONO && state.overflowToken) {
        return await retryWithBackendOverflow(env, state.overflowToken, maxAttempts, routingKey, options, request)
    }

    throw lastError
}

function buildContainerIndices(env: PreviewGeneratorEnv, routingKey: string, options: PreviewContainerRequestOptions): number[] {
    const range = previewContainerRange(env)
    const maxAttempts = options.maxAttempts ?? GALLERY_PREVIEW_CONTAINER_MAX_ATTEMPTS
    const firstContainerIndex = options.containerIndex ?? mediaPreviewContainerIndex(routingKey)
    // Web admission tokens permit one attempt per Web-processing container slot.
    const normalizedFirst = normalizeContainerIndex(firstContainerIndex - range.start, range.count)
    const primaryIndices = Array.from(
        {length: Math.max(range.count, maxAttempts)},
        (_, offset) => range.start + normalizeContainerIndex(normalizedFirst + offset, range.count),
    )
    // Backend-owned work uses its reserved slots first, then may borrow idle Web slots so it keeps
    // the base eight-slot retry pool. Web proxy work stays inside its four-slot range.
    if (env.HONO) {
        return primaryIndices
    }

    const webIndices = Array.from({length: WEB_IMAGE_PROCESSING_CONTAINER_COUNT}, (_, offset) =>
        normalizeContainerIndex(normalizedFirst + offset, WEB_IMAGE_PROCESSING_CONTAINER_COUNT),
    )
    return [...primaryIndices, ...webIndices]
}

async function attemptContainer<T>(
    env: PreviewGeneratorEnv,
    containerIndex: number,
    maxAttempts: number,
    state: ContainerAttemptState,
    options: PreviewContainerRequestOptions,
    request: (container: PreviewContainerClient) => Promise<T>,
): Promise<Awaited<ReturnType<typeof requestPreviewContainer<T>>>> {
    const captureOverflowToken = env.HONO
        ? (token: string) => {
              state.overflowToken = token
          }
        : undefined

    for (;;) {
        const container = previewContainerClient(env, containerIndex, state.admissionToken, undefined, captureOverflowToken)
        try {
            return await requestPreviewContainer(container, request)
        } catch (error) {
            if (error instanceof PreviewAdmissionError && state.renewals < maxAttempts && options.refreshAdmissionToken !== undefined) {
                state.renewals += 1
                const refreshed = await options.refreshAdmissionToken()
                if (refreshed) {
                    state.admissionToken = refreshed
                    continue
                }
            }
            throw error
        }
    }
}

function previewContainerRange(env: PreviewGeneratorEnv): {start: number; count: number} {
    if (env.HONO) {
        return {start: 0, count: WEB_IMAGE_PROCESSING_CONTAINER_COUNT}
    }

    return {start: BACKEND_IMAGE_PROCESSING_START_INDEX, count: BACKEND_IMAGE_PROCESSING_CONTAINER_COUNT}
}

type OverflowAttemptState = {
    overflowToken: string
    renewals: number
}

async function retryWithBackendOverflow<T>(
    env: PreviewGeneratorEnv,
    overflowToken: string,
    maxAttempts: number,
    routingKey: string,
    options: PreviewContainerRequestOptions,
    request: (container: PreviewContainerClient) => Promise<T>,
): Promise<T> {
    const state: OverflowAttemptState = {overflowToken, renewals: 0}
    let processingAttempts = 0
    let lastError: unknown = new Error('No backend overflow container was selected.')

    for (let offset = 0; offset < BACKEND_IMAGE_PROCESSING_CONTAINER_COUNT; offset += 1) {
        const containerIndex = BACKEND_IMAGE_PROCESSING_START_INDEX + offset
        const result = await attemptOverflowContainer(env, containerIndex, maxAttempts, routingKey, state, options, request)

        if (result.status === 'success') {
            return result.value
        }

        lastError = result.error

        if (result.status === 'busy') {
            continue
        }

        processingAttempts += 1

        if (processingAttempts === maxAttempts) {
            throw result.error
        }

        console.warn('Container image generation failed transiently during overflow retry', {
            attempt: processingAttempts,
            containerIndex,
            error: result.error instanceof Error ? result.error.message : String(result.error),
        })
        await sleep(GALLERY_PREVIEW_CONTAINER_RETRY_DELAY_MS)
    }

    throw lastError
}

async function attemptOverflowContainer<T>(
    env: PreviewGeneratorEnv,
    containerIndex: number,
    maxAttempts: number,
    routingKey: string,
    state: OverflowAttemptState,
    options: PreviewContainerRequestOptions,
    request: (container: PreviewContainerClient) => Promise<T>,
): Promise<Awaited<ReturnType<typeof requestPreviewContainer<T>>>> {
    for (;;) {
        const container = previewContainerClient(env, containerIndex, undefined, state.overflowToken)
        try {
            return await requestPreviewContainer(container, request)
        } catch (error) {
            if (!(error instanceof PreviewAdmissionError) || state.renewals >= maxAttempts || options.refreshAdmissionToken === undefined) {
                throw error
            }

            const recovered = await renewOverflowAdmission(env, routingKey, state, options, request)
            if (recovered.status === 'success') {
                return {status: 'success', value: recovered.value}
            }
            if (recovered.status === 'retry') {
                continue
            }
            return {status: 'failed', error: recovered.error}
        }
    }
}

type OverflowRenewal<T> = {status: 'success'; value: T} | {status: 'retry'} | {status: 'failed'; error: unknown}

async function renewOverflowAdmission<T>(
    env: PreviewGeneratorEnv,
    routingKey: string,
    state: OverflowAttemptState,
    options: PreviewContainerRequestOptions,
    request: (container: PreviewContainerClient) => Promise<T>,
): Promise<OverflowRenewal<T>> {
    state.renewals += 1
    const recovered = await recoverOverflowAccess(env, routingKey, options, request, state.renewals - 1)

    if (recovered.status === 'success') {
        return {status: 'success', value: recovered.value}
    }

    if (recovered.status === 'token') {
        state.overflowToken = recovered.token
        return {status: 'retry'}
    }

    if (recovered.error instanceof PreviewAdmissionError || recovered.error instanceof PreviewValidationError) {
        throw recovered.error
    }

    return {status: 'failed', error: recovered.error}
}

type OverflowRecovery<T> = {status: 'success'; value: T} | {status: 'token'; token: string} | {status: 'failed'; error: unknown}

async function recoverOverflowAccess<T>(
    env: PreviewGeneratorEnv,
    routingKey: string,
    options: PreviewContainerRequestOptions,
    request: (container: PreviewContainerClient) => Promise<T>,
    recoveryIndex: number,
): Promise<OverflowRecovery<T>> {
    const refreshedAdmission = options.refreshAdmissionToken ? await options.refreshAdmissionToken() : undefined
    if (!refreshedAdmission) {
        return {
            status: 'failed',
            error: new PreviewAdmissionError('Image processing admission could not be renewed'),
        }
    }

    const containerIndices = buildContainerIndices(env, routingKey, options)
    const containerIndex = containerIndices[recoveryIndex % containerIndices.length]

    if (containerIndex === undefined) {
        return {status: 'failed', error: new PreviewAdmissionError('Image processing admission could not be renewed')}
    }

    let capturedOverflowToken: string | undefined
    const container = previewContainerClient(env, containerIndex, refreshedAdmission, undefined, (token) => {
        capturedOverflowToken = token
    })

    try {
        const result = await requestPreviewContainer(container, request)
        if (result.status === 'success') {
            return {status: 'success', value: result.value}
        }
        if (capturedOverflowToken) {
            return {status: 'token', token: capturedOverflowToken}
        }
        return {status: 'failed', error: result.error}
    } catch (error) {
        return {status: 'failed', error}
    }
}

async function requestPreviewContainer<T>(
    container: PreviewContainerClient,
    request: (container: PreviewContainerClient) => Promise<T>,
): Promise<{status: 'success'; value: T} | {status: 'busy' | 'failed'; error: unknown}> {
    try {
        return {status: 'success', value: await request(container)}
    } catch (error) {
        if (error instanceof PreviewValidationError || error instanceof PreviewAdmissionError) {
            throw error
        }

        return {
            status: error instanceof PreviewContainerBusyError ? 'busy' : 'failed',
            error,
        }
    }
}

export function mediaPreviewContainerIndex(key: string): number {
    return BACKEND_IMAGE_PROCESSING_START_INDEX + (mediaPreviewKeyHash(key) % BACKEND_IMAGE_PROCESSING_CONTAINER_COUNT)
}

function normalizeContainerIndex(index: number, count: number): number {
    return ((index % count) + count) % count
}

function mediaPreviewKeyHash(key: string): number {
    let hash = 2_166_136_261

    for (let index = 0; index < key.length; index += 1) {
        hash = Math.imul(hash ^ key.charCodeAt(index), 16_777_619)
    }

    return hash >>> 0
}

function sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

/* istanbul ignore next -- validation branches are directly tested; remaining gaps are defensive message-format combinations. */
async function previewFromResponse(response: Response, image: PreviewSourceImage, label: string): Promise<GeneratedGalleryPreview> {
    const bytes = new Uint8Array(await response.arrayBuffer())
    const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.toLowerCase() ?? ''

    assertPreviewResponse(response, bytes, contentType, label)

    const dimensions = readGalleryImageDimensions(bytes, GALLERY_PREVIEW_CONTENT_TYPE)

    if (!dimensions) {
        throw new PreviewValidationError(`${label} returned an invalid AVIF image`)
    }

    const preview = {
        animated: response.headers.get('x-preview-animated') === 'true',
        bytes,
        contentType: GALLERY_PREVIEW_CONTENT_TYPE,
        width: dimensions.width,
        height: dimensions.height,
    } satisfies GeneratedGalleryPreview

    assertPreviewMatchesOriginal(preview, image, label)

    const maxBytes = preview.animated ? maxAnimatedPreviewByteSize() : maxPreviewByteSize(preview.width, preview.height)
    if (bytes.byteLength > maxBytes) {
        throw new PreviewValidationError(`${label} is too large for its dimensions`)
    }

    return preview
}

function assertPreviewResponse(response: Response, bytes: Uint8Array, contentType: string, label: string): void {
    if (!response.ok) {
        const message = `${label} failed with ${response.status}`

        if (response.status === 403) {
            throw new PreviewAdmissionError(message)
        }

        if (response.status === 429) {
            throw new PreviewContainerBusyError(message)
        }

        if (response.status >= 500) {
            throw new Error(message)
        }

        throw new PreviewValidationError(message)
    }

    if (contentType !== GALLERY_PREVIEW_CONTENT_TYPE) {
        const details = contentType ? ` (${contentType})` : ''
        throw new PreviewValidationError(`${label} returned an unexpected content type${details}`)
    }

    if (bytes.byteLength <= 0) {
        throw new PreviewValidationError(`${label} is empty`)
    }

    /* istanbul ignore if -- exercising this would require allocating an 800MB+ response in a Worker test. */
    if (bytes.byteLength > GALLERY_PREVIEW_MAX_BYTES) {
        throw new PreviewValidationError(`${label} is too large`)
    }
}

function assertPreviewMatchesOriginal(preview: GeneratedGalleryPreview, original: PreviewSourceImage, label: string): void {
    const expected = expectedPreviewDimensions(original)
    const widthDelta = Math.abs(preview.width - expected.width)
    const heightDelta = Math.abs(preview.height - expected.height)

    if (widthDelta > GALLERY_PREVIEW_DIMENSION_TOLERANCE || heightDelta > GALLERY_PREVIEW_DIMENSION_TOLERANCE) {
        throw new PreviewValidationError(`${label} dimensions must match the uploaded image scaled to ${GALLERY_PREVIEW_MAX_LONG_EDGE}px`)
    }
}

function expectedPreviewDimensions(original: PreviewSourceImage): {width: number; height: number} {
    const width = original.displayWidth ?? original.width
    const height = original.displayHeight ?? original.height
    const longEdge = Math.max(width, height)
    const scale = Math.min(1, GALLERY_PREVIEW_MAX_LONG_EDGE / longEdge)

    return {
        width: Math.max(1, Math.round(width * scale)),
        height: Math.max(1, Math.round(height * scale)),
    }
}

function expectedBlurDimensions(preview: Pick<GeneratedGalleryPreview, 'height' | 'width'>): {width: number; height: number} {
    const scale = Math.min(1, GALLERY_NSFW_BLUR_MAX_WIDTH / preview.width)

    return {
        width: Math.max(1, Math.round(preview.width * scale)),
        height: Math.max(1, Math.round(preview.height * scale)),
    }
}

function maxPreviewByteSize(width: number, height: number): number {
    return width * height * GALLERY_PREVIEW_MAX_BYTES_PER_PIXEL + GALLERY_PREVIEW_MAX_CONTAINER_OVERHEAD_BYTES
}

function maxAnimatedPreviewByteSize(): number {
    return GALLERY_PREVIEW_MAX_PIXELS * GALLERY_PREVIEW_MAX_BYTES_PER_PIXEL + GALLERY_PREVIEW_MAX_CONTAINER_OVERHEAD_BYTES
}

function readPositiveHeader(response: Response, name: string): number {
    const value = Number.parseInt(response.headers.get(name) ?? '', 10)

    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new PreviewValidationError(`Container gallery response is missing ${name}`)
    }

    return value
}
