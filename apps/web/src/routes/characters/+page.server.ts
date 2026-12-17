import {env} from 'cloudflare:workers'
import {characterFolderImageUrl, characterProfileImageUrl} from '@myoc/server/media'
import {getProfileCharacters, getProfileFolderPlacements, getProfileFolders} from '@myoc/server/profilePages'
import {redirect} from '@sveltejs/kit'
import {getUploadedImageCount} from '../../lib/server/characterStudioData'
import {readCurrentUser} from '../../lib/server/currentUser'
import type {PageServerLoad} from './$types'

function compareOrderedNames(left: {sortOrder: number; name: string}, right: {sortOrder: number; name: string}): number {
    return left.sortOrder - right.sortOrder || left.name.localeCompare(right.name)
}

export const load: PageServerLoad = async ({cookies, url}) => {
    const currentUser = await readCurrentUser(cookies, url.protocol === 'https:')

    if (!currentUser) {
        redirect(302, '/login')
    }

    const db = env.DB

    if (!db) {
        throw new Error('The character studio service is unavailable.')
    }

    const mediaBaseUrl = env.MEDIA_PUBLIC_BASE_URL
    const [folders, characters, placements, uploadedImageCount] = await Promise.all([
        getProfileFolders(db, currentUser.id),
        getProfileCharacters(db, currentUser.id),
        getProfileFolderPlacements(db, currentUser.id),
        getUploadedImageCount(db, currentUser.id),
    ])

    return {
        currentUser,
        folders: folders.map((folder) => ({
            ...folder,
            folderImageUrl: folder.folderImageKey
                ? characterFolderImageUrl(mediaBaseUrl, currentUser.id, folder.id, folder.folderImageKey)
                : null,
        })),
        characters: characters
            .slice()
            .sort(compareOrderedNames)
            .map((character) => ({
                ...character,
                profileImageUrl: characterProfileImageUrl(mediaBaseUrl, currentUser.id, character.id, character.profileImageKey),
            })),
        placements,
        uploadedImageCount,
        mediaBaseUrl,
    }
}
