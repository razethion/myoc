import {afterEach, describe, expect, it, vi} from 'vitest'
import {createAvifBytes} from '../../test/imageFixtures'
import type {Bindings} from '../../types/bindings'
import {
    generateGalleryOutputsWithContainer,
    generateHeightChartImageWithContainer,
    generateMediaPreviewWithContainer,
    generateNsfwBlurImage,
    generateSquareImageWithContainer,
    mediaPreviewContainerIndex,
    PreviewAdmissionError,
    repairAvifColorWithContainer,
    repairIconColorWithContainer,
} from './previewGeneration'

const sourceUrl = 'https://media.example.test/original.png'

function expectedBackendSequence(options: {containerIndex?: number; maxAttempts?: number} = {}): string[] {
    const start = mediaPreviewContainerIndex(sourceUrl)
    const normalizedFirst = ((((options.containerIndex ?? start) - 4) % 4) + 4) % 4
    const count = Math.max(4, options.maxAttempts ?? 3)
    const primary = Array.from({length: count}, (_, offset) => `myoc-docker-sharp-${4 + ((normalizedFirst + offset) % 4)}`)
    const web = Array.from({length: 4}, (_, offset) => `myoc-docker-sharp-${(normalizedFirst + offset) % 4}`)
    return [...primary, ...web]
}

function expectedWebContainerIndices(): number[] {
    const normalizedFirst = mediaPreviewContainerIndex(sourceUrl) % 4
    return Array.from({length: 4}, (_, offset) => (normalizedFirst + offset) % 4)
}

afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
})

