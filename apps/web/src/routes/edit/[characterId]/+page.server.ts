import {env} from 'cloudflare:workers'
import {GALLERY_CHUNK_SIZE, GALLERY_MAX_IMAGES_PER_ROW} from '@myoc/server/gallery'
import {characterProfileImageUrl} from '@myoc/server/media'
import {getProfileGalleryTabs, getProfileMedia, includeUnplacedMediaInGalleryTabs} from '@myoc/server/profilePages'
import {error, redirect} from '@sveltejs/kit'
import {getCharacterSettingsCharacter, mediaWithUrls} from '../../../lib/server/characterStudioData'
import {readCurrentUser} from '../../../lib/server/currentUser'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = async ({cookies, params, url}) => {
    const currentUser = await readCurrentUser(cookies, url.protocol === 'https:')

    if (!currentUser) {
        redirect(302, '/login')
    }

    const db = env.DB

    if (!db) {
        error(503, 'The character studio service is unavailable.')
    }

    const character = await getCharacterSettingsCharacter(db, currentUser.id, params.characterId)

    if (!character) {
        error(404, 'That character does not exist or you do not have access to edit it.')
    }

    const mediaBaseUrl = env.MEDIA_PUBLIC_BASE_URL
    const [media, galleryTabs] = await Promise.all([
        getProfileMedia(db, currentUser.id, character.id),
        getProfileGalleryTabs(db, currentUser.id, character.id),
    ])
    const characterProfileBaseUrl = `/u/${encodeURIComponent(currentUser.username)}/`

    return {
        currentUser,
        character,
        media: media.map((item) => mediaWithUrls(mediaBaseUrl, character, item)),
        galleryTabs: includeUnplacedMediaInGalleryTabs(media, galleryTabs),
        mediaBaseUrl,
        profileImageUrl: characterProfileImageUrl(mediaBaseUrl, character.userId, character.id, character.profileImageKey),
        characterProfileBaseUrl,
        characterViewUrl: `${characterProfileBaseUrl}${encodeURIComponent(character.name)}`,
        maxGalleryImagesPerRow: GALLERY_MAX_IMAGES_PER_ROW,
        galleryChunkSize: GALLERY_CHUNK_SIZE,
    }
}
