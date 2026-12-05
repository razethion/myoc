import {env} from 'cloudflare:workers'
import {RECENT_MEDIA_MAX_PAGE_SIZE, RECENT_MEDIA_PAGE_SIZE} from '@myoc/server/recentFeed'
import {getRecentMediaPage, InvalidRecentFeedCursorError} from '@myoc/server/recentFeedQuery'
import {getSessionCookieName} from '@myoc/server/session'
import {z} from 'zod'
import {readCurrentUser} from '../../../lib/server/currentUser'
import {jsonError, jsonResponse} from '../../../lib/server/json'
import {resolveRecentMediaSettings} from '../../../lib/server/recentMediaSettings'
import type {RequestHandler} from './$types'

const RecentMediaQuerySchema = z.object({
    cursor: z.string().max(512).optional(),
    limit: z.coerce.number().int().min(1).max(RECENT_MEDIA_MAX_PAGE_SIZE).default(RECENT_MEDIA_PAGE_SIZE),
    nsfw: z.enum(['true', 'false']).optional(),
    unapproved: z.enum(['true', 'false']).optional(),
})

export const GET: RequestHandler = async ({cookies, request, url}) => {
    const query = RecentMediaQuerySchema.safeParse(Object.fromEntries(url.searchParams))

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
        const page = await getRecentMediaPage(env, {
            cursor: query.data.cursor,
            limit: query.data.limit,
            showNsfw: settings.showNsfw,
            showUnapproved: settings.showUnapproved,
        })

        return jsonResponse(page)
    } catch (error) {
        if (error instanceof InvalidRecentFeedCursorError) {
            return jsonError(error.message, 400)
        }

        throw error
    }
}
