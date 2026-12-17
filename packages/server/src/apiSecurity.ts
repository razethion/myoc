import {readFormDataUpTo} from './requestBody'
import {NON_HTML_CONTENT_SECURITY_POLICY} from './securityHeaders'
import {getSessionCookieName, isValidCsrfToken} from './session'

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const CSRF_FORM_MAX_BYTES = 64 * 1024
const CSRF_MULTIPART_MAX_BYTES = 4 * 1024 * 1024

type CookieReader = {
    get(name: string): string | undefined
}

export async function enforceApiCsrf(request: Request, cookies?: CookieReader): Promise<Response | null> {
    if (!UNSAFE_METHODS.has(request.method.toUpperCase())) {
        return null
    }

    const sessionName = getSessionCookieName()
    const sessionToken = cookies?.get(sessionName) ?? readCookie(request.headers.get('cookie'), sessionName)

    if (!sessionToken) {
        return null
    }

    const csrfToken = await getCsrfToken(request)

    if (await isValidCsrfToken(sessionToken, csrfToken)) {
        return null
    }

    const headers = new Headers({
        'Content-Security-Policy': NON_HTML_CONTENT_SECURITY_POLICY,
        'Content-Type': 'application/json; charset=UTF-8',
        Vary: 'Origin, Sec-Fetch-Site',
    })

    return new Response(JSON.stringify({error: 'Invalid CSRF token'}), {headers, status: 403})
}

async function getCsrfToken(request: Request): Promise<string | null> {
    const headerToken = request.headers.get('x-csrf-token')

    if (headerToken) {
        return headerToken
    }

    const contentType = request.headers.get('content-type') ?? ''

    if (contentType.includes('multipart/form-data')) {
        return await readFormToken(request.clone() as unknown as Request, CSRF_MULTIPART_MAX_BYTES)
    }

    if (!contentType.includes('application/x-www-form-urlencoded')) {
        return null
    }

    return await readFormToken(request.clone() as unknown as Request, CSRF_FORM_MAX_BYTES)
}

async function readFormToken(request: Request, maxBytes: number): Promise<string | null> {
    try {
        const form = await readFormDataUpTo(request, maxBytes)
        const token = form?.get('csrfToken')
        return typeof token === 'string' ? token : null
    } catch {
        return null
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
