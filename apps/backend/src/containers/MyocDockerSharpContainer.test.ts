import {afterEach, describe, expect, it, vi} from 'vitest'
import {MyocDockerSharpContainer} from './MyocDockerSharpContainer'

vi.mock('@cloudflare/containers', () => {
    let outboundHandler: ((request: Request) => Promise<Response>) | undefined

    class Container<TEnv> {
        static get outbound(): ((request: Request) => Promise<Response>) | undefined {
            return outboundHandler
        }

        static set outbound(handler: (request: Request) => Promise<Response>) {
            outboundHandler = handler
        }

        constructor(
            readonly ctx: unknown,
            readonly env: TEnv,
        ) {}

        async fetch(request: Request): Promise<Response> {
            return await fetch(request)
        }
    }

    return {Container}
})

describe('MyocDockerSharpContainer', () => {
    afterEach(() => {
        vi.useRealTimers()
        vi.restoreAllMocks()
        vi.unstubAllGlobals()
    })

    it('applies the container network and input-limit policy', () => {
        const container = new MyocDockerSharpContainer({} as DurableObjectState<Record<never, never>>, {
            PREVIEW_PROCESSOR_TOKEN: 'preview-token',
        })

        expect(container.enableInternet).toBe(false)
        expect(container.allowedHosts).toEqual(['m.myoc.art', 'm.dev.myoc.art'])
        expect(container.envVars).toEqual(
            expect.objectContaining({
                BLUR_SOURCE_MAX_BYTES: String(16 * 1024 * 1024),
                HEIGHT_CHART_AVIF_QUALITY: '75',
                HEIGHT_CHART_MAX_LONG_EDGE: '1600',
                PREVIEW_PROCESSOR_TOKEN: 'preview-token',
                SOURCE_IMAGE_MAX_BYTES: String(256 * 1024 * 1024),
                SOURCE_LIMIT_INPUT_PIXELS: '200000000',
                SQUARE_SOURCE_MAX_BYTES: String(3 * 1024 * 1024),
            }),
        )
    })

    it('allows the deployment media host for preview regeneration', () => {
        const container = new MyocDockerSharpContainer({} as DurableObjectState<Record<never, never>>, {
            MEDIA_PUBLIC_BASE_URL: 'https://pub-abc123.r2.dev',
            PREVIEW_PROCESSOR_TOKEN: 'preview-token',
        })

        expect(container.allowedHosts).toEqual(['m.myoc.art', 'm.dev.myoc.art', 'pub-abc123.r2.dev'])
    })

    it('does not duplicate a media host that is already allowed', () => {
        const container = new MyocDockerSharpContainer({} as DurableObjectState<Record<never, never>>, {
            MEDIA_PUBLIC_BASE_URL: 'https://m.myoc.art',
            PREVIEW_PROCESSOR_TOKEN: 'preview-token',
        })

        expect(container.allowedHosts).toEqual(['m.myoc.art', 'm.dev.myoc.art'])
    })

    it('ignores an invalid media base URL', () => {
        const container = new MyocDockerSharpContainer({} as DurableObjectState<Record<never, never>>, {
            MEDIA_PUBLIC_BASE_URL: 'not-a-url',
            PREVIEW_PROCESSOR_TOKEN: 'preview-token',
        })

        expect(container.allowedHosts).toEqual(['m.myoc.art', 'm.dev.myoc.art'])
    })

    it('limits one container to four active image requests', async () => {
        let release = () => {}
        const pending = new Promise<void>((resolve) => {
            release = resolve
        })
        vi.stubGlobal(
            'fetch',
            vi.fn(async () => {
                await pending
                return new Response('ok')
            }),
        )
        const container = new MyocDockerSharpContainer({} as DurableObjectState<Record<never, never>>, {
            PREVIEW_PROCESSOR_TOKEN: 'preview-token',
        })
        const authorized = (url: string) => new Request(url, {headers: {authorization: 'Bearer preview-token'}, method: 'POST'})
        const active = Array.from({length: 4}, async (_, index) => container.fetch(authorized(`https://container/image-${index}`)))
        let activeResults: PromiseSettledResult<Response>[]

        try {
            const rejected = await container.fetch(authorized('https://container/image-5'))
            expect(rejected.status).toBe(429)
            expect(rejected.headers.get('retry-after')).toBe('1')
        } finally {
            release()
            activeResults = await Promise.allSettled(active)
        }

        expect(activeResults.every((result) => result.status === 'fulfilled')).toBe(true)
        await expect(container.fetch(authorized('https://container/image-6'))).resolves.toHaveProperty('status', 200)
    })

    it('rejects unauthorized requests before claiming admission slots', async () => {
        const fetcher = vi.fn(async () => new Response('ok'))
        vi.stubGlobal('fetch', fetcher)
        const container = new MyocDockerSharpContainer({} as DurableObjectState<Record<never, never>>, {
            PREVIEW_PROCESSOR_TOKEN: 'preview-token',
        })
        const requests = [
            new Request('https://container/images/preview', {method: 'POST'}),
            new Request('https://container/images/preview', {headers: {authorization: 'Bearer wrong'}, method: 'POST'}),
            new Request('https://container/images/preview', {headers: {authorization: 'Bearer preview-tokeX'}, method: 'POST'}),
            new Request('https://container/images/preview', {headers: {authorization: 'Basic preview-token'}, method: 'POST'}),
        ]

        const responses = await Promise.all(requests.map((request) => container.fetch(request)))
        expect(responses.map((response) => response.status)).toEqual([401, 401, 401, 401])
        expect(fetcher).not.toHaveBeenCalled()

        const emptyTokenContainer = new MyocDockerSharpContainer({} as DurableObjectState<Record<never, never>>, {
            PREVIEW_PROCESSOR_TOKEN: '',
        })
        await expect(
            emptyTokenContainer.fetch(
                new Request('https://container/images/preview', {headers: {authorization: 'Bearer '}, method: 'POST'}),
            ),
        ).resolves.toHaveProperty('status', 401)

        const authorized = await container.fetch(
            new Request('https://container/images/preview', {headers: {authorization: 'Bearer preview-token'}, method: 'POST'}),
        )
        expect(authorized.status).toBe(200)
        expect(fetcher).toHaveBeenCalledOnce()
    })

    it.each(['m.myoc.art', 'm.dev.myoc.art'])(
        'allows outbound requests to the %s media origin through the Worker fetch implementation',
        async (host) => {
            const request = new Request(`https://${host}/characters/owner/character/media/image.png`)
            const fetcher = vi.fn(async () => new Response('ok', {status: 202}))
            vi.stubGlobal('fetch', fetcher)

            const outbound = MyocDockerSharpContainer.outbound as (request: Request) => Promise<Response>
            const response = await outbound(request)

            expect(response.status).toBe(202)
            expect(fetcher).toHaveBeenCalledWith(request)
        },
    )
})
