import {env} from 'cloudflare:workers'
import {GALLERY_CHUNK_SIZE, GALLERY_MAX_IMAGES_PER_ROW} from '@myoc/server/api/gallery'
import {getCharacterSettingsPageData} from '@myoc/server/characterEditors'
import {characterProfileImageUrl} from '@myoc/server/media'
import {error, redirect} from '@sveltejs/kit'
import {readCurrentUser} from '../../../lib/server/currentUser'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = async ({cookies, params, url}) => {
    const currentUser = await readCurrentUser(cookies, url.protocol === 'https:')
    const db = env.DB

    if (!currentUser || !db) {
        redirect(302, '/login')
    }

    const pageData = await getCharacterSettingsPageData(db, currentUser.id, params.characterId, env.MEDIA_PUBLIC_BASE_URL)

    if (!pageData) {
        error(404, 'That character does not exist or you do not have access to edit it.')
    }

    return {
        character: pageData.character,
        characterProfileBaseUrl: `/u/${encodeURIComponent(currentUser.username)}/`,
        csrfToken: currentUser.csrfToken,
        galleryChunkSize: GALLERY_CHUNK_SIZE,
        galleryTabs: pageData.galleryTabs,
        maxGalleryImagesPerRow: GALLERY_MAX_IMAGES_PER_ROW,
        media: pageData.media,
        profileImageUrl: characterProfileImageUrl(
            env.MEDIA_PUBLIC_BASE_URL,
            pageData.character.userId,
            pageData.character.id,
            pageData.character.profileImageKey,
        ),
    }
}