describe('generateMediaPreviewWithContainer', () => {
    it('returns a valid AVIF preview at the uploaded display dimensions', async () => {
        const bytes = createAvifBytes(1600, 800)
        const result = await generateMediaPreviewWithContainer(
            previewEnvironment([new Response(bytes, {headers: {'content-type': 'IMAGE/AVIF; charset=binary'}})]),
            sourceUrl,
            {width: 800, height: 1600, displayWidth: 2400, displayHeight: 1200},
        )

        expect(result).toEqual({animated: false, bytes, contentType: 'image/avif', width: 1600, height: 800})
    })

    it('reports an animated preview from the container header', async () => {
        const bytes = createAvifBytes(100, 80)
        const result = await generateMediaPreviewWithContainer(
            previewEnvironment([new Response(bytes, {headers: {'content-type': 'image/avif', 'x-preview-animated': 'true'}})]),
            sourceUrl,
            {width: 100, height: 80},
        )

        expect(result.animated).toBe(true)
    })

    it('accepts previews within one pixel of the source dimensions', async () => {
        await expect(
            generateMediaPreviewWithContainer(previewEnvironment([avifResponse(101, 79)]), sourceUrl, {width: 100, height: 80}),
        ).resolves.toMatchObject({width: 101, height: 79})
    })

    it('rejects use without a preview container binding', async () => {
        const env = {PREVIEW_PROCESSOR_TOKEN: 'test-token'} as Pick<Bindings, 'MYOC_DOCKER_SHARP_CONTAINER' | 'PREVIEW_PROCESSOR_TOKEN'>

        await expect(generateMediaPreviewWithContainer(env, sourceUrl, {width: 100, height: 80})).rejects.toThrow(
            'Preview container binding is not configured.',
        )
    })

    it.each([
        ['an absent content type', new Response(createAvifBytes(100, 80)), 'Container preview returned an unexpected content type'],
        [
            'a non-AVIF content type',
            new Response(createAvifBytes(100, 80), {headers: {'content-type': 'image/webp'}}),
            'Container preview returned an unexpected content type (image/webp)',
        ],
        ['an empty body', new Response(null, {headers: {'content-type': 'image/avif'}}), 'Container preview is empty'],
        [
            'malformed AVIF bytes',
            new Response(new Uint8Array([0, 1, 2]), {headers: {'content-type': 'image/avif'}}),
            'Container preview returned an invalid AVIF image',
        ],
        ['different dimensions', avifResponse(98, 80), 'Container preview dimensions must match the uploaded image scaled to 1600px'],
        [
            'more bytes than its dimensions allow',
            new Response(paddedAvifBytes(100, 80, 40_000), {headers: {'content-type': 'image/avif'}}),
            'Container preview is too large for its dimensions',
        ],
    ])('rejects a preview with %s', async (_caseName, response, message) => {
        await expect(
            generateMediaPreviewWithContainer(previewEnvironment([response]), sourceUrl, {width: 100, height: 80}),
        ).rejects.toThrow(message)
    })

    it('accepts an animated preview within the global byte cap', async () => {
        const bytes = paddedAvifBytes(100, 80, 40_000)
        const response = new Response(bytes, {
            headers: {'content-type': 'image/avif', 'x-preview-animated': 'true'},
        })

        await expect(
            generateMediaPreviewWithContainer(previewEnvironment([response]), sourceUrl, {width: 100, height: 80}),
        ).resolves.toMatchObject({animated: true, height: 80, width: 100})
    })

    it('does not retry a permanent container response error', async () => {
        const fetch = vi.fn(async () => new Response(null, {status: 400}))

        await expect(generateMediaPreviewWithContainer(previewEnvironment([], fetch), sourceUrl, {width: 100, height: 80})).rejects.toThrow(
            'Container preview failed with 400',
        )
        expect(fetch).toHaveBeenCalledTimes(1)
    })

    it('retries transient container errors and returns the later preview', async () => {
        vi.useFakeTimers()
        const fetch = vi.fn(async () => {
            if (fetch.mock.calls.length === 1) {
                return new Response(null, {status: 503})
            }

            return avifResponse(100, 80)
        })
        const generation = generateMediaPreviewWithContainer(previewEnvironment([], fetch), sourceUrl, {width: 100, height: 80})

        await vi.advanceTimersByTimeAsync(1_000)

        await expect(generation).resolves.toMatchObject({width: 100, height: 80})
        expect(fetch).toHaveBeenCalledTimes(2)
    })

    it('returns the final transient container failure after all attempts', async () => {
        vi.useFakeTimers()
        const fetch = vi.fn(async () => new Response(null, {status: 503}))
        const generation = generateMediaPreviewWithContainer(previewEnvironment([], fetch), sourceUrl, {width: 100, height: 80})
        const expectation = expect(generation).rejects.toThrow('Container preview failed with 503')

        await vi.runAllTimersAsync()

        await expectation
        expect(fetch).toHaveBeenCalledTimes(3)
    })

    it.each(['interactive', 'background'] as const)('finds free capacity for %s work', async (priority) => {
        const requestedContainers: string[] = []
        const env = routedPreviewEnvironment(async (containerName) => {
            requestedContainers.push(containerName)
            return requestedContainers.length <= 3 ? new Response(null, {status: 429}) : avifResponse(100, 80)
        })

        await expect(
            generateMediaPreviewWithContainer(env, sourceUrl, {width: 100, height: 80}, {priority, maxAttempts: 1}),
        ).resolves.toMatchObject({
            width: 100,
            height: 80,
        })

        expect(requestedContainers).toEqual(expectedBackendSequence({maxAttempts: 1}).slice(0, 4))
    })

    it('reports busy after all background capacity is in use', async () => {
        const requestedContainers: string[] = []
        const env = routedPreviewEnvironment(async (containerName) => {
            requestedContainers.push(containerName)
            return new Response(null, {status: 429})
        })

        await expect(generateMediaPreviewWithContainer(env, sourceUrl, {width: 100, height: 80}, {priority: 'background'})).rejects.toThrow(
            'Container preview failed with 429',
        )

        expect(requestedContainers).toEqual(expectedBackendSequence({maxAttempts: 4}))
    })

    it('reports busy after all interactive capacity is in use', async () => {
        const requestedContainers: string[] = []
        const env = routedPreviewEnvironment(async (containerName) => {
            requestedContainers.push(containerName)
            return new Response(null, {status: 429})
        })

        await expect(generateMediaPreviewWithContainer(env, sourceUrl, {width: 100, height: 80})).rejects.toThrow(
            'Container preview failed with 429',
        )

        expect(requestedContainers).toEqual(expectedBackendSequence({maxAttempts: 4}))
    })

    it('uses the backend container range first when a caller supplies a starting container', async () => {
        const requestedContainers: string[] = []
        const env = routedPreviewEnvironment(async (containerName) => {
            requestedContainers.push(containerName)
            return new Response(null, {status: 429})
        })

        await expect(generateMediaPreviewWithContainer(env, sourceUrl, {width: 100, height: 80}, {containerIndex: 7})).rejects.toThrow(
            'Container preview failed with 429',
        )

        expect(requestedContainers).toEqual(expectedBackendSequence({containerIndex: 7, maxAttempts: 4}))
        expect(requestedContainers[0]).toBe('myoc-docker-sharp-7')
    })

    it('hands busy Web container work to backend overflow containers', async () => {
        const requests: Array<{url: string; headers: Headers}> = []
        const hono = {
            fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = new URL(String(input))
                const headers = new Headers(init?.headers)
                requests.push({url: url.href, headers})
                if (url.pathname.includes('/overflow/')) {
                    return avifResponse(100, 80)
                }
                return new Response(null, {
                    status: 429,
                    headers: {'x-image-overflow-token': 'overflow-token'},
                })
            }),
        }
        const env = {HONO: hono, PREVIEW_PROCESSOR_TOKEN: 'test-token'} as unknown as Parameters<
            typeof generateMediaPreviewWithContainer
        >[0]

        await expect(
            generateMediaPreviewWithContainer(env, sourceUrl, {width: 100, height: 80}, {admissionToken: 'admission-token'}),
        ).resolves.toMatchObject({width: 100, height: 80})

        const webRequests = requests.filter((request) => !request.url.includes('/overflow/'))
        expect(webRequests.map((request) => request.url)).toEqual(
            expectedWebContainerIndices().map(
                (containerIndex) => `https://myoc-backend/api/internal/image-processing/${containerIndex}/images/preview`,
            ),
        )
        expect(webRequests.every((request) => request.headers.get('x-image-admission') === 'admission-token')).toBe(true)
        const overflowRequest = requests.find((request) => request.url.includes('/overflow/'))
        expect(overflowRequest?.url).toMatch(/\/overflow\/[4-7]\/images\/preview$/)
        expect(overflowRequest?.headers.get('x-image-overflow')).toBe('overflow-token')
    })

    it('uses backend overflow after mixed busy and transient Web failures', async () => {
        vi.useFakeTimers()
        const requests: Array<{url: string; headers: Headers}> = []
        const webResponses = [
            new Response(null, {status: 429, headers: {'x-image-overflow-token': 'overflow-token-first'}}),
            new Response(null, {status: 503}),
            new Response(null, {status: 429, headers: {'x-image-overflow-token': 'overflow-token-latest'}}),
            new Response(null, {status: 503}),
        ]
        const hono = {
            fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = new URL(String(input))
                const headers = new Headers(init?.headers)
                requests.push({url: url.href, headers})
                if (url.pathname.includes('/overflow/')) {
                    return avifResponse(100, 80)
                }
                return webResponses.shift() ?? new Response(null, {status: 503})
            }),
        }
        const env = {HONO: hono, PREVIEW_PROCESSOR_TOKEN: 'test-token'} as unknown as Parameters<
            typeof generateMediaPreviewWithContainer
        >[0]
        const generation = generateMediaPreviewWithContainer(env, sourceUrl, {width: 100, height: 80}, {admissionToken: 'admission-token'})

        await vi.runAllTimersAsync()

        await expect(generation).resolves.toMatchObject({width: 100, height: 80})
        expect(requests.some((request) => request.url.includes('/overflow/'))).toBe(true)
        expect(requests.find((request) => request.url.includes('/overflow/'))?.headers.get('x-image-overflow')).toBe(
            'overflow-token-latest',
        )
    })

    it('refreshes an expired admission token and retries the conversion', async () => {
        const requests: Array<{url: string; headers: Headers}> = []
        const hono = {
            fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = new URL(String(input))
                const headers = new Headers(init?.headers)
                requests.push({url: url.href, headers})
                if (headers.get('x-image-admission') === 'fresh-admission-token') {
                    return avifResponse(100, 80)
                }
                return Response.json({error: 'Invalid image processing admission'}, {status: 403})
            }),
        }
        const env = {HONO: hono, PREVIEW_PROCESSOR_TOKEN: 'test-token'} as unknown as Parameters<
            typeof generateMediaPreviewWithContainer
        >[0]
        const refreshAdmissionToken = vi.fn(async () => 'fresh-admission-token')

        await expect(
            generateMediaPreviewWithContainer(
                env,
                sourceUrl,
                {width: 100, height: 80},
                {admissionToken: 'expired-admission-token', refreshAdmissionToken},
            ),
        ).resolves.toMatchObject({width: 100, height: 80})

        expect(refreshAdmissionToken).toHaveBeenCalledOnce()
        expect(requests.map((request) => request.headers.get('x-image-admission'))).toEqual([
            'expired-admission-token',
            'fresh-admission-token',
        ])
    })

    it('renews admission and obtains a fresh overflow token after overflow admission expiry', async () => {
        const requests: Array<{url: string; headers: Headers}> = []
        const hono = {
            fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = new URL(String(input))
                const headers = new Headers(init?.headers)
                requests.push({url: url.href, headers})

                if (url.pathname.includes('/overflow/')) {
                    if (headers.get('x-image-overflow') === 'overflow-token-fresh') {
                        return avifResponse(100, 80)
                    }
                    return Response.json({error: 'Invalid image overflow admission'}, {status: 403})
                }

                if (headers.get('x-image-admission') === 'fresh-admission-token') {
                    return new Response(null, {
                        status: 429,
                        headers: {'x-image-overflow-token': 'overflow-token-fresh'},
                    })
                }

                return new Response(null, {
                    status: 429,
                    headers: {'x-image-overflow-token': 'overflow-token-old'},
                })
            }),
        }
        const env = {HONO: hono, PREVIEW_PROCESSOR_TOKEN: 'test-token'} as unknown as Parameters<
            typeof generateMediaPreviewWithContainer
        >[0]
        const refreshAdmissionToken = vi.fn(async () => 'fresh-admission-token')

        await expect(
            generateMediaPreviewWithContainer(
                env,
                sourceUrl,
                {width: 100, height: 80},
                {admissionToken: 'old-admission-token', refreshAdmissionToken},
            ),
        ).resolves.toMatchObject({width: 100, height: 80})

        expect(refreshAdmissionToken).toHaveBeenCalledOnce()
        const overflowRequests = requests.filter((request) => request.url.includes('/overflow/'))
        expect(overflowRequests.map((request) => request.headers.get('x-image-overflow'))).toEqual([
            'overflow-token-old',
            'overflow-token-fresh',
        ])
        expect(
            requests.filter((request) => !request.url.includes('/overflow/')).map((request) => request.headers.get('x-image-admission')),
        ).toEqual(['old-admission-token', 'old-admission-token', 'old-admission-token', 'old-admission-token', 'fresh-admission-token'])
    })

    it('propagates renewal admission status and Retry-After', async () => {
        const hono = {
            fetch: vi.fn(async () => Response.json({error: 'Invalid image processing admission'}, {status: 403})),
        }
        const env = {HONO: hono, PREVIEW_PROCESSOR_TOKEN: 'test-token'} as unknown as Parameters<
            typeof generateMediaPreviewWithContainer
        >[0]
        const refreshAdmissionToken = vi.fn(async () => {
            throw new PreviewAdmissionError('Image processing admission could not be renewed', 429, '60')
        })

        await expect(
            generateMediaPreviewWithContainer(
                env,
                sourceUrl,
                {width: 100, height: 80},
                {admissionToken: 'expired-admission-token', refreshAdmissionToken},
            ),
        ).rejects.toMatchObject({status: 429, retryAfter: '60'})
    })

    it('renews admission again when a later conversion attempt expires', async () => {
        vi.useFakeTimers()
        const requests: Array<{url: string; headers: Headers}> = []
        let tokenOneRequests = 0
        const hono = {
            fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = new URL(String(input))
                const headers = new Headers(init?.headers)
                requests.push({url: url.href, headers})
                const admission = headers.get('x-image-admission')

                if (admission === 'admission-token-0') {
                    return Response.json({error: 'Invalid image processing admission'}, {status: 403})
                }

                if (admission === 'admission-token-1') {
                    tokenOneRequests += 1
                    if (tokenOneRequests === 1) {
                        return new Response(null, {status: 503})
                    }
                    return Response.json({error: 'Invalid image processing admission'}, {status: 403})
                }

                if (admission === 'admission-token-2') {
                    return avifResponse(100, 80)
                }

                return Response.json({error: 'Invalid image processing admission'}, {status: 403})
            }),
        }
        const env = {HONO: hono, PREVIEW_PROCESSOR_TOKEN: 'test-token'} as unknown as Parameters<
            typeof generateMediaPreviewWithContainer
        >[0]
        let refreshCount = 0
        const refreshAdmissionToken = vi.fn(async () => {
            refreshCount += 1
            return `admission-token-${refreshCount}`
        })
        const generation = generateMediaPreviewWithContainer(
            env,
            sourceUrl,
            {width: 100, height: 80},
            {admissionToken: 'admission-token-0', refreshAdmissionToken},
        )

        await vi.runAllTimersAsync()

        await expect(generation).resolves.toMatchObject({width: 100, height: 80})
        expect(refreshAdmissionToken).toHaveBeenCalledTimes(2)
        expect(requests.map((request) => request.headers.get('x-image-admission'))).toEqual([
            'admission-token-0',
            'admission-token-1',
            'admission-token-1',
            'admission-token-2',
        ])
    })

    it('counts overflow recovery processing failures and tries the next backend slot', async () => {
        vi.useFakeTimers()
        const requests: Array<{url: string; headers: Headers}> = []
        const hono = {
            fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = new URL(String(input))
                const headers = new Headers(init?.headers)
                requests.push({url: url.href, headers})

                if (url.pathname.includes('/overflow/')) {
                    if (url.pathname.includes('/overflow/5/')) {
                        return avifResponse(100, 80)
                    }
                    return Response.json({error: 'Invalid image overflow admission'}, {status: 403})
                }

                if (headers.get('x-image-admission') === 'fresh-admission-token') {
                    return new Response(null, {status: 500})
                }

                return new Response(null, {status: 429, headers: {'x-image-overflow-token': 'overflow-token-old'}})
            }),
        }
        const env = {HONO: hono, PREVIEW_PROCESSOR_TOKEN: 'test-token'} as unknown as Parameters<
            typeof generateMediaPreviewWithContainer
        >[0]
        const refreshAdmissionToken = vi.fn(async () => 'fresh-admission-token')
        const generation = generateMediaPreviewWithContainer(
            env,
            sourceUrl,
            {width: 100, height: 80},
            {admissionToken: 'old-admission-token', refreshAdmissionToken},
        )

        await vi.runAllTimersAsync()

        await expect(generation).resolves.toMatchObject({width: 100, height: 80})
        expect(refreshAdmissionToken).toHaveBeenCalledOnce()
        expect(
            requests
                .filter((request) => request.headers.get('x-image-admission') === 'fresh-admission-token')
                .map((request) => new URL(request.url).pathname),
        ).toEqual([`/api/internal/image-processing/${expectedWebContainerIndices()[0]}/images/preview`])
        expect(requests.filter((request) => request.url.includes('/overflow/')).map((request) => new URL(request.url).pathname)).toEqual([
            '/api/internal/image-processing/overflow/4/images/preview',
            '/api/internal/image-processing/overflow/5/images/preview',
        ])
    })

    it('respects the retry budget after overflow recovery processing failures', async () => {
        vi.useFakeTimers()
        const requests: Array<{url: string; headers: Headers}> = []
        const hono = {
            fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = new URL(String(input))
                const headers = new Headers(init?.headers)
                requests.push({url: url.href, headers})

                if (url.pathname.includes('/overflow/')) {
                    return Response.json({error: 'Invalid image overflow admission'}, {status: 403})
                }

                if (headers.get('x-image-admission') === 'fresh-admission-token') {
                    return new Response(null, {status: 500})
                }

                return new Response(null, {status: 429, headers: {'x-image-overflow-token': 'overflow-token-old'}})
            }),
        }
        const env = {HONO: hono, PREVIEW_PROCESSOR_TOKEN: 'test-token'} as unknown as Parameters<
            typeof generateMediaPreviewWithContainer
        >[0]
        const refreshAdmissionToken = vi.fn(async () => 'fresh-admission-token')
        const generation = generateMediaPreviewWithContainer(
            env,
            sourceUrl,
            {width: 100, height: 80},
            {maxAttempts: 2, admissionToken: 'old-admission-token', refreshAdmissionToken},
        )
        const expectation = expect(generation).rejects.toThrow('Container preview failed with 500')

        await vi.runAllTimersAsync()

        await expectation
        expect(refreshAdmissionToken).toHaveBeenCalledTimes(2)
        expect(
            requests
                .filter((request) => request.headers.get('x-image-admission') === 'fresh-admission-token')
                .map((request) => new URL(request.url).pathname),
        ).toEqual(
            expectedWebContainerIndices()
                .slice(0, 2)
                .map((containerIndex) => `/api/internal/image-processing/${containerIndex}/images/preview`),
        )
        expect(requests.filter((request) => request.url.includes('/overflow/')).map((request) => new URL(request.url).pathname)).toEqual([
            '/api/internal/image-processing/overflow/4/images/preview',
            '/api/internal/image-processing/overflow/5/images/preview',
        ])
    })

    it('keeps validation errors final during overflow recovery', async () => {
        const requests: Array<{url: string; headers: Headers}> = []
        const hono = {
            fetch: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = new URL(String(input))
                const headers = new Headers(init?.headers)
                requests.push({url: url.href, headers})

                if (url.pathname.includes('/overflow/')) {
                    return Response.json({error: 'Invalid image overflow admission'}, {status: 403})
                }

                if (headers.get('x-image-admission') === 'fresh-admission-token') {
                    return new Response(null, {status: 400})
                }

                return new Response(null, {status: 429, headers: {'x-image-overflow-token': 'overflow-token-old'}})
            }),
        }
        const env = {HONO: hono, PREVIEW_PROCESSOR_TOKEN: 'test-token'} as unknown as Parameters<
            typeof generateMediaPreviewWithContainer
        >[0]
        const refreshAdmissionToken = vi.fn(async () => 'fresh-admission-token')

        await expect(
            generateMediaPreviewWithContainer(
                env,
                sourceUrl,
                {width: 100, height: 80},
                {admissionToken: 'old-admission-token', refreshAdmissionToken},
            ),
        ).rejects.toThrow('Container preview failed with 400')

        expect(refreshAdmissionToken).toHaveBeenCalledOnce()
        expect(requests.filter((request) => request.url.includes('/overflow/')).map((request) => new URL(request.url).pathname)).toEqual([
            '/api/internal/image-processing/overflow/4/images/preview',
        ])
    })

    it('retries a non-Error container failure', async () => {
        vi.useFakeTimers()
        const fetch = vi.fn(async () => {
            if (fetch.mock.calls.length === 1) {
                throw 'unavailable'
            }

            return avifResponse(100, 80)
        })
        const generation = generateMediaPreviewWithContainer(previewEnvironment([], fetch), sourceUrl, {width: 100, height: 80})

        await vi.advanceTimersByTimeAsync(1_000)

        await expect(generation).resolves.toMatchObject({width: 100, height: 80})
    })
})

