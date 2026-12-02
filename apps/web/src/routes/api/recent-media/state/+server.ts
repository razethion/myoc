import {env} from 'cloudflare:workers'
import {getRecentMediaState, InvalidRecentFeedCursorError} from '@myoc/server/recentFeedQuery'
import {getSessionCookieName} from '@myoc/server/session'
import {z} from 'zod'
import {readCurrentUser} from '../../../../lib/server/currentUser'
import {jsonError, jsonResponse} from '../../../../lib/server/json'
import {resolveRecentMediaSettings} from '../../../../lib/server/recentMediaSettings'
import type {RequestHandler} from './$types'

const RecentMediaStateQuerySchema = z.object({
    cursor: z.string().max(512).optional(),
    nsfw: z.enum(['true', 'false']).optional(),
    unapproved: z.enum(['true', 'false']).optional(),
})

export const GET: RequestHandler = async ({cookies, request, url}) => {
    const query = RecentMediaStateQuerySchema.safeParse(Object.fromEntries(url.searchParams))

    if (!query.success) {
        return jsonError('Recent media query is invalid', 400)
    }

    if (!env.DB) {
        return jsonError('The recent media service is unavailable.', 503)
    }

    const secure = new URL(request.url).protocol === 'https:'
    const settings = await resolveRecentMediaSettings(
        query.data,
        () => readCurrentUser(cookies, secure),
        Boolean(cookies.get(getSessionCookieName())),
    )

    try {
        const state = await getRecentMediaState(env, {
            cursor: query.data.cursor,
            showNsfw: settings.showNsfw,
            showUnapproved: settings.showUnapproved,
        })

        return jsonResponse(state, {headers: {'Cache-Control': 'no-store'}})
    } catch (error) {
        if (error instanceof InvalidRecentFeedCursorError) {
            return jsonError(error.message, 400)
        }

        throw error
    }
}
