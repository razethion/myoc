import {env} from 'cloudflare:workers'
import {
    getCharacterHeightChartEditorCharacter,
    HEIGHT_CHART_DIRECT_UPLOAD_FILE_MAX_BYTES,
    HEIGHT_CHART_MAX_IMAGE_FILE_BYTES,
    HEIGHT_CHART_UPLOAD_CHUNK_SIZE,
} from '@myoc/server/characterEditors'
import {error, redirect} from '@sveltejs/kit'
import {readCurrentUser} from '../../../../lib/server/currentUser'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = async ({cookies, params, url}) => {
    const currentUser = await readCurrentUser(cookies, url.protocol === 'https:')
    const db = env.DB

    if (!currentUser || !db) {
        redirect(302, '/login')
    }

    const character = await getCharacterHeightChartEditorCharacter(db, currentUser.id, params.characterId, env.MEDIA_PUBLIC_BASE_URL)

    if (!character) {
        error(404, 'That character does not exist or you do not have access to edit it.')
    }

    return {
        character,
        csrfToken: currentUser.csrfToken,
        directUploadMaxBytes: HEIGHT_CHART_DIRECT_UPLOAD_FILE_MAX_BYTES,
        maxImageFileBytes: HEIGHT_CHART_MAX_IMAGE_FILE_BYTES,
        uploadChunkSize: HEIGHT_CHART_UPLOAD_CHUNK_SIZE,
    }
}
