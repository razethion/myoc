import type {Context} from 'hono'
import type {Bindings} from './apiBindings'
import {applyRateLimit, rateLimitedResponse, rateLimitKey} from './rateLimit'

export const IMAGE_UPLOAD_RETRY_AFTER_SECONDS = 60

export async function enforceImageUploadRateLimits(c: Context<{Bindings: Bindings}>, userId: string): Promise<Response | null> {
    const ipAddress = c.req.header('cf-connecting-ip') ?? 'unknown'
    const network = await applyRateLimit(c.env.IMAGE_UPLOAD_NETWORK_RATE_LIMITER, await rateLimitKey('network', ipAddress))

    if (!network.success) {
        return rateLimitedResponse(c, IMAGE_UPLOAD_RETRY_AFTER_SECONDS)
    }

    const account = await applyRateLimit(c.env.IMAGE_UPLOAD_ACCOUNT_RATE_LIMITER, await rateLimitKey('account', userId))
    return account.success ? null : rateLimitedResponse(c, IMAGE_UPLOAD_RETRY_AFTER_SECONDS)
}