describe('generateHeightChartImageWithContainer', () => {
    it('rejects use without an image container binding', async () => {
        const env = {PREVIEW_PROCESSOR_TOKEN: 'test-token'} as Pick<Bindings, 'MYOC_DOCKER_SHARP_CONTAINER' | 'PREVIEW_PROCESSOR_TOKEN'>

        await expect(
            generateHeightChartImageWithContainer(
                env,
                async () => new Blob([new Uint8Array([1])]).stream(),
                {width: 100, height: 80},
                'height-chart',
            ),
        ).rejects.toThrow('Image container binding is not configured.')
    })

    it('streams the source and returns the proportional AVIF dimensions', async () => {
        const bytes = createAvifBytes(800, 1600)
        const fetch = vi.fn(async (_input?: RequestInfo | URL, init?: RequestInit) => {
            expect(init?.body).toBeInstanceOf(ReadableStream)
            expect(init?.method).toBe('POST')
            expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-token')
            return new Response(bytes, {headers: {'content-type': 'image/avif'}})
        })

        const result = await generateHeightChartImageWithContainer(
            previewEnvironment([], fetch),
            async () => new Blob([new Uint8Array([1, 2, 3])]).stream(),
            {width: 1600, height: 3200},
            'height-chart',
        )

        expect(result).toEqual({animated: false, bytes, contentType: 'image/avif', width: 800, height: 1600})
        expect(fetch).toHaveBeenCalledWith('https://container/images/height-chart', expect.any(Object))
    })

    it('rejects output that changes the image aspect ratio', async () => {
        await expect(
            generateHeightChartImageWithContainer(
                previewEnvironment([avifResponse(900, 1600)]),
                async () => new Blob([new Uint8Array([1])]).stream(),
                {width: 1600, height: 3200},
                'height-chart',
            ),
        ).rejects.toThrow('Container height chart image dimensions must match the uploaded image scaled to 1600px')
    })
})

