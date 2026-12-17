import type {ServerBindings} from './bindings'
import {NON_HTML_CONTENT_SECURITY_POLICY} from './securityHeaders'
import {type CurrentUser, getSessionCookieName, readSession, sessionCookieOptions} from './session'

export type RouteHandler = (c: RouteContext) => Promise<Response>

export type RouteContext = {
    env: ServerBindings
    req: {
        raw: Request
        param(name: string): string | undefined
        query(name: string): string | undefined
        header(name: string): string | undefined
        readonly path: string
    }
    body(data: BodyInit | null, status?: number, headers?: HeadersInit | Record<string, string>): Response
    header(name: string, value: string, options?: {append?: boolean}): void
    json(body: unknown, status?: number): Response
    currentUser(): Promise<CurrentUser | null>
}

type RouteEntry = {
    method: string
    pattern: string[]
    handler: RouteHandler
}

export class RouteTable {
    private readonly routes: RouteEntry[] = []

    post(pattern: string, handler: RouteHandler): this {
        this.add('POST', pattern, handler)
        return this
    }

    put(pattern: string, handler: RouteHandler): this {
        this.add('PUT', pattern, handler)
        return this
    }

    patch(pattern: string, handler: RouteHandler): this {
        this.add('PATCH', pattern, handler)
        return this
    }

    delete(pattern: string, handler: RouteHandler): this {
        this.add('DELETE', pattern, handler)
        return this
    }

    get(pattern: string, handler: RouteHandler): this {
        this.add('GET', pattern, handler)
        return this
    }

    dispatch(
        method: string,
        pathname: string,
        contextFactory: (params: Record<string, string>, path: string) => RouteContext,
    ): Promise<Response> | null {
        const normalizedMethod = method.toUpperCase()
        const handlerMethod = normalizedMethod === 'HEAD' ? 'GET' : normalizedMethod
        const segments = pathname.split('/').filter(Boolean).map(decodeSegment)

        for (const route of this.routes) {
            if (route.method !== handlerMethod) {
                continue
            }

            const params = matchRoute(route.pattern, segments)

            if (!params) {
                continue
            }

            const responsePromise = route.handler(contextFactory(params, pathname))

            if (normalizedMethod === 'HEAD') {
                return responsePromise.then(
                    (response) => new Response(null, {headers: response.headers, status: response.status, statusText: response.statusText}),
                )
            }

            return responsePromise
        }

        return null
    }

    private add(method: string, pattern: string, handler: RouteHandler): void {
        this.routes.push({
            method,
            pattern: pattern.split('/').filter(Boolean),
            handler,
        })
    }
}

export type CookieStore = {
    get(name: string): string | undefined
    set(name: string, value: string, options: ReturnType<typeof sessionCookieOptions>): void
}

export type RouteContextOptions = {
    cookies?: CookieStore
}

export function createRouteContext(
    request: Request,
    env: ServerBindings,
    params: Record<string, string>,
    path: string,
    options: RouteContextOptions = {},
): RouteContext {
    const url = new URL(request.url)
    const pendingHeaders = new Headers()
    const setCookies: string[] = []
    let currentUserPromise: Promise<CurrentUser | null> | null = null

    const cookies = options.cookies
    const secure = url.protocol === 'https:'

    const context: RouteContext = {
        env,
        req: {
            raw: request,
            param(name) {
                return Object.hasOwn(params, name) ? params[name] : undefined
            },
            query(name) {
                return url.searchParams.get(name) ?? undefined
            },
            header(name) {
                return request.headers.get(name) ?? undefined
            },
            get path() {
                return path
            },
        },
        body(data, status = 200, headersInit) {
            const headers = mergeHeaders(pendingHeaders, headersInit)
            headers.set('Content-Security-Policy', NON_HTML_CONTENT_SECURITY_POLICY)
            appendSetCookies(headers, setCookies)
            return new Response(data, {status, headers})
        },
        header(name, value, headerOptions) {
            if (headerOptions?.append) {
                pendingHeaders.append(name, value)
            } else {
                pendingHeaders.set(name, value)
            }
        },
        json(body, status = 200) {
            const headers = mergeHeaders(pendingHeaders)
            headers.set('Content-Type', 'application/json; charset=UTF-8')
            headers.set('Content-Security-Policy', NON_HTML_CONTENT_SECURITY_POLICY)
            appendSetCookies(headers, setCookies)
            return new Response(JSON.stringify(body), {status, headers})
        },
        currentUser() {
            if (currentUserPromise) {
                return currentUserPromise
            }

            const sessionName = getSessionCookieName()
            const token = cookies?.get(sessionName) ?? readCookie(request.headers.get('cookie'), sessionName)
            const db = env.DB

            currentUserPromise = readSession(db, token, (refreshedToken) => {
                const cookieOptions = sessionCookieOptions(secure)

                if (cookies) {
                    cookies.set(sessionName, refreshedToken, cookieOptions)
                    return
                }

                setCookies.push(formatSetCookie(sessionName, refreshedToken, cookieOptions))
            })

            return currentUserPromise
        },
    }

    return context
}

