import {env} from 'cloudflare:workers'
import {paginatedSearchResponse} from '@myoc/server/search'
import {NON_HTML_CONTENT_SECURITY_POLICY} from '@myoc/server/securityHeaders'
import type {RequestHandler} from './$types'

export const GET: RequestHandler = async ({url}) => {
    const response = await paginatedSearchResponse(env.DB, env.MEDIA_PUBLIC_BASE_URL, url.searchParams)
    response.headers.set('Content-Security-Policy', NON_HTML_CONTENT_SECURITY_POLICY)
    return response
}