describe('generateNsfwBlurImage', () => {
    const preview = {bytes: createAvifBytes(100, 80), contentType: 'image/avif' as const, width: 100, height: 80}

    it('returns the AVIF blur image from the container', async () => {
        const bytes = createAvifBytes(100, 80)

        await expect(
            generateNsfwBlurImage(
                previewEnvironment([new Response(bytes, {headers: {'content-type': 'IMAGE/AVIF; charset=binary'}})]),
                preview,
            ),
        ).resolves.toEqual({
            bytes,
            contentType: 'image/avif',
        })
    })

    it('rejects use without a preview container binding', async () => {
        const env = {PREVIEW_PROCESSOR_TOKEN: 'test-token'} as Pick<Bindings, 'MYOC_DOCKER_SHARP_CONTAINER' | 'PREVIEW_PROCESSOR_TOKEN'>

        await expect(generateNsfwBlurImage(env, preview)).rejects.toThrow('Preview container binding is not configured.')
    })

    it.each([
        ['a failed response', new Response(createAvifBytes(100, 80), {status: 500, headers: {'content-type': 'image/avif'}})],
        ['a non-AVIF response', new Response(createAvifBytes(100, 80), {headers: {'content-type': 'image/webp'}})],
        ['a response without a content type', new Response(createAvifBytes(100, 80))],
    ])('rejects %s', async (_caseName, response) => {
        await expect(generateNsfwBlurImage(previewEnvironment([response]), preview, {maxAttempts: 1})).rejects.toThrow('Container blur')
    })

    it('rejects a blur with dimensions that do not match the preview', async () => {
        await expect(generateNsfwBlurImage(previewEnvironment([avifResponse(98, 80)]), preview)).rejects.toThrow(
            'Container blur dimensions must match the preview scaled to 960px wide',
        )
    })

    it.each([
        [
            'invalid AVIF bytes',
            new Response(new Uint8Array([1, 2, 3]), {headers: {'content-type': 'image/avif'}}),
            'Container blur returned an invalid AVIF image',
        ],
        [
            'too many bytes for its dimensions',
            new Response(paddedAvifBytes(1, 1, 5_000), {headers: {'content-type': 'image/avif'}}),
            'Container blur is too large for its dimensions',
        ],
    ])('rejects a blur with %s', async (_caseName, response, message) => {
        const onePixelPreview = {bytes: createAvifBytes(1, 1), contentType: 'image/avif' as const, width: 1, height: 1}
        await expect(generateNsfwBlurImage(previewEnvironment([response]), onePixelPreview)).rejects.toThrow(message)
    })
})

