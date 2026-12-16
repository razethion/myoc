import {env} from 'cloudflare:workers'

import {getCachedHomePageStats} from '@myoc/server/homePage'
import {characterProfileImageUrl} from '@myoc/server/media'
import {absoluteUrl, compactDescription, homePageDescription, profileSocialImageUrl} from '@myoc/server/pageMeta'
import {profileImageFor} from '@myoc/server/profileGallery'
import {
    characterUrl,
    findFolderPath,
    folderUrl,
    getProfileCharacter,
    getProfileCharacters,
    getProfileFolderPlacements,
    getProfileFolders,
    getProfileGalleryTabs,
    getProfileMedia,
    getProfilePathSegments,
    getProfileSocialLinks,
    getProfileUser,
    includeUnplacedMediaInGalleryTabs,
    PROFILE_FOLDER_PATH_PREFIX,
    type ProfileCharacter,
    type ProfileCharacterPage,
    type ProfileFolder,
    type ProfileFolderPlacement,
    type ProfileGalleryTab,
    type ProfileMedia,
    type ProfilePageUser,
    type ProfileSocialLink,
    userProfileUrl,
} from '@myoc/server/profilePages'
import type {CurrentUser} from '@myoc/server/session'
import {error, redirect} from '@sveltejs/kit'

export type ProfileOverviewData = {
    canEdit: boolean
    characters: ProfileCharacter[]
    currentFolder: ProfileFolder | null
    description: string
    folders: ProfileFolder[]
    folderPath: ProfileFolder[]
    folderUrlFor: string[]
    guestInitial: string
    mediaBaseUrl: string
    pageTitle: string
    placements: ProfileFolderPlacement[]
    profileImageUrl: string
    profileUser: ProfilePageUser
    showSettingsLink: boolean
    signedIn: boolean
    siteUrl: string
    socialLinks: ProfileSocialLink[]
    structuredData: Record<string, unknown>
    view: 'overview'
}

export type ProfileCharacterData = {
    allowNsfwToggle: boolean
    canEdit: boolean
    character: ProfileCharacterPage
    characterThumbnailUrl: string
    description: string
    displayNsfwMedia: boolean
    galleryTabs: ProfileGalleryTab[]
    guestInitial: string
    media: ProfileMedia[]
    mediaBaseUrl: string
    ownerProfileImageUrl: string
    pageTitle: string
    profileUser: ProfilePageUser
    signedIn: boolean
    siteUrl: string
    structuredData: Record<string, unknown>
    view: 'character'
}

export type ProfilePageData = ProfileOverviewData | ProfileCharacterData

function notFound(): never {
    error(404)
}

function requireProfileDatabase(): D1Database {
    const db = env.DB

    if (!db) {
        error(503, 'The profile service is unavailable.')
    }

    return db
}

async function loadProfileUser(requestedUsername: string): Promise<ProfilePageUser> {
    const db = requireProfileDatabase()

    const profileUser = await getProfileUser(db, requestedUsername)

    if (!profileUser) {
        notFound()
    }

    return profileUser
}

export async function loadProfilePageData(
    requestedUsername: string,
    rawPath: string,
    options: {currentUser: CurrentUser | null; requestUrl: string},
): Promise<ProfilePageData> {
    const db = requireProfileDatabase()

    const profileUser = await loadProfileUser(requestedUsername)
    const rawPathSegments = getProfilePathSegments(rawPath)
    const explicitFolderPath = rawPathSegments[0] === PROFILE_FOLDER_PATH_PREFIX
    const pathSegments = explicitFolderPath ? rawPathSegments.slice(1) : rawPathSegments
    const siteUrl = new URL(options.requestUrl).origin
    const mediaBaseUrl = env.MEDIA_PUBLIC_BASE_URL
    const currentUser = options.currentUser
    const signedIn = Boolean(currentUser)
    const guestInitial = profileUser.username.trim().charAt(0).toUpperCase()

    if (explicitFolderPath && pathSegments.length === 0) {
        notFound()
    }

    if (!explicitFolderPath && pathSegments.length === 1) {
        const character = await getProfileCharacter(db, profileUser.id, pathSegments[0] as string)

        if (character) {
            return await characterRedirectOrPage(character, {
                characterPath: pathSegments[0] as string,
                currentUser,
                guestInitial,
                mediaBaseUrl,
                profileUser,
                requestedUsername,
                requestUrl: options.requestUrl,
                signedIn,
                siteUrl,
            })
        }
    }

    return await loadOverviewData(db, pathSegments, {
        currentUser,
        guestInitial,
        mediaBaseUrl,
        profileUser,
        requestedUsername,
        requestUrl: options.requestUrl,
        siteUrl,
    })
}

