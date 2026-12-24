const INTERNAL_SERVICE_HOST = 'myoc-backend'

export function isInternalServiceRequest(request: Request): boolean {
    try {
        return new URL(request.url).hostname === INTERNAL_SERVICE_HOST
    } catch {
        return false
    }
}

export async function checkInternalRateLimit(
    env: {IMAGE_PROCESSING_INTERNAL_RATE_LIMITER?: RateLimit},
    key: string,
): Promise<'ok' | 'limited' | 'unavailable'> {
    const limiter = env.IMAGE_PROCESSING_INTERNAL_RATE_LIMITER

    if (!limiter) {
        return 'unavailable'
    }

    const result = await limiter.limit({key})
    return result.success ? 'ok' : 'limited'
}
