import type {Bindings as ApiBindings} from '@myoc/server/api/apiBindings'
import {vi} from 'vitest'

export function createMockRateLimit(success = true): RateLimit {
    return {
        limit: vi.fn(async () => ({success})),
    }
}

export function createAllowingAuthRateLimits(): Pick<
    Env,
    | 'AUTH_NETWORK_RATE_LIMITER'
    | 'AUTH_IDENTITY_BURST_RATE_LIMITER'
    | 'AUTH_IDENTITY_SUSTAINED_RATE_LIMITER'
    | 'AUTH_CHALLENGE_RATE_LIMITER'
> {
    return {
        AUTH_NETWORK_RATE_LIMITER: createMockRateLimit(),
        AUTH_IDENTITY_BURST_RATE_LIMITER: createMockRateLimit(),
        AUTH_IDENTITY_SUSTAINED_RATE_LIMITER: createMockRateLimit(),
        AUTH_CHALLENGE_RATE_LIMITER: createMockRateLimit(),
    }
}

export function createAllowingImageUploadRateLimits(): Pick<
    ApiBindings,
    'IMAGE_UPLOAD_NETWORK_RATE_LIMITER' | 'IMAGE_UPLOAD_ACCOUNT_RATE_LIMITER'
> {
    return {
        IMAGE_UPLOAD_NETWORK_RATE_LIMITER: createMockRateLimit(),
        IMAGE_UPLOAD_ACCOUNT_RATE_LIMITER: createMockRateLimit(),
    }
}
