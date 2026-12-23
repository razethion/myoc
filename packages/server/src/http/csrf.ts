import {isValidCsrfToken} from '../session'
import {type RequestBodyLike, readFormDataUpTo} from './requestBody'

const CSRF_FORM_MAX_BYTES = 64 * 1024
const CSRF_MULTIPART_MAX_BYTES = 4 * 1024 * 1024

export async function hasValidCsrfForRequest(sessionToken: string, request: Request): Promise<boolean> {
    const csrfToken = await readCsrfToken(request)

    return await isValidCsrfToken(sessionToken, csrfToken)
}

async function readCsrfToken(request: Request): Promise<string | null> {
    const headerToken = request.headers.get('x-csrf-token')

    if (headerToken) {
        return headerToken
    }

    const contentType = request.headers.get('content-type') ?? ''

    if (contentType.includes('multipart/form-data')) {
        return await readFormToken(request.clone(), CSRF_MULTIPART_MAX_BYTES)
    }

    if (!contentType.includes('application/x-www-form-urlencoded')) {
        return null
    }

    return await readFormToken(request.clone(), CSRF_FORM_MAX_BYTES)
}

async function readFormToken(request: RequestBodyLike, maxBytes: number): Promise<string | null> {
    try {
        const form = await readFormDataUpTo(request, maxBytes)
        const token = form?.get('csrfToken')

        return typeof token === 'string' ? token : null
    } catch {
        return null
    }
}