async function loadOverviewData(
    db: D1Database,
    pathSegments: string[],
    input: {
        currentUser: CurrentUser | null
        guestInitial: string
        mediaBaseUrl: string
        profileUser: ProfilePageUser
        requestedUsername: string
        requestUrl: string
        siteUrl: string
    },
): Promise<ProfileOverviewData> {
    const {currentUser, guestInitial, mediaBaseUrl, profileUser, requestedUsername, requestUrl, siteUrl} = input
    const signedIn = Boolean(currentUser)
    const [socialLinks, folders, characters, placements, homeStats] = await Promise.all([
        getProfileSocialLinks(db, profileUser.id),
        getProfileFolders(db, profileUser.id),
        getProfileCharacters(db, profileUser.id),
        getProfileFolderPlacements(db, profileUser.id),
        getCachedHomePageStats(env.CACHE, db),
    ])
    const folderPath = pathSegments.length > 0 ? findFolderPath(folders, pathSegments) : []

    if (pathSegments.length > 0 && folderPath.length !== pathSegments.length) {
        notFound()
    }

    const currentFolder = folderPath.at(-1) ?? null
    const isFolderPage = currentFolder !== null
    const canonicalPath = isFolderPage ? folderUrl(profileUser.username, folderPath, characters) : userProfileUrl(profileUser.username)

    if (requestedUsername !== profileUser.username) {
        redirect(301, `${canonicalPath}${new URL(requestUrl).search}`)
    }

    const canEdit = currentUser?.id === profileUser.id
    const pageTitle = isFolderPage ? `${currentFolder.name} | ${profileUser.username} | MyOC` : `${profileUser.username} | MyOC`
    const profileImageUrl = profileImageFor(profileUser, mediaBaseUrl)
    const canonicalUrl = absoluteUrl(siteUrl, canonicalPath)
    const description = compactDescription(profileUser.bio, homePageDescription(homeStats))
    const hasProfilePhoto = Boolean(profileUser.profilePhotoKey)
    const socialImageUrl = profileSocialImageUrl({profileImageUrl, profileUser, siteUrl})

    return {
        canEdit,
        characters,
        currentFolder,
        description,
        folders,
        folderPath,
        folderUrlFor: folderPath.map((_, index) => folderUrl(profileUser.username, folderPath.slice(0, index + 1), characters)),
        guestInitial,
        mediaBaseUrl,
        pageTitle,
        placements,
        profileImageUrl,
        profileUser,
        showSettingsLink: canEdit,
        signedIn,
        siteUrl,
        socialLinks,
        structuredData: {
            '@context': 'https://schema.org',
            '@type': 'ProfilePage',
            name: pageTitle,
            url: canonicalUrl,
            description,
            image: socialImageUrl,
            mainEntity: {
                '@type': 'Person',
                name: profileUser.username,
                url: canonicalUrl,
                ...(hasProfilePhoto ? {image: profileImageUrl} : {}),
            },
        },
        view: 'overview',
    }
}

function characterRedirectOrPage(
    character: ProfileCharacterPage,
    input: {
        characterPath: string
        currentUser: CurrentUser | null
        guestInitial: string
        mediaBaseUrl: string
        profileUser: ProfilePageUser
        requestedUsername: string
        requestUrl: string
        signedIn: boolean
        siteUrl: string
    },
): Promise<ProfilePageData> {
    if (input.requestedUsername !== input.profileUser.username || input.characterPath !== character.name) {
        const requestUrl = new URL(input.requestUrl)
        redirect(301, `${characterUrl(input.profileUser.username, character.name)}${requestUrl.search}`)
    }

    const {characterPath, requestedUsername, requestUrl, ...pageInput} = input

    return loadCharacterPageData({character, ...pageInput})
}

async function loadCharacterPageData(input: {
    character: ProfileCharacterPage
    currentUser: CurrentUser | null
    guestInitial: string
    mediaBaseUrl: string
    profileUser: ProfilePageUser
    signedIn: boolean
    siteUrl: string
}): Promise<ProfileCharacterData> {
    const db = requireProfileDatabase()

    const {character, currentUser, guestInitial, mediaBaseUrl, profileUser, signedIn, siteUrl} = input
    const [media, galleryTabs, homeStats] = await Promise.all([
        getProfileMedia(db, profileUser.id, character.id),
        getProfileGalleryTabs(db, profileUser.id, character.id),
        getCachedHomePageStats(env.CACHE, db),
    ])
    const canonicalUrl = absoluteUrl(siteUrl, characterUrl(profileUser.username, character.name))
    const description = compactDescription(character.description, homePageDescription(homeStats))
    const characterThumbnailUrl = characterProfileImageUrl(mediaBaseUrl, profileUser.id, character.id, character.profileImageKey)
    const pageTitle = `${character.name} | MyOC`

    return {
        allowNsfwToggle: media.some((item) => Boolean(item.nsfwImageKey)),
        canEdit: currentUser?.id === profileUser.id,
        character,
        characterThumbnailUrl,
        description,
        displayNsfwMedia: Boolean(currentUser?.displayNsfwMedia),
        galleryTabs: includeUnplacedMediaInGalleryTabs(media, galleryTabs),
        guestInitial,
        media,
        mediaBaseUrl,
        ownerProfileImageUrl: profileImageFor(profileUser, mediaBaseUrl),
        pageTitle,
        profileUser,
        signedIn,
        siteUrl,
        structuredData: {
            '@context': 'https://schema.org',
            '@type': 'CreativeWork',
            name: character.name,
            url: canonicalUrl,
            description,
            image: characterThumbnailUrl,
            creator: {
                '@type': 'Person',
                name: profileUser.username,
                url: absoluteUrl(siteUrl, userProfileUrl(profileUser.username)),
            },
        },
        view: 'character',
    }
}
