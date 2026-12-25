import {parseHeightChartJson} from './heightChart'
import {
    characterFolderImageUrl,
    characterHeightChartImageUrl,
    characterMediaImageUrl,
    characterMediaPreviewImageUrl,
    characterProfileImageUrl,
    isAnimatedImageContentType,
} from './media/url'
import {
    getProfileCharacters,
    getProfileFolderPlacements,
    getProfileFolders,
    getProfileGalleryTabs,
    getProfileMedia,
    includeUnplacedMediaInGalleryTabs,
    type ProfileFolder,
    type ProfileGalleryTab,
    type ProfileMedia,
} from './profilePages'

export type CharacterStudioFolder = {
    id: string
    name: string
    parentFolderId: string | null
    folderImageKey: string | null
    folderImageUrl: string | null
    sortOrder: number
}

export type CharacterStudioCharacter = {
    id: string
    name: string
    profileImageKey: string
    profileImageUrl: string
    folderId: string | null
    sortOrder: number
}

export type CharacterStudioPlacement = {
    folderId: string
    characterId: string
    sortOrder: number
}

export type CharacterStudioData = {
    folders: CharacterStudioFolder[]
    characters: CharacterStudioCharacter[]
    placements: CharacterStudioPlacement[]
    uploadedImageCount: number
}

export type CharacterSettingsCharacter = {
    id: string
    userId: string
    name: string
    profileImageKey: string
    description: string
}

export type CharacterSettingsMedia = ProfileMedia & {
    sfwImageUrl: string | null
    nsfwImageUrl: string | null
    sfwPreviewImageUrl: string | null
    nsfwPreviewImageUrl: string | null
}

export type CharacterSettingsData = {
    character: CharacterSettingsCharacter
    media: CharacterSettingsMedia[]
    galleryTabs: ProfileGalleryTab[]
}

export type CharacterHeightChartEditorData = {
    version: 1
    height: {meters: number}
    image: null | {
        key: string
        contentType: string
        naturalWidth: number
        naturalHeight: number
        url: string
    }
    calibration: {
        headYPercent: number
        footYPercent: number
        footIsVirtual: boolean
        nameTagXPercent: number
    }
}

export type CharacterHeightChartEditorCharacter = {
    id: string
    userId: string
    name: string
    heightChart: CharacterHeightChartEditorData | null
}

function folderWithUrl(mediaBaseUrl: string, userId: string, folder: ProfileFolder): CharacterStudioFolder {
    return {
        id: folder.id,
        name: folder.name,
        parentFolderId: folder.parentFolderId,
        folderImageKey: folder.folderImageKey,
        folderImageUrl: folder.folderImageKey ? characterFolderImageUrl(mediaBaseUrl, userId, folder.id, folder.folderImageKey) : null,
        sortOrder: folder.sortOrder,
    }
}

export async function getCharacterStudioData(db: D1Database, userId: string, mediaBaseUrl: string): Promise<CharacterStudioData> {
    const [folders, characters, placements, uploadedImageCount] = await Promise.all([
        getProfileFolders(db, userId),
        getProfileCharacters(db, userId),
        getProfileFolderPlacements(db, userId),
        getUploadedImageCount(db, userId),
    ])

    return {
        folders: folders.map((folder) => folderWithUrl(mediaBaseUrl, userId, folder)),
        characters: characters.map((character) => ({
            id: character.id,
            name: character.name,
            profileImageKey: character.profileImageKey,
            profileImageUrl: characterProfileImageUrl(mediaBaseUrl, userId, character.id, character.profileImageKey),
            folderId: character.folderId,
            sortOrder: character.sortOrder,
        })),
        placements,
        uploadedImageCount,
    }
}

export async function getUploadedImageCount(db: D1Database, userId: string): Promise<number> {
    const row = await db
        .prepare(
            `SELECT COALESCE(SUM(
                                 CASE WHEN sfw_image_key IS NOT NULL THEN 1 ELSE 0 END +
                                 CASE WHEN nsfw_image_key IS NOT NULL THEN 1 ELSE 0 END
                         ), 0) AS uploaded_image_count
         FROM character_media
         WHERE user_id = ?`,
        )
        .bind(userId)
        .first<{uploaded_image_count: number | null}>()

    return Number(row?.uploaded_image_count ?? 0)
}