describe('mediaPreviewContainerIndex', () => {
    it('maps the same key to one stable configured container', () => {
        const first = mediaPreviewContainerIndex('media-1:sfw')

        expect(first).toBeGreaterThanOrEqual(4)
        expect(first).toBeLessThan(8)
        expect(mediaPreviewContainerIndex('media-1:sfw')).toBe(first)
    })
})

describe('container image recipes', () => {
    const source = () => Promise.resolve(new Blob([new Uint8Array([1])]).stream())

    it('requires a container binding for square and gallery recipes', async () => {
        const env = {PREVIEW_PROCESSOR_TOKEN: 'test-token'} as Pick<Bindings, 'MYOC_DOCKER_SHARP_CONTAINER' | 'PREVIEW_PROCESSOR_TOKEN'>

        await expect(generateSquareImageWithContainer(env, new Uint8Array([1]), 'square')).rejects.toThrow(
            'Image container binding is not configured.',
        )
        await expect(generateGalleryOutputsWithContainer(env, source, {width: 100, height: 80}, false, 'gallery')).rejects.toThrow(
            'Image container binding is not configured.',
        )
    })

    it('reports an animated gallery preview from the container header', async () => {
        const preview = createAvifBytes(100, 80)
        const response = combinedGalleryResponse(preview, new Uint8Array(), true)

        await expect(
            generateGalleryOutputsWithContainer(previewEnvironment([response]), source, {width: 100, height: 80}, false, 'gallery'),
        ).resolves.toMatchObject({preview: {animated: true, height: 80, width: 100}})
    })

    it('rejects a square container output with the wrong dimensions', async () => {
        await expect(
            generateSquareImageWithContainer(previewEnvironment([avifResponse(511, 512)]), new Uint8Array([1]), 'square'),
        ).rejects.toThrow('Container square image must be a 512x512 AVIF image')
    })

    it('rejects a square container output without a content type', async () => {
        const response = new Response(createAvifBytes(512, 512))

        await expect(generateSquareImageWithContainer(previewEnvironment([response]), new Uint8Array([1]), 'square')).rejects.toThrow(
            'Container square image returned an unexpected content type',
        )
    })

    it.each(['image/jpeg', 'image/png', 'image/webp', 'image/avif'] as const)(
        'forwards %s to the square recipe',
        async (sourceContentType) => {
            const fetch = vi.fn(async (_input?: RequestInfo | URL, init?: RequestInit) => {
                expect(new Headers(init?.headers).get('content-type')).toBe(sourceContentType)
                return avifResponse(512, 512)
            })

            await expect(
                generateSquareImageWithContainer(previewEnvironment([], fetch), new Uint8Array([1]), 'square', {
                    sourceContentType,
                }),
            ).resolves.toMatchObject({contentType: 'image/avif'})
        },
    )

    it.each([
        ['a failed response', new Response('failed', {status: 503}), false, 'Container gallery image failed with 503'],
        ['no preview length', new Response(createAvifBytes(100, 80)), false, 'Container gallery response is missing x-preview-length'],
        [
            'incorrect output lengths',
            new Response(createAvifBytes(100, 80), {headers: {'x-preview-length': '47'}}),
            false,
            'Container gallery output lengths are invalid',
        ],
        [
            'incorrect blur dimensions',
            combinedGalleryResponse(createAvifBytes(100, 80), createAvifBytes(99, 80)),
            true,
            'Container blur dimensions are invalid',
        ],
    ])('rejects gallery output with %s', async (_label, response, includeBlur, message) => {
        await expect(
            generateGalleryOutputsWithContainer(previewEnvironment([response]), source, {width: 100, height: 80}, includeBlur, 'gallery', {
                maxAttempts: 1,
            }),
        ).rejects.toThrow(message)
    })
})

