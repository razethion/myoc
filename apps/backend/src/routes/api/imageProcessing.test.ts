import {describe, expect, it, vi} from 'vitest'
import {createMockRateLimit} from '../../test/mockRateLimit'
import type {Bindings} from '../../types/bindings'
import {apiRoutes} from '../api'

function createContainer(response: () => Response = () => new Response('processed', {status: 200})) {
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response())
    const idFromName = vi.fn((name: string) => name)
    const get = vi.fn(() => ({fetch}))
    const namespace = {idFromName, get} as unknown as Bindings['MYOC_DOCKER_SHARP_CONTAINER']
    return {fetch, get, idFromName, namespace}
}

function createEnv(overrides: Partial<Bindings> = {}): Bindings {
    return {
        IMAGE_PROCESSING_INTERNAL_RATE_LIMITER: createMockRateLimit(),
        IMAGE_PROCESSING_ADMISSION_RATE_LIMITER: createMockRateLimit(),
        MYOC_DOCKER_SHARP_CONTAINER: createContainer().namespace,
        PREVIEW_PROCESSOR_TOKEN: 'internal-token',
        ...overrides,
    } as unknown as Bindings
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

    it('restricts proxied image operations to the internal service binding', async () => {
        const container = createContainer()
        const env = createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace})

        const external = await apiRoutes.request(
            'https://example.com/internal/image-processing/0/images/square',
            {method: 'POST', body: 'image-bytes'},
            env,
        )
        expect(external.status).toBe(404)
        expect(container.fetch).not.toHaveBeenCalled()

        const response = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/3/images/square',
            {
                method: 'POST',
                headers: {'content-type': 'image/png'},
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

    it('issues signed single-operation admission tokens before upload completion', async () => {
        const container = createContainer()
        const env = createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace})

        const external = await apiRoutes.request(
            'https://example.com/internal/image-processing/admit',
            {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({operation: 'height-chart'})},
            env,
        )
        expect(external.status).toBe(404)

        const invalid = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/admit',
            {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({operation: 'gallery'})},
            env,
        )
        expect(invalid.status).toBe(400)

        const issued = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/admit',
            {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({operation: 'height-chart'})},
            env,
        )
        expect(issued.status).toBe(200)
        const body = (await issued.json()) as {token: string}
        expect(body.token).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)

        const limitedEnv = createEnv({
            MYOC_DOCKER_SHARP_CONTAINER: container.namespace,
            IMAGE_PROCESSING_INTERNAL_RATE_LIMITER: createMockRateLimit(false),
        })
        const limited = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/admit',
            {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({operation: 'height-chart'})},
            limitedEnv,
        )
        expect(limited.status).toBe(429)
        expect(limited.headers.get('retry-after')).toBe('60')
    })

    it('accepts admitted conversion requests without charging the global proxy budget again', async () => {
        const container = createContainer()
        const admitEnv = createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace})
        const issued = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/admit',
            {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({operation: 'preview'})},
            admitEnv,
        )
        const {token} = (await issued.json()) as {token: string}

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
        expect(wrongOperation.status).toBe(429)

        const tampered = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/3/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'image/avif', 'x-image-admission': `${token}x`},
                body: 'image-bytes',
            },
            conversionEnv,
        )
        expect(tampered.status).toBe(429)

        const replayLimitedEnv = createEnv({
            MYOC_DOCKER_SHARP_CONTAINER: container.namespace,
            IMAGE_PROCESSING_INTERNAL_RATE_LIMITER: createMockRateLimit(false),
            IMAGE_PROCESSING_ADMISSION_RATE_LIMITER: createMockRateLimit(false),
        })
        const replayLimited = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/3/images/preview',
            {
                method: 'POST',
                headers: {'content-type': 'image/avif', 'x-image-admission': token},
                body: 'image-bytes',
            },
            replayLimitedEnv,
        )
        expect(replayLimited.status).toBe(429)
    })

    it('rate limits Web-originated processing requests and reserves remaining Sharp slots for backend work', async () => {
        const container = createContainer()
        const limited = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/3/images/preview',
            {method: 'POST'},
            createEnv({
                MYOC_DOCKER_SHARP_CONTAINER: container.namespace,
                IMAGE_PROCESSING_INTERNAL_RATE_LIMITER: createMockRateLimit(false),
            }),
        )
        expect(limited.status).toBe(429)
        expect(limited.headers.get('retry-after')).toBe('60')
        expect(container.fetch).not.toHaveBeenCalled()
    })

    it('returns 503 when the processor token or container binding is unavailable', async () => {
        const container = createContainer()
        const missingToken = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/0/images/preview',
            {method: 'POST'},
            createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace, PREVIEW_PROCESSOR_TOKEN: undefined}),
        )
        expect(missingToken.status).toBe(503)

        const missingContainer = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/0/images/preview',
            {method: 'POST'},
            createEnv({MYOC_DOCKER_SHARP_CONTAINER: undefined}),
        )
        expect(missingContainer.status).toBe(503)
        expect(container.fetch).not.toHaveBeenCalled()
    })

    it('forwards query parameters for allow-listed operations', async () => {
        const container = createContainer()
        const response = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/2/images/preview?blur=1',
            {method: 'POST'},
            createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace}),
        )

        expect(response.status).toBe(200)
        expect(container.fetch.mock.calls[0]?.[0]).toBe('https://container/images/preview?blur=1')
    })

    it('preserves container responses such as busy status codes', async () => {
        const container = createContainer(() => new Response('Preview container is busy', {status: 429, headers: {'retry-after': '1'}}))
        const response = await apiRoutes.request(
            'https://myoc-backend/internal/image-processing/1/images/height-chart',
            {method: 'POST', headers: {'content-type': 'application/octet-stream'}, body: 'source'},
            createEnv({MYOC_DOCKER_SHARP_CONTAINER: container.namespace}),
        )

        expect(response.status).toBe(429)
        expect(response.headers.get('retry-after')).toBe('1')
        await expect(response.text()).resolves.toBe('Preview container is busy')
    })
})