export async function getCurrentUser(c: RouteContext): Promise<CurrentUser | null> {
    return await c.currentUser()
}

export async function dispatchRouteTable(
    table: RouteTable,
    request: Request,
    env: ServerBindings,
    options: RouteContextOptions & {path?: string; contextPath?: string} = {},
): Promise<Response | null> {
    const matchPath = options.path ?? new URL(request.url).pathname
    const contextPath = options.contextPath ?? new URL(request.url).pathname

    return await table.dispatch(request.method, matchPath, (params) => createRouteContext(request, env, params, contextPath, options))
}

function matchRoute(pattern: string[], segments: string[]): Record<string, string> | null {
    if (pattern.length !== segments.length) {
        return null
    }

    const params: Record<string, string> = {}

    for (let index = 0; index < pattern.length; index += 1) {
        const expected = pattern[index] as string
        const actual = segments[index] as string

        if (expected.startsWith(':')) {
            if (!actual) {
                return null
            }

            params[expected.slice(1)] = actual
            continue
        }

        if (expected !== actual) {
            return null
        }
    }

    return params
}

function decodeSegment(segment: string): string {
    try {
        return decodeURIComponent(segment)
    } catch {
        return segment
    }
}

function mergeHeaders(base: Headers, extra?: HeadersInit | Record<string, string>): Headers {
    const headers = new Headers(base)

    if (extra instanceof Headers) {
        for (const [name, value] of extra) {
            headers.append(name, value)
        }
        return headers
    }

    if (Array.isArray(extra)) {
        for (const [name, value] of extra) {
            headers.append(name, value)
        }
        return headers
    }

    if (extra) {
        for (const [name, value] of Object.entries(extra)) {
            headers.set(name, value)
        }
    }

    return headers
}

function appendSetCookies(headers: Headers, setCookies: string[]): void {
    for (const cookie of setCookies) {
        headers.append('Set-Cookie', cookie)
    }
}

function readCookie(header: string | null, name: string): string | undefined {
    if (!header) {
        return undefined
    }

    for (const part of header.split(';')) {
        const separator = part.indexOf('=')

        if (separator < 0) {
            continue
        }

        if (part.slice(0, separator).trim() === name) {
            return part.slice(separator + 1).trim()
        }
    }

    return undefined
}

function formatSetCookie(name: string, value: string, options: ReturnType<typeof sessionCookieOptions>): string {
    const parts = [`${name}=${value}`]

    if (options.maxAge !== undefined) {
        parts.push(`Max-Age=${options.maxAge}`)
    }

    if (options.path) {
        parts.push(`Path=${options.path}`)
    }

    if (options.httpOnly) {
        parts.push('HttpOnly')
    }

    if (options.sameSite) {
        parts.push(`SameSite=${options.sameSite}`)
    }

    if (options.secure) {
        parts.push('Secure')
    }

    return parts.join('; ')
}