describe('repairAvifColorWithContainer', () => {
    const source = createAvifBytes(3200, 1600)

    it('returns repaired bytes with the container color report', async () => {
        const response = new Response(source, {
            headers: {'content-type': 'image/avif', 'x-color-changed': 'true', 'x-color-reason': 'repaired'},
        })

        await expect(repairAvifColorWithContainer(previewEnvironment([response]), source, 'size-chart.avif')).resolves.toEqual({
            bytes: source,
            changed: true,
            reason: 'repaired',
        })
    })

    it.each([
        [400, 'Container AVIF color repair failed with 400'],
        [500, 'Container AVIF color repair failed with 500'],
    ])('rejects a %d response without retrying', async (status, message) => {
        const fetch = vi.fn(async () => new Response(null, {status}))

        await expect(
            repairAvifColorWithContainer(previewEnvironment([], fetch), source, 'size-chart.avif', {maxAttempts: 1}),
        ).rejects.toThrow(message)
        expect(fetch).toHaveBeenCalledOnce()
    })

    it('reports busy when every container is at capacity', async () => {
        const fetch = vi.fn(async () => new Response(null, {status: 429}))

        await expect(
            repairAvifColorWithContainer(previewEnvironment([], fetch), source, 'size-chart.avif', {maxAttempts: 1}),
        ).rejects.toThrow('Container AVIF color repair failed with 429')
        expect(fetch).toHaveBeenCalledTimes(8)
    })

    it.each([
        ['an unexpected content type', new Response(source, {headers: {'content-type': 'image/webp'}}), 'image/webp'],
        ['a missing content type', new Response(source), 'missing'],
    ])('rejects %s', async (_label, response, contentType) => {
        await expect(repairAvifColorWithContainer(previewEnvironment([response]), source, 'size-chart.avif')).rejects.toThrow(
            `Container AVIF color repair returned an unexpected content type (${contentType})`,
        )
    })

    it('rejects an empty image', async () => {
        const response = new Response(null, {headers: {'content-type': 'image/avif'}})

        await expect(repairAvifColorWithContainer(previewEnvironment([response]), source, 'size-chart.avif')).rejects.toThrow(
            'Container AVIF color repair returned an empty image',
        )
    })
})

