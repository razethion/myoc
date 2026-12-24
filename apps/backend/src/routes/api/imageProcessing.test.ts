import {describe, expect, it, vi} from 'vitest'
import {createCsrfToken} from '../../lib/auth/session'
import {seedAuthenticatedUser, seedCharacter, seedFolder, seedMedia, useTestDatabase} from '../../test/d1'
import {createMockRateLimit} from '../../test/mockRateLimit'
import type {Bindings} from '../../types/bindings'
import {apiRoutes} from '../api'

const db = useTestDatabase()
const sessionToken = 'image-processing-session'
const mediaBaseUrl = 'https://media.example.test'
const previewSourceUrl = 'https://media.example.test/characters/owner/char-1/media/media-1/sfw/media-1-sfw.png'
let csrfToken = ''

function createContainer(response: () => Response = () => new Response('processed', {status: 200})) {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response())
    const idFromName = vi.fn((name: string) => name)
    const get = vi.fn(() => ({fetch}))
    const namespace = {idFromName, get} as unknown as Bindings['MYOC_DOCKER_SHARP_CONTAINER']
    return {fetch, get, idFromName, namespace}
}

function createEnv(overrides: Partial<Bindings> = {}): Bindings {
    return {
        DB: db,
        MEDIA_PUBLIC_BASE_URL: mediaBaseUrl,
        IMAGE_PROCESSING_INTERNAL_RATE_LIMITER: createMockRateLimit(),
        IMAGE_PROCESSING_ADMISSION_RATE_LIMITER: createMockRateLimit(),
        IMAGE_PROCESSING_ADMISSION_CALLER_RATE_LIMITER: createMockRateLimit(),
        MYOC_DOCKER_SHARP_CONTAINER: createContainer().namespace,
        PREVIEW_PROCESSOR_TOKEN: 'internal-token',
        ...overrides,
    } as unknown as Bindings
}

function admissionHeaders(): Record<string, string> {
    return {
        'content-type': 'application/json',
        cookie: `myoc_session=${sessionToken}`,
        'x-csrf-token': csrfToken,
    }
}

async function requestAdmission(
    env: Bindings,
    body: Record<string, unknown>,
    headers: Record<string, string> = admissionHeaders(),
): Promise<Response> {
    return await apiRoutes.request(
        'https://myoc-backend/internal/image-processing/admit',
        {method: 'POST', headers, body: JSON.stringify(body)},
        env,
    )
}

async function seedProcessingFixture(): Promise<void> {
    await seedAuthenticatedUser({id: 'owner', username: 'owner'}, sessionToken, db)
    await seedCharacter({id: 'char-1', name: 'Aster', userId: 'owner'}, db)
    await seedFolder({id: 'folder-1', userId: 'owner'}, db)
    await seedMedia({id: 'media-1', userId: 'owner', characterId: 'char-1'}, db)
    csrfToken = await createCsrfToken(sessionToken)
}

async function admissionToken(env: Bindings, operation: string, subject = 'character:char-1', sourceUrl?: string): Promise<string> {
    const requestBody: Record<string, unknown> = {operation, subject}
    if (sourceUrl) requestBody.sourceUrl = sourceUrl
    const response = await requestAdmission(env, requestBody)
    expect(response.status).toBe(200)
    return ((await response.json()) as {token: string}).token
}

function previewBody(imageUrl = previewSourceUrl): string {
    return JSON.stringify({imageUrl})
}

