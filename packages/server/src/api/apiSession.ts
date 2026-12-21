import type {Context} from 'hono'
import {getCookie, setCookie} from 'hono/cookie'
import {type CurrentUser, getSessionCookieName, readSession, sessionCookieOptions} from '../session'
import type {Bindings} from './apiBindings'

const currentUserByRequest = new WeakMap<object, Promise<CurrentUser | null>>()

export async function getCurrentUser<E extends Pick<Bindings, 'DB'>>(c: Context<{Bindings: E}>): Promise<CurrentUser | null> {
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

export function setSessionCookie<E extends Pick<Bindings, 'DB'>>(c: Context<{Bindings: E}>, sessionToken: string): void {
    setCookie(c, getSessionCookieName(), sessionToken, sessionCookieOptions(new URL(c.req.url).protocol === 'https:'))
}