describe('repairIconColorWithContainer', () => {
    it('forwards the request with and without options', async () => {
        const source = createAvifBytes(512, 512)
        const fetch = vi.fn(async () => new Response(source, {headers: {'content-type': 'image/avif', 'x-color-reason': 'repaired'}}))
        const env = previewEnvironment([], fetch)

        await expect(repairIconColorWithContainer(env, source, 'icon.avif')).resolves.toMatchObject({changed: false, reason: 'repaired'})
        await expect(repairIconColorWithContainer(env, source, 'icon.avif', {priority: 'background'})).resolves.toMatchObject({
            reason: 'repaired',
        })
        expect(fetch).toHaveBeenCalledTimes(2)
    })
})

function avifResponse(width: number, height: number): Response {
    return new Response(createAvifBytes(width, height), {headers: {'content-type': 'image/avif'}})
}

function paddedAvifBytes(width: number, height: number, byteLength: number): Uint8Array {
    const bytes = new Uint8Array(byteLength)
    bytes.set(createAvifBytes(width, height))
    return bytes
}

function combinedGalleryResponse(preview: Uint8Array, blur: Uint8Array, animated = false): Response {
    const bytes = new Uint8Array(preview.byteLength + blur.byteLength)
    bytes.set(preview)
    bytes.set(blur, preview.byteLength)
    return new Response(bytes, {
        headers: {
            'x-preview-length': String(preview.byteLength),
            'x-blur-length': String(blur.byteLength),
            ...(animated ? {'x-preview-animated': 'true'} : {}),
        },
    })
}

