const INTERNAL_SERVICE_HOST = 'myoc-backend'

export function isInternalServiceRequest(request: Request): boolean {
    try {
        return new URL(request.url).hostname === INTERNAL_SERVICE_HOST
    } catch {
        return false
    }
}

export async function checkRateLimit(limiter: RateLimit | undefined, key: string): Promise<'ok' | 'limited' | 'unavailable'> {
    if (!limiter) {
        return 'unavailable'
    }

    const result = await limiter.limit({key})
    return result.success ? 'ok' : 'limited'
}

export async function checkInternalRateLimit(
    env: {IMAGE_PROCESSING_INTERNAL_RATE_LIMITER?: RateLimit},
    key: string,
): Promise<'ok' | 'limited' | 'unavailable'> {
    return await checkRateLimit(env.IMAGE_PROCESSING_INTERNAL_RATE_LIMITER, key)
}
