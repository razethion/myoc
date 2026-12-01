import {env} from 'cloudflare:workers'
import {createNavbarData} from '@myoc/server/navbar'
import {getSessionCookieName, readSession, sessionCookieOptions} from '@myoc/server/session'
import type {LayoutServerLoad} from './$types'

export const load: LayoutServerLoad = async ({cookies, request, setHeaders}) => {
    const db = env.DB
    const name = getSessionCookieName()
    // The preview workflow on master may deploy this Worker before it supplies the D1 binding.
    const viewer = db
        ? await readSession(db, cookies.get(name), (token) => {
              cookies.set(name, token, sessionCookieOptions(new URL(request.url).protocol === 'https:'))
          })
        : null

    setHeaders({'cache-control': 'private, no-store'})
    return {navbar: createNavbarData(viewer, env.MEDIA_PUBLIC_BASE_URL)}
}