function previewEnvironment(
    responses: Response[],
    fetch = vi.fn(async () => {
        const response = responses.shift()

        if (!response) {
            throw new Error('No response configured')
        }

        return response
    }),
): Pick<Bindings, 'MYOC_DOCKER_SHARP_CONTAINER' | 'PREVIEW_PROCESSOR_TOKEN'> {
    return {
        MYOC_DOCKER_SHARP_CONTAINER: {
            idFromName: vi.fn(() => 'preview-container'),
            get: vi.fn(() => ({fetch})),
        } as unknown as Bindings['MYOC_DOCKER_SHARP_CONTAINER'],
        PREVIEW_PROCESSOR_TOKEN: 'test-token',
    }
}

function routedPreviewEnvironment(
    fetch: (containerName: string) => Promise<Response>,
): Pick<Bindings, 'MYOC_DOCKER_SHARP_CONTAINER' | 'PREVIEW_PROCESSOR_TOKEN'> {
    return {
        MYOC_DOCKER_SHARP_CONTAINER: {
            idFromName: vi.fn((name: string) => name),
            get: vi.fn((id: string) => ({fetch: async () => await fetch(id)})),
        } as unknown as Bindings['MYOC_DOCKER_SHARP_CONTAINER'],
        PREVIEW_PROCESSOR_TOKEN: 'test-token',
    }
}
