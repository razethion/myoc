import {env} from 'cloudflare:workers'
import {GALLERY_CHUNK_SIZE, GALLERY_IMAGE_MAX_BYTES} from '@myoc/server/gallery'
import {HEIGHT_CHART_MAX_MULTIPART_REQUEST_BYTES} from '@myoc/server/heightChart'
import {error, redirect} from '@sveltejs/kit'
import {getCharacterHeightChartEditorCharacter} from '../../../../lib/server/characterStudioData'
import {readCurrentUser} from '../../../../lib/server/currentUser'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = async ({cookies, params, url}) => {
    const currentUser = await readCurrentUser(cookies, url.protocol === 'https:')

    if (!currentUser) {
        redirect(302, '/login')
    }

    const db = env.DB

    if (!db) {
        error(503, 'The height chart editor service is unavailable.')
    }

    const mediaBaseUrl = env.MEDIA_PUBLIC_BASE_URL
    const character = await getCharacterHeightChartEditorCharacter(db, currentUser.id, params.characterId, mediaBaseUrl)

    if (!character) {
        error(404, 'That character does not exist or you do not have access to edit it.')
    }

    return {
        currentUser,
        character,
        mediaBaseUrl,
        directUploadFileMaxBytes: HEIGHT_CHART_MAX_MULTIPART_REQUEST_BYTES - 131072,
        galleryChunkSize: GALLERY_CHUNK_SIZE,
        maxImageFileBytes: GALLERY_IMAGE_MAX_BYTES,
    }
}
