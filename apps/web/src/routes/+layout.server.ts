import {env} from 'cloudflare:workers'
import {createNavbarData} from '@myoc/server/navbar'
import {getSessionCookieName, readSession, sessionCookieOptions} from '@myoc/server/session'
import type {LayoutServerLoad} from './$types'

export const load: LayoutServerLoad = async ({cookies, request, setHeaders}) => {
    const name = getSessionCookieName()
    const viewer = await readSession(env.DB, cookies.get(name), (token) => {
        cookies.set(name, token, sessionCookieOptions(new URL(request.url).protocol === 'https:'))
    })

    setHeaders({'cache-control': 'private, no-store'})
    return {navbar: createNavbarData(viewer, env.MEDIA_PUBLIC_BASE_URL)}
}
