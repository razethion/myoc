import {jsonError} from './json'

export const RATE_LIMIT_ERROR = 'Too many requests. Try again later.'

export type RateLimitOutcome = {success: boolean}

export async function applyRateLimit(binding: RateLimit | undefined, key: string): Promise<RateLimitOutcome> {
    if (!binding) {
        console.error('Required rate-limit binding is missing')
        return {success: false}
    }

    return await binding.limit({key})
}

export async function rateLimitKey(category: string, value: string): Promise<string> {
    const bytes = new TextEncoder().encode(`${category}:${value}`)
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function rateLimitedResponse(retryAfterSeconds: number): Response {
    return jsonError(RATE_LIMIT_ERROR, 429, {'Retry-After': String(retryAfterSeconds)})
}
