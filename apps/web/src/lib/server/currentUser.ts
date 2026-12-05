import {env} from 'cloudflare:workers'
import {type CurrentUser, getSessionCookieName, readSession, sessionCookieOptions} from '@myoc/server/session'
import type {Cookies} from '@sveltejs/kit'

export async function readCurrentUser(cookies: Cookies, secure: boolean): Promise<CurrentUser | null> {
    const db = env.DB

    if (!db) {
        return null
    }

    const name = getSessionCookieName()

    return await readSession(db, cookies.get(name), (token) => {
        cookies.set(name, token, sessionCookieOptions(secure))
    })
}
