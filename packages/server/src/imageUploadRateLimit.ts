import type {ServerBindings} from './bindings'
import type {RouteContext} from './routeContext'

export const IMAGE_UPLOAD_RETRY_AFTER_SECONDS = 60
const RATE_LIMIT_ERROR = 'Too many requests. Try again later.'

export async function enforceImageUploadRateLimits(c: RouteContext, userId: string): Promise<Response | null> {
    const ipAddress = c.req.header('cf-connecting-ip') ?? 'unknown'
    const network = await applyRateLimit(c.env.IMAGE_UPLOAD_NETWORK_RATE_LIMITER, await rateLimitKey('network', ipAddress))

    if (!network.success) {
        return rateLimitedResponse(c)
    }

    const account = await applyRateLimit(c.env.IMAGE_UPLOAD_ACCOUNT_RATE_LIMITER, await rateLimitKey('account', userId))
    return account.success ? null : rateLimitedResponse(c)
}

async function applyRateLimit(binding: ServerBindings['IMAGE_UPLOAD_NETWORK_RATE_LIMITER'], key: string): Promise<{success: boolean}> {
    if (!binding) {
        console.error('Required rate-limit binding is missing')
        return {success: false}
    }

    return await binding.limit({key})
}

async function rateLimitKey(category: string, value: string): Promise<string> {
    const bytes = new TextEncoder().encode(`${category}:${value}`)
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function rateLimitedResponse(c: RouteContext): Response {
    c.header('Retry-After', String(IMAGE_UPLOAD_RETRY_AFTER_SECONDS))
    return c.json({error: RATE_LIMIT_ERROR}, 429)
}
