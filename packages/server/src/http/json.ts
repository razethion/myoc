import type {ZodType} from 'zod'
import {NON_HTML_CONTENT_SECURITY_POLICY} from '../securityHeaders'

type JsonStatus = number

function jsonHeaders(init?: HeadersInit): Headers {
    const headers = new Headers(init)
    headers.set('Content-Type', 'application/json; charset=UTF-8')
    headers.set('Content-Security-Policy', NON_HTML_CONTENT_SECURITY_POLICY)
    return headers
}

export function json(body: unknown, status: JsonStatus = 200, init?: HeadersInit): Response {
    return new Response(JSON.stringify(body), {headers: jsonHeaders(init), status})
}

export function jsonResponse<TSchema extends ZodType>(
    schema: TSchema,
    body: unknown,
    status: JsonStatus = 200,
    init?: HeadersInit,
): Response {
    const parsed = schema.parse(body)

    return json(parsed, status, init)
}

export function jsonError(message: string, status: number, init?: HeadersInit): Response {
    return json({error: message}, status, init)
}

export function noContent(): Response {
    return new Response(null, {headers: {'Content-Security-Policy': NON_HTML_CONTENT_SECURITY_POLICY}, status: 204})
}