describe('internal image processing API', () => {
    it('advertises internal image processing availability only to the service binding', async () => {
        const env = createEnv()
        const external = await apiRoutes.request('https://example.com/internal/image-processing', {method: 'GET'}, env)
        expect(external.status).toBe(404)

        const internal = await apiRoutes.request('https://myoc-backend/internal/image-processing', {method: 'GET'}, env)
        expect(internal.status).toBe(200)
        await expect(internal.json()).resolves.toEqual({ok: true})
    })

    it('issues signed admission tokens only for authenticated owners of the subject', async () => {
        await seedProcessingFixture()
        const env = createEnv()

        const external = await apiRoutes.request(
            'https://example.com/internal/image-processing/admit',
            {method: 'POST', headers: admissionHeaders(), body: JSON.stringify({operation: 'height-chart', subject: 'character:char-1'})},
            env,
        )
        expect(external.status).toBe(404)

        const unauthenticated = await requestAdmission(
            env,
            {operation: 'height-chart', subject: 'character:char-1'},
            {'content-type': 'application/json'},
        )
        expect(unauthenticated.status).toBe(401)

        const invalidOperation = await requestAdmission(env, {operation: 'gallery', subject: 'character:char-1'})
        expect(invalidOperation.status).toBe(400)

        const invalidSubject = await requestAdmission(env, {operation: 'height-chart', subject: 'character:missing'})
        expect(invalidSubject.status).toBe(403)

        const issued = await requestAdmission(env, {operation: 'height-chart', subject: 'character:char-1'})
        expect(issued.status).toBe(200)
        const body = (await issued.json()) as {token: string}
        expect(body.token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)

        for (const subject of ['user:owner', 'folder:folder-1', 'media:media-1']) {
            const subjectIssued = await requestAdmission(env, {operation: 'square', subject})
            expect(subjectIssued.status).toBe(200)
        }

        const limited = await requestAdmission(createEnv({IMAGE_PROCESSING_INTERNAL_RATE_LIMITER: createMockRateLimit(false)}), {
            operation: 'height-chart',
            subject: 'character:char-1',
        })
        expect(limited.status).toBe(429)
        expect(limited.headers.get('retry-after')).toBe('60')
    })

    it('keeps the aggregate admission limit and isolates the caller budget', async () => {
        await seedProcessingFixture()
        const aggregateLimiter = createMockRateLimit()
        const callerLimiter = createMockRateLimit()
        const env = createEnv({
            IMAGE_PROCESSING_INTERNAL_RATE_LIMITER: aggregateLimiter,
            IMAGE_PROCESSING_ADMISSION_CALLER_RATE_LIMITER: callerLimiter,
        })

        const issued = await requestAdmission(env, {operation: 'square', subject: 'character:char-1'})
        expect(issued.status).toBe(200)
        expect(vi.mocked(aggregateLimiter.limit)).toHaveBeenCalledWith({key: 'image-processing-proxy'})
        expect(vi.mocked(callerLimiter.limit)).toHaveBeenCalledWith({key: 'image-processing-proxy:caller:owner'})

        const limitedAggregateLimiter = createMockRateLimit()
        const callerLimited = await requestAdmission(
            createEnv({
                IMAGE_PROCESSING_INTERNAL_RATE_LIMITER: limitedAggregateLimiter,
                IMAGE_PROCESSING_ADMISSION_CALLER_RATE_LIMITER: createMockRateLimit(false),
            }),
            {operation: 'square', subject: 'character:char-1'},
        )
        expect(callerLimited.status).toBe(429)
        expect(callerLimited.headers.get('retry-after')).toBe('60')
        expect(vi.mocked(limitedAggregateLimiter.limit)).not.toHaveBeenCalled()
    })

    it('binds preview admission tokens to an owned source URL', async () => {
        await seedProcessingFixture()
        const env = createEnv()

        const missingSource = await requestAdmission(env, {operation: 'preview', subject: 'character:char-1'})
        expect(missingSource.status).toBe(400)

        const externalSource = await requestAdmission(env, {
            operation: 'preview',
            subject: 'character:char-1',
            sourceUrl: 'https://attacker.example/characters/owner/char-1/media/media-1/sfw/media-1-sfw.png',
        })
        expect(externalSource.status).toBe(403)

        const otherOwnerSource = await requestAdmission(env, {
            operation: 'preview',
            subject: 'character:char-1',
            sourceUrl: 'https://media.example.test/characters/other/char-1/media/media-1/sfw/media-1-sfw.png',
        })
        expect(otherOwnerSource.status).toBe(403)

        const otherCharacterSource = await requestAdmission(env, {
            operation: 'preview',
            subject: 'character:char-1',
            sourceUrl: 'https://media.example.test/characters/owner/char-2/media/media-1/sfw/media-1-sfw.png',
        })
        expect(otherCharacterSource.status).toBe(403)

        const characterToken = await admissionToken(env, 'preview', 'character:char-1', previewSourceUrl)
        const mediaToken = await admissionToken(env, 'preview', 'media:media-1', previewSourceUrl)
        expect(mediaToken).not.toBe(characterToken)

        const longSourcePrefix = 'https://media.example.test/characters/owner/char-1/media/media-1/sfw/'
        const longSourceUrl = `${longSourcePrefix}${'a'.repeat(2048 - longSourcePrefix.length - 4)}.png`
        expect(longSourceUrl).toHaveLength(2048)
        const longSourceIssued = await requestAdmission(env, {
            operation: 'preview',
            subject: 'character:char-1',
            sourceUrl: longSourceUrl,
        })
        expect(longSourceIssued.status).toBe(200)

        const multiByteSourceUrl = `${longSourcePrefix}${'你'.repeat(1400)}.png`
        expect(multiByteSourceUrl.length).toBeLessThanOrEqual(2048)
        expect(new TextEncoder().encode(JSON.stringify({imageUrl: multiByteSourceUrl})).byteLength).toBeGreaterThan(4096)
        const multiByteIssued = await requestAdmission(env, {
            operation: 'preview',
            subject: 'character:char-1',
            sourceUrl: multiByteSourceUrl,
        })
        expect(multiByteIssued.status).toBe(400)

        const container = createContainer()
        const conversionEnv = createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace})
        const mismatchedSource = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/3/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'application/json', 'x-image-admission': characterToken},
                body: previewBody('https://media.example.test/characters/owner/char-1/media/media-1/nsfw/other.png'),
            },
            conversionEnv,
        )
        expect(mismatchedSource.status).toBe(403)
        expect(container.fetch).not.toHaveBeenCalled()

        const admitted = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/3/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'application/json', 'x-image-admission': mediaToken},
                body: previewBody(),
            },
            conversionEnv,
        )
        expect(admitted.status).toBe(200)
        expect(container.fetch).toHaveBeenCalledOnce()
        expect(container.fetch.mock.calls[0]?.[1]?.body).toBe(previewBody())
    })

    it('renews admission tokens within the admission and per-token budgets', async () => {
        await seedProcessingFixture()
        const issueEnv = createEnv()
        const token = await admissionToken(issueEnv, 'preview', 'character:char-1', previewSourceUrl)

        const renewalEnv = createEnv()
        const renewal = await requestAdmission(
            renewalEnv,
            {operation: 'preview', subject: 'character:char-1', sourceUrl: previewSourceUrl},
            {...admissionHeaders(), 'x-image-renewal': token},
        )
        expect(renewal.status).toBe(200)
        const renewedToken = ((await renewal.json()) as {token: string}).token
        expect(renewedToken).not.toBe(token)

        const container = createContainer()
        const admitted = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/3/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'application/json', 'x-image-admission': renewedToken},
                body: previewBody(),
            },
            createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace}),
        )
        expect(admitted.status).toBe(200)

        const mismatchedRenewal = await requestAdmission(
            issueEnv,
            {
                operation: 'preview',
                subject: 'character:char-1',
                sourceUrl: 'https://media.example.test/characters/owner/char-1/media/media-1/nsfw/other.png',
            },
            {...admissionHeaders(), 'x-image-renewal': token},
        )
        expect(mismatchedRenewal.status).toBe(403)

        const limitedRenewal = await requestAdmission(
            createEnv({IMAGE_PROCESSING_ADMISSION_RATE_LIMITER: createMockRateLimit(false)}),
            {operation: 'preview', subject: 'character:char-1', sourceUrl: previewSourceUrl},
            {...admissionHeaders(), 'x-image-renewal': token},
        )
        expect(limitedRenewal.status).toBe(429)
        expect(limitedRenewal.headers.get('retry-after')).toBe('60')

        const callerLimitedAggregate = createMockRateLimit()
        const callerLimitedRenewal = await requestAdmission(
            createEnv({
                IMAGE_PROCESSING_INTERNAL_RATE_LIMITER: callerLimitedAggregate,
                IMAGE_PROCESSING_ADMISSION_CALLER_RATE_LIMITER: createMockRateLimit(false),
            }),
            {operation: 'preview', subject: 'character:char-1', sourceUrl: previewSourceUrl},
            {...admissionHeaders(), 'x-image-renewal': token},
        )
        expect(callerLimitedRenewal.status).toBe(429)
        expect(callerLimitedRenewal.headers.get('retry-after')).toBe('60')
        expect(vi.mocked(callerLimitedAggregate.limit)).not.toHaveBeenCalled()

        const aggregateLimitedRenewal = await requestAdmission(
            createEnv({IMAGE_PROCESSING_INTERNAL_RATE_LIMITER: createMockRateLimit(false)}),
            {operation: 'preview', subject: 'character:char-1', sourceUrl: previewSourceUrl},
            {...admissionHeaders(), 'x-image-renewal': token},
        )
        expect(aggregateLimitedRenewal.status).toBe(429)
        expect(aggregateLimitedRenewal.headers.get('retry-after')).toBe('60')
    })

    it('requires an admission token before proxying to Web-processing containers', async () => {
        await seedProcessingFixture()
        const container = createContainer()
        const env = createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace})

        const external = await apiRoutes.request(
            'https://example.com/internal/image-processing/0/images/square',
            {method: 'POST', body: 'image-bytes'},
            env,
        )
        expect(external.status).toBe(404)
        expect(container.fetch).not.toHaveBeenCalled()

        const unadmitted = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/3/images/square',
            {method: 'POST', headers: {'content-type': 'image/png'}, body: 'image-bytes'},
            env,
        )
        expect(unadmitted.status).toBe(403)
        expect(container.fetch).not.toHaveBeenCalled()

        const token = await admissionToken(env, 'square', 'user:owner')
        const response = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/3/images/square',
            {
                method: 'POST',
                headers: {'content-type': 'image/png', 'x-image-admission': token},
                body: 'image-bytes',
            },
            env,
        )

        expect(response.status).toBe(200)
        expect(container.idFromName).toHaveBeenCalledWith('myoc-docker-sharp-3')
        expect(container.fetch).toHaveBeenCalledOnce()
        const [url, init] = container.fetch.mock.calls[0] ?? []
        expect(url).toBe('https://container/images/square')
        expect(init?.method).toBe('POST')
        const headers = new Headers(init?.headers)
        expect(headers.get('authorization')).toBe('Bearer internal-token')
        expect(headers.get('content-type')).toBe('image/png')
    })

    it.each([
        ['4', 'square'],
        ['8', 'square'],
        ['-1', 'square'],
        ['missing', 'square'],
        ['0', 'repair-color'],
        ['0', 'gallery'],
    ])('rejects invalid container or operation %s/%s', async (containerIndex, operation) => {
        const container = createContainer()
        const response = await apiRoutes.request(
            `https://myoc-backend/internal/image-processing/${containerIndex}/images/${operation}`,
            {method: 'POST'},
            createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace}),
        )

        expect(response.status).toBe(400)
        expect(container.fetch).not.toHaveBeenCalled()
    })

    it('accepts admitted conversion requests without charging the global proxy budget again', async () => {
        await seedProcessingFixture()
        const container = createContainer()
        const admitEnv = createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace})
        const token = await admissionToken(admitEnv, 'preview', 'character:char-1', previewSourceUrl)

        const conversionEnv = createEnv({
            MYOC_DOCKER_SHARP_CONTAINER: container.namespace,
            IMAGE_PROCESSING_INTERNAL_RATE_LIMITER: createMockRateLimit(false),
        })
        const admitted = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/3/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'application/json', 'x-image-admission': token},
                body: previewBody(),
            },
            conversionEnv,
        )
        expect(admitted.status).toBe(200)
        expect(container.fetch).toHaveBeenCalledOnce()

        const wrongOperation = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/3/images/blur',
            {
                method: 'POST',
                headers: {'content-type': 'image/avif', 'x-image-admission': token},
                body: 'image-bytes',
            },
            conversionEnv,
        )
        expect(wrongOperation.status).toBe(403)

        const tampered = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/3/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'application/json', 'x-image-admission': `${token}x`},
                body: previewBody(),
            },
            conversionEnv,
        )
        expect(tampered.status).toBe(403)

        const attemptsLimited = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/3/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'application/json', 'x-image-admission': token},
                body: previewBody(),
            },
            createEnv({
                MYOC_DOCKER_SHARP_CONTAINER: container.namespace,
                IMAGE_PROCESSING_ADMISSION_RATE_LIMITER: createMockRateLimit(false),
            }),
        )
        expect(attemptsLimited.status).toBe(429)
        expect(attemptsLimited.headers.get('retry-after')).toBe('60')
    })

    it('issues backend overflow admission on busy Web slots and serves overflow on reserved containers', async () => {
        await seedProcessingFixture()
        const webContainer = createContainer(() => new Response('Preview container is busy', {status: 429, headers: {'retry-after': '1'}}))
        const admitEnv = createEnv({MYOC_DOCKER_SHARP_CONTAINER: webContainer.namespace})
        const token = await admissionToken(admitEnv, 'preview', 'character:char-1', previewSourceUrl)
        const busy = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/1/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'application/json', 'x-image-admission': token},
                body: previewBody(),
            },
            admitEnv,
        )
        expect(busy.status).toBe(429)
        expect(busy.headers.get('retry-after')).toBe('1')
        await expect(busy.text()).resolves.toBe('Preview container is busy')
        const overflowToken = busy.headers.get('x-image-overflow-token')
        expect(overflowToken).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)

        const backendContainer = createContainer()
        const overflowEnv = createEnv({MYOC_DOCKER_SHARP_CONTAINER: backendContainer.namespace})
        const overflow = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/overflow/4/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'application/json', 'x-image-overflow': overflowToken ?? ''},
                body: previewBody(),
            },
            overflowEnv,
        )
        expect(overflow.status).toBe(200)
        expect(backendContainer.idFromName).toHaveBeenCalledWith('myoc-docker-sharp-4')

        const mismatchedOverflowSource = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/overflow/4/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'application/json', 'x-image-overflow': overflowToken ?? ''},
                body: previewBody('https://media.example.test/characters/owner/char-1/media/media-1/nsfw/other.png'),
            },
            overflowEnv,
        )
        expect(mismatchedOverflowSource.status).toBe(403)

        const webIndexRejected = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/overflow/3/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'application/json', 'x-image-overflow': overflowToken ?? ''},
                body: previewBody(),
            },
            overflowEnv,
        )
        expect(webIndexRejected.status).toBe(400)

        const missingOverflow = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/overflow/4/images/preview',
            {method: 'POST', body: previewBody()},
            overflowEnv,
        )
        expect(missingOverflow.status).toBe(403)

        const admissionTokenOnOverflow = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/overflow/4/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'application/json', 'x-image-overflow': token},
                body: previewBody(),
            },
            overflowEnv,
        )
        expect(admissionTokenOnOverflow.status).toBe(403)
    })

    it('returns 503 when the processor token or container binding is unavailable', async () => {
        await seedProcessingFixture()
        const container = createContainer()
        const admittedEnv = createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace})
        const token = await admissionToken(admittedEnv, 'preview', 'character:char-1', previewSourceUrl)

        const missingToken = await requestAdmission(
            createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace, PREVIEW_PROCESSOR_TOKEN: undefined}),
            {operation: 'preview', subject: 'character:char-1', sourceUrl: previewSourceUrl},
        )
        expect(missingToken.status).toBe(503)

        const missingTokenProxy = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/0/images/preview',
            {method: 'POST', headers: {'x-image-admission': token}},
            createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace, PREVIEW_PROCESSOR_TOKEN: undefined}),
        )
        expect(missingTokenProxy.status).toBe(503)

        const missingContainer = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/0/images/preview',
            {method: 'POST', headers: {'x-image-admission': token}},
            createEnv({MYOC_DOCKER_SHARP_CONTAINER: undefined}),
        )
        expect(missingContainer.status).toBe(503)
        expect(container.fetch).not.toHaveBeenCalled()
    })

    it('forwards query parameters for allow-listed operations', async () => {
        await seedProcessingFixture()
        const container = createContainer()
        const env = createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace})
        const token = await admissionToken(env, 'preview', 'character:char-1', previewSourceUrl)
        const response = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/2/images/preview?blur=1',
            {
                method: 'POST',
                headers: {'content-type': 'application/json', 'x-image-admission': token},
                body: previewBody(),
            },
            env,
        )

        expect(response.status).toBe(200)
        expect(container.fetch.mock.calls[0]?.[0]).toBe('https://container/images/preview?blur=1')
    })
})
