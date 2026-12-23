import type {ApiContext} from '../api/types'
import {applyRateLimit, rateLimitedResponse, rateLimitKey} from '../http/rateLimit'

export const IMAGE_UPLOAD_RETRY_AFTER_SECONDS = 60

export async function enforceImageUploadRateLimits(c: ApiContext, userId: string): Promise<Response | null> {
    const ipAddress = c.header('cf-connecting-ip') ?? 'unknown'
    const network = await applyRateLimit(c.env.IMAGE_UPLOAD_NETWORK_RATE_LIMITER, await rateLimitKey('network', ipAddress))

    if (!network.success) {
        return rateLimitedResponse(IMAGE_UPLOAD_RETRY_AFTER_SECONDS)
    }

    const account = await applyRateLimit(c.env.IMAGE_UPLOAD_ACCOUNT_RATE_LIMITER, await rateLimitKey('account', userId))
    return account.success ? null : rateLimitedResponse(IMAGE_UPLOAD_RETRY_AFTER_SECONDS)
}
