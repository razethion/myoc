import {env} from 'cloudflare:workers'
import {NON_HTML_CONTENT_SECURITY_POLICY} from '@myoc/server/securityHeaders'
import {sizeChartCharactersByIdResponse} from '@myoc/server/sizeChart'
import type {RequestHandler} from './$types'

export const GET: RequestHandler = async ({url}) => {
    const response = await sizeChartCharactersByIdResponse(env.DB, env.MEDIA_PUBLIC_BASE_URL, url.searchParams)
    response.headers.set('Content-Security-Policy', NON_HTML_CONTENT_SECURITY_POLICY)
    return response
}
