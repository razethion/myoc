import {env} from 'cloudflare:workers'
import {getUploadedImageCount} from '@myoc/server/characterStudio'
import {characterFolderImageUrl, characterProfileImageUrl} from '@myoc/server/media'
import {getProfileCharacters, getProfileFolderPlacements, getProfileFolders} from '@myoc/server/profilePages'
import {redirect} from '@sveltejs/kit'
import {readCurrentUser} from '../../lib/server/currentUser'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = async ({cookies, url}) => {
    const currentUser = await readCurrentUser(cookies, url.protocol === 'https:')
    const db = env.DB

    if (!currentUser || !db) {
        redirect(302, '/login')
    }

    const [folders, characters, placements, uploadedImageCount] = await Promise.all([
        getProfileFolders(db, currentUser.id),
        getProfileCharacters(db, currentUser.id),
        getProfileFolderPlacements(db, currentUser.id),
        getUploadedImageCount(db, currentUser.id),
    ])

    // Match the original page script: order by sort order, then by name the way the browser did.
    const orderedCharacters = characters
        .slice()
        .sort((left, right) => (left.sortOrder || 0) - (right.sortOrder || 0) || left.name.localeCompare(right.name))

    return {
        characters: orderedCharacters.map((character) => ({
            ...character,
            profileImageUrl: characterProfileImageUrl(env.MEDIA_PUBLIC_BASE_URL, currentUser.id, character.id, character.profileImageKey),
        })),
        csrfToken: currentUser.csrfToken,
        folders: folders.map((folder) => ({
            ...folder,
            folderImageUrl: folder.folderImageKey
                ? characterFolderImageUrl(env.MEDIA_PUBLIC_BASE_URL, currentUser.id, folder.id, folder.folderImageKey)
                : null,
        })),
        placements,
        uploadedImageCount,
    }
}
