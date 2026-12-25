import {env} from 'cloudflare:workers'
import {getCharacterSettingsData} from '@myoc/server/characterStudioData'
import {error, redirect} from '@sveltejs/kit'
import {readCurrentUser} from '../../../lib/server/currentUser'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = async ({cookies, params, url}) => {
    const db = env.DB

    if (!db) {
        error(503, 'The character service is unavailable.')
    }

    const currentUser = await readCurrentUser(cookies, url.protocol === 'https:')

    if (!currentUser) {
        redirect(302, '/login')
    }

    const data = await getCharacterSettingsData(db, currentUser.id, params.characterId, env.MEDIA_PUBLIC_BASE_URL)

    if (!data) {
        error(404, 'That character does not exist or you do not have access to edit it.')
    }

    return {
        ...data,
        csrfToken: currentUser.csrfToken,
        mediaBaseUrl: env.MEDIA_PUBLIC_BASE_URL,
        username: currentUser.username,
    }
}
