import {env} from 'cloudflare:workers'
import {getRecentMediaPage} from '@myoc/server/recentFeedQuery'
import {error} from '@sveltejs/kit'
import {readCurrentUser} from '../../lib/server/currentUser'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = async ({cookies, request}) => {
    const secure = new URL(request.url).protocol === 'https:'
    const viewer = await readCurrentUser(cookies, secure)
    const showNsfw = Boolean(viewer?.displayNsfwMedia)
    const showUnapproved = viewer?.showUnapprovedMedia !== false

    if (!env.DB) {
        error(503, 'Gallery is currently unavailable')
    }

    try {
        const page = await getRecentMediaPage(env, {showNsfw, showUnapproved})

        return {
            csrfToken: viewer?.csrfToken ?? null,
            page,
            showNsfw,
            showUnapproved,
            signedIn: Boolean(viewer),
        }
    } catch (cause) {
        console.error('Unable to load the recent gallery', {cause})
        error(503, 'Gallery is currently unavailable')
    }
}
