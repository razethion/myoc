import {env} from 'cloudflare:workers'
import type {ApiBindings, ApiContext} from '@myoc/server/api/types'
import {hasValidCsrfForRequest} from '@myoc/server/http/csrf'
import {jsonError} from '@myoc/server/http/json'
import {type CurrentUser, getSessionCookieName} from '@myoc/server/session'
import type {Cookies} from '@sveltejs/kit'
import {readCurrentUser} from './currentUser'

type ApiRequestEvent = {
    cookies: Cookies
    params: Record<string, string | undefined>
    request: Request
    url: URL
}

type ApiHandler = (context: ApiContext) => Promise<Response> | Response

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

export function handleApi(handler: ApiHandler): (event: ApiRequestEvent) => Promise<Response> {
    return async (event) => {
        const url = event.url ?? new URL(event.request.url)

        if (UNSAFE_METHODS.has(event.request.method)) {
            const sessionToken = event.cookies.get(getSessionCookieName())

            if (sessionToken && !(await hasValidCsrfForRequest(sessionToken, event.request))) {
                return jsonError('Invalid CSRF token', 403, {Vary: 'Origin, Sec-Fetch-Site'})
            }
        }

        let currentUserPromise: Promise<CurrentUser | null> | undefined
        const context: ApiContext = {
            env: env as unknown as ApiBindings,
            request: event.request,
            url,
            params: event.params,
            param: (name) => event.params[name] ?? '',
            query: (name) => url.searchParams.get(name),
            header: (name) => event.request.headers.get(name),
            getCurrentUser: () => {
                currentUserPromise ??= readCurrentUser(event.cookies, url.protocol === 'https:')
                return currentUserPromise
            },
        }

        return await handler(context)
    }
}
