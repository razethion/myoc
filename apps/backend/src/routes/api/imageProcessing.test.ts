import {describe, expect, it, vi} from 'vitest'
import {createCsrfToken} from '../../lib/auth/session'
import {seedAuthenticatedUser, seedCharacter, seedFolder, seedMedia, useTestDatabase} from '../../test/d1'
import {createMockRateLimit} from '../../test/mockRateLimit'
import type {Bindings} from '../../types/bindings'
import {apiRoutes} from '../api'

const db = useTestDatabase()
const sessionToken = 'image-processing-session'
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
        IMAGE_PROCESSING_INTERNAL_RATE_LIMITER: createMockRateLimit(),
        IMAGE_PROCESSING_ADMISSION_RATE_LIMITER: createMockRateLimit(),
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

async function admissionToken(env: Bindings, operation: string, subject = 'character:char-1'): Promise<string> {
    const response = await requestAdmission(env, {operation, subject})
    expect(response.status).toBe(200)
    return ((await response.json()) as {token: string}).token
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
        const token = await admissionToken(admitEnv, 'preview')

        const conversionEnv = createEnv({
            MYOC_DOCKER_SHARP_CONTAINER: container.namespace,
            IMAGE_PROCESSING_INTERNAL_RATE_LIMITER: createMockRateLimit(false),
        })
        const admitted = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/3/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'image/avif', 'x-image-admission': token},
                body: 'image-bytes',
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
                headers: {'content-type': 'image/avif', 'x-image-admission': `${token}x`},
                body: 'image-bytes',
            },
            conversionEnv,
        )
        expect(tampered.status).toBe(403)

        const attemptsLimited = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/3/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'image/avif', 'x-image-admission': token},
                body: 'image-bytes',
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
        const token = await admissionToken(admitEnv, 'preview')
        const busy = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/1/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'image/avif', 'x-image-admission': token},
                body: 'image-bytes',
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
                headers: {'content-type': 'image/avif', 'x-image-overflow': overflowToken ?? ''},
                body: 'image-bytes',
            },
            overflowEnv,
        )
        expect(overflow.status).toBe(200)
        expect(backendContainer.idFromName).toHaveBeenCalledWith('myoc-docker-sharp-4')

        const webIndexRejected = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/overflow/3/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'image/avif', 'x-image-overflow': overflowToken ?? ''},
                body: 'image-bytes',
            },
            overflowEnv,
        )
        expect(webIndexRejected.status).toBe(400)

        const missingOverflow = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/overflow/4/images/preview',
            {method: 'POST', body: 'image-bytes'},
            overflowEnv,
        )
        expect(missingOverflow.status).toBe(403)

        const admissionTokenOnOverflow = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/overflow/4/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'image/avif', 'x-image-overflow': token},
                body: 'image-bytes',
            },
            overflowEnv,
        )
        expect(admissionTokenOnOverflow.status).toBe(403)
    })

    it('returns 503 when the processor token or container binding is unavailable', async () => {
        await seedProcessingFixture()
        const container = createContainer()
        const admittedEnv = createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace})
        const token = await admissionToken(admittedEnv, 'preview')

        const missingToken = await requestAdmission(
            createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace, PREVIEW_PROCESSOR_TOKEN: undefined}),
            {operation: 'preview', subject: 'character:char-1'},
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
        const token = await admissionToken(env, 'preview')
        const response = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/2/images/preview?blur=1',
            {method: 'POST', headers: {'x-image-admission': token}},
            env,
        )

        expect(response.status).toBe(200)
        expect(container.fetch.mock.calls[0]?.[0]).toBe('https://container/images/preview?blur=1')
    })
})
