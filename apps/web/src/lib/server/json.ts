import {NON_HTML_CONTENT_SECURITY_POLICY} from '@myoc/server/securityHeaders'

export function jsonResponse(data: unknown, init: ResponseInit = {}): Response {
    const headers = new Headers(init.headers)
    headers.set('Content-Type', 'application/json; charset=UTF-8')
    headers.set('Content-Security-Policy', NON_HTML_CONTENT_SECURITY_POLICY)

    return new Response(JSON.stringify(data), {...init, headers})
}

export function jsonError(message: string, status: number): Response {
    return jsonResponse({error: message}, {status})
}