export async function getCharacterSettingsCharacter(
    db: D1Database,
    userId: string,
    characterId: string,
): Promise<CharacterSettingsCharacter | null> {
    const character = await db
        .prepare(
            `SELECT id,
                user_id,
                name,
                profile_image_key,
                description
         FROM characters
         WHERE id = ?
           AND user_id = ?
         LIMIT 1`,
        )
        .bind(characterId, userId)
        .first<{
            id: string
            user_id: string
            name: string
            profile_image_key: string
            description: string | null
        }>()

    if (!character) {
        return null
    }

    return {
        id: character.id,
        userId: character.user_id,
        name: character.name,
        profileImageKey: character.profile_image_key,
        description: character.description ?? '',
    }
}

function settingsMediaWithUrls(mediaBaseUrl: string, userId: string, characterId: string, media: ProfileMedia): CharacterSettingsMedia {
    return {
        ...media,
        sfwImageUrl: media.sfwImageKey
            ? characterMediaImageUrl(mediaBaseUrl, userId, characterId, media.id, media.sfwImageKey, 'sfw', media.sfwContentType)
            : null,
        nsfwImageUrl: media.nsfwImageKey
            ? characterMediaImageUrl(mediaBaseUrl, userId, characterId, media.id, media.nsfwImageKey, 'nsfw', media.nsfwContentType)
            : null,
        sfwPreviewImageUrl:
            media.sfwPreviewImageKey && (!isAnimatedImageContentType(media.sfwContentType) || media.sfwPreviewAnimated)
                ? characterMediaPreviewImageUrl(
                      mediaBaseUrl,
                      userId,
                      characterId,
                      media.id,
                      media.sfwPreviewImageKey,
                      'sfw',
                      media.sfwPreviewContentType,
                  )
                : null,
        nsfwPreviewImageUrl:
            media.nsfwPreviewImageKey && (!isAnimatedImageContentType(media.nsfwContentType) || media.nsfwPreviewAnimated)
                ? characterMediaPreviewImageUrl(
                      mediaBaseUrl,
                      userId,
                      characterId,
                      media.id,
                      media.nsfwPreviewImageKey,
                      'nsfw',
                      media.nsfwPreviewContentType,
                  )
                : null,
    }
}

export async function getCharacterSettingsData(
    db: D1Database,
    userId: string,
    characterId: string,
    mediaBaseUrl: string,
): Promise<CharacterSettingsData | null> {
    const character = await getCharacterSettingsCharacter(db, userId, characterId)

    if (!character) {
        return null
    }

    const [media, galleryTabs] = await Promise.all([
        getProfileMedia(db, userId, character.id),
        getProfileGalleryTabs(db, userId, character.id),
    ])

    return {
        character,
        media: media.map((item) => settingsMediaWithUrls(mediaBaseUrl, character.userId, character.id, item)),
        galleryTabs: includeUnplacedMediaInGalleryTabs(media, galleryTabs),
    }
}

export async function getCharacterHeightChartEditorCharacter(
    db: D1Database,
    userId: string,
    characterId: string,
    mediaBaseUrl: string,
): Promise<CharacterHeightChartEditorCharacter | null> {
    const character = await db
        .prepare(
            `SELECT id,
                user_id,
                name,
                height_chart_json
         FROM characters
         WHERE id = ?
           AND user_id = ?
         LIMIT 1`,
        )
        .bind(characterId, userId)
        .first<{
            id: string
            user_id: string
            name: string
            height_chart_json: string
        }>()

    if (!character) {
        return null
    }

    return {
        id: character.id,
        userId: character.user_id,
        name: character.name,
        heightChart: parseCharacterHeightChartEditorData(character.height_chart_json, mediaBaseUrl, character.user_id, character.id),
    }
}

export function parseCharacterHeightChartEditorData(
    value: string | null | undefined,
    mediaBaseUrl: string,
    userId: string,
    characterId: string,
): CharacterHeightChartEditorData | null {
    const chart = parseHeightChartJson(value)

    if (!chart) {
        return null
    }

    return {
        version: 1,
        height: chart.height,
        calibration: chart.calibration,
        image: chart.image
            ? {
                  key: chart.image.key,
                  contentType: chart.image.contentType,
                  naturalWidth: chart.image.naturalWidth,
                  naturalHeight: chart.image.naturalHeight,
                  url: characterHeightChartImageUrl(mediaBaseUrl, userId, characterId, chart.image.key, chart.image.contentType),
              }
            : null,
    }
}
