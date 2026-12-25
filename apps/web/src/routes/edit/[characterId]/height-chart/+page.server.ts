import {env} from 'cloudflare:workers'
import {getCharacterHeightChartEditorCharacter} from '@myoc/server/characterStudioData'
import {error, redirect} from '@sveltejs/kit'
import {readCurrentUser} from '../../../../lib/server/currentUser'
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

    const character = await getCharacterHeightChartEditorCharacter(db, currentUser.id, params.characterId, env.MEDIA_PUBLIC_BASE_URL)

    if (!character) {
        error(404, 'That character does not exist or you do not have access to edit it.')
    }

    return {
        character,
        csrfToken: currentUser.csrfToken,
        mediaBaseUrl: env.MEDIA_PUBLIC_BASE_URL,
    }
}
