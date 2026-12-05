import {type CurrentUser, getSessionCookieName, readSession, sessionCookieOptions} from '@myoc/server/session'
import type {Context} from 'hono'
import {getCookie, setCookie} from 'hono/cookie'
import type {Bindings} from '../../types/bindings'

export {
    type CurrentUser,
    canModerateImages,
    createCsrfToken,
    createSession,
    deleteSession,
    getSessionCookieName,
    hasRecentAuthentication,
    isAdminUser,
    isValidCsrfToken,
    isValidCsrfTokenValue,
    revokeOtherSessionsStatement,
    SESSION_STILL_ACTIVE,
    toPublicUser,
    toSqlTimestamp,
    type UserRecord,
} from '@myoc/server/session'

const currentUserByRequest = new WeakMap<object, Promise<CurrentUser | null>>()

export async function getCurrentUser(c: Context<{Bindings: Bindings}>): Promise<CurrentUser | null> {
    const cached = currentUserByRequest.get(c)

    if (cached) {
        return await cached
    }

    const pending = readSession(c.env.DB, getCookie(c, getSessionCookieName()), (token) => setSessionCookie(c, token))
    currentUserByRequest.set(c, pending)

    try {
        return await pending
    } catch (error) {
        currentUserByRequest.delete(c)
        throw error
    }
}

export function setSessionCookie(c: Context<{Bindings: Bindings}>, sessionToken: string): void {
    setCookie(c, getSessionCookieName(), sessionToken, sessionCookieOptions(new URL(c.req.url).protocol === 'https:'))
}

export function clearSessionCookie(c: Context<{Bindings: Bindings}>): void {
    setCookie(c, getSessionCookieName(), '', {...sessionCookieOptions(new URL(c.req.url).protocol === 'https:'), maxAge: 0})
}

export function normalizeCredential(value: unknown): string | null {
    if (typeof value !== 'string') {
        return null
    }

    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}
