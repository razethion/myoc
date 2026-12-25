import {env} from 'cloudflare:workers'
import {getCharacterStudioData} from '@myoc/server/characterStudioData'
import {error, redirect} from '@sveltejs/kit'
import {readCurrentUser} from '../../lib/server/currentUser'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = async ({cookies, url}) => {
    const db = env.DB

    if (!db) {
        error(503, 'The character service is unavailable.')
    }

    const currentUser = await readCurrentUser(cookies, url.protocol === 'https:')

    if (!currentUser) {
        redirect(302, '/login')
    }

    return {
        ...(await getCharacterStudioData(db, currentUser.id, env.MEDIA_PUBLIC_BASE_URL)),
        csrfToken: currentUser.csrfToken,
    }
}
