import {env} from 'cloudflare:workers'
import {getSessionCookieName, isValidCsrfToken} from '@myoc/server/session'
import {z} from 'zod'
import {readCurrentUser} from '../../../../../lib/server/currentUser'
import {jsonError, jsonResponse} from '../../../../../lib/server/json'
import type {RequestHandler} from './$types'

const STANDARD_JSON_REQUEST_MAX_BYTES = 1024 * 1024

const RecentMediaPreferenceRequestSchema = z
    .object({
        showUnapproved: z.boolean(),
    })
    .strict()

export const POST: RequestHandler = async ({cookies, request}) => {
    const sessionToken = cookies.get(getSessionCookieName())

    if (sessionToken && !(await isValidCsrfToken(sessionToken, request.headers.get('x-csrf-token')))) {
        return jsonError('Invalid CSRF token', 403)
    }

    const currentUser = await readCurrentUser(cookies, new URL(request.url).protocol === 'https:')

    if (!currentUser) {
        return jsonError('Authentication required', 401)
    }

    const text = await request.text()

    if (text.length > STANDARD_JSON_REQUEST_MAX_BYTES) {
        return jsonError('Request body is too large', 413)
    }

    let body: unknown = null

    try {
        body = JSON.parse(text) as unknown
    } catch {
        body = null
    }

    const parsed = RecentMediaPreferenceRequestSchema.safeParse(body)

    if (!parsed.success) {
        return jsonError('Recent media preference is invalid', 400)
    }

    await env.DB?.prepare('UPDATE users SET show_unapproved_media = ? WHERE id = ?')
        .bind(parsed.data.showUnapproved ? 1 : 0, currentUser.id)
        .run()

    return jsonResponse({
        ok: true,
        showUnapproved: parsed.data.showUnapproved,
    })
}
