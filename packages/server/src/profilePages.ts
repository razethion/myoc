import {chunkGalleryItems, shouldForceGalleryRowFullWidth} from './profileGallery'

export type ProfilePageUser = {
    id: string
    username: string
    profilePhotoKey: string | null
    bio: string
}

export type ProfileSocialLink = {
    platform: string
    label: string | null
    url: string
}

export type ProfileFolder = {
    id: string
    name: string
    parentFolderId: string | null
    folderImageKey: string | null
    folderImageUrl: string | null
    sortOrder: number
}

export type ProfileCharacter = {
    id: string
    name: string
    profileImageKey: string
    profileImageUrl: string
    folderId: string | null
    sortOrder: number
}

export type ProfileFolderPlacement = {
    folderId: string
    characterId: string
    sortOrder: number
}

export type ProfileCharacterPage = {
    id: string
    userId: string
    name: string
    profileImageKey: string
    description: string
    hasHeightChart: boolean
}

export type ProfileMedia = {
    id: string
    sfwImageKey: string | null
    nsfwImageKey: string | null
    sfwPreviewImageKey: string | null
    nsfwPreviewImageKey: string | null
    sfwPreviewContentType: string
    nsfwPreviewContentType: string
    sfwPreviewAnimated: boolean
    nsfwPreviewAnimated: boolean
    nsfwBlurImageKey: string | null
    nsfwBlurContentType: string
    sfwContentType: string | null
    nsfwContentType: string | null
    sfwArtist: string
    nsfwArtist: string
    sfwWidth: number | null
    sfwHeight: number | null
    sfwPreviewWidth: number | null
    sfwPreviewHeight: number | null
    nsfwWidth: number | null
    nsfwHeight: number | null
    nsfwPreviewWidth: number | null
    nsfwPreviewHeight: number | null
}

export type ProfileGalleryTab = {
    id: string
    name: string
    rows: {
        id: string
        mediaIds: string[]
        forceFullWidth: boolean
    }[]
}

export async function getProfileUser(db: D1Database, username: string): Promise<ProfilePageUser | null> {
    const user = await db
        .prepare(
            `SELECT id, username, profile_photo_key, bio
         FROM users
         WHERE username = ? COLLATE NOCASE
         ORDER BY CASE WHEN username = ? THEN 0 ELSE 1 END, username
         LIMIT 1`,
        )
        .bind(username, username)
        .first<{
            id: string
            username: string
            profile_photo_key: string | null
            bio: string
        }>()

    if (!user) {
        return null
    }

    return {
        id: user.id,
        username: user.username,
        profilePhotoKey: user.profile_photo_key,
        bio: user.bio,
    }
}

export async function getProfileSocialLinks(db: D1Database, userId: string): Promise<ProfileSocialLink[]> {
    const result = await db
        .prepare(
            `SELECT platform, label, url
         FROM user_social_links
         WHERE user_id = ?
         ORDER BY platform`,
        )
        .bind(userId)
        .all<ProfileSocialLink>()

    return result.results
}

export async function getProfileFolders(db: D1Database, userId: string): Promise<ProfileFolder[]> {
    const result = await db
        .prepare(
            `SELECT id, name, parent_folder_id, folder_image_key, sort_order
         FROM character_folders
         WHERE user_id = ?
         ORDER BY parent_folder_id, sort_order, name`,
        )
        .bind(userId)
        .all<{
            id: string
            name: string
            parent_folder_id: string | null
            folder_image_key: string | null
            sort_order: number
        }>()

    return result.results.map((folder) => ({
        id: folder.id,
        name: folder.name,
        parentFolderId: folder.parent_folder_id,
        folderImageKey: folder.folder_image_key,
        folderImageUrl: null,
        sortOrder: folder.sort_order,
    }))
}

export async function getProfileCharacters(db: D1Database, userId: string): Promise<ProfileCharacter[]> {
    const result = await db
        .prepare(
            `SELECT id, name, profile_image_key, folder_id, sort_order
         FROM characters
         WHERE user_id = ?
         ORDER BY sort_order, name`,
        )
        .bind(userId)
        .all<{
            id: string
            name: string
            profile_image_key: string
            folder_id: string | null
            sort_order: number
        }>()

    return result.results.map((character) => ({
        id: character.id,
        name: character.name,
        profileImageKey: character.profile_image_key,
        profileImageUrl: '',
        folderId: character.folder_id,
        sortOrder: character.sort_order,
    }))
}

export async function getProfileFolderPlacements(db: D1Database, userId: string): Promise<ProfileFolderPlacement[]> {
    const result = await db
        .prepare(
            `SELECT placement.folder_id,
                placement.character_id,
                placement.sort_order
         FROM character_folder_placements placement
                  INNER JOIN character_folders folder
                             ON folder.id = placement.folder_id
                                 AND folder.user_id = placement.user_id
                  INNER JOIN characters character
                             ON character.id = placement.character_id
                                 AND character.user_id = placement.user_id
         WHERE placement.user_id = ?
         ORDER BY placement.folder_id, placement.sort_order, character.name`,
        )
        .bind(userId)
        .all<{
            folder_id: string
            character_id: string
            sort_order: number
        }>()

    return result.results.map((placement) => ({
        folderId: placement.folder_id,
        characterId: placement.character_id,
        sortOrder: placement.sort_order,
    }))
}

export async function getProfileCharacter(db: D1Database, userId: string, characterName: string): Promise<ProfileCharacterPage | null> {
    const character = await db
        .prepare(
            `SELECT id,
                user_id,
                name,
                profile_image_key,
                description,
                height_chart_json <> '' AS has_height_chart
         FROM characters
         WHERE user_id = ?
           AND name = ? COLLATE NOCASE
         ORDER BY CASE WHEN name = ? THEN 0 ELSE 1 END, name
         LIMIT 1`,
        )
        .bind(userId, characterName, characterName)
        .first<{
            id: string
            user_id: string
            name: string
            profile_image_key: string
            description: string
            has_height_chart: number
        }>()

    if (!character) {
        return null
    }

    return {
        id: character.id,
        userId: character.user_id,
        name: character.name,
        profileImageKey: character.profile_image_key,
        description: character.description,
        hasHeightChart: character.has_height_chart === 1,
    }
}

export function profileMediaStatement(db: D1Database, userId: string, characterId: string): D1PreparedStatement {
    return db
        .prepare(
            `SELECT id,
                sfw_image_key,
                nsfw_image_key,
                sfw_preview_image_key,
                nsfw_preview_image_key,
                sfw_preview_content_type,
                nsfw_preview_content_type,
                sfw_preview_animated,
                nsfw_preview_animated,
                nsfw_blur_image_key,
                nsfw_blur_content_type,
                sfw_content_type,
                nsfw_content_type,
                sfw_artist,
                nsfw_artist,
                sfw_width,
                sfw_height,
                sfw_preview_width,
                sfw_preview_height,
                nsfw_width,
                nsfw_height,
                nsfw_preview_width,
                nsfw_preview_height
         FROM character_media
         WHERE character_id = ?
           AND user_id = ?
         ORDER BY created_at, id`,
        )
        .bind(characterId, userId)
}

export type ProfileMediaRow = {
    id: string
    sfw_image_key: string | null
    nsfw_image_key: string | null
    sfw_preview_image_key: string | null
    nsfw_preview_image_key: string | null
    sfw_preview_content_type: string
    nsfw_preview_content_type: string
    sfw_preview_animated: number
    nsfw_preview_animated: number
    nsfw_blur_image_key: string | null
    nsfw_blur_content_type: string
    sfw_content_type: string | null
    nsfw_content_type: string | null
    sfw_artist: string
    nsfw_artist: string
    sfw_width: number | null
    sfw_height: number | null
    sfw_preview_width: number | null
    sfw_preview_height: number | null
    nsfw_width: number | null
    nsfw_height: number | null
    nsfw_preview_width: number | null
    nsfw_preview_height: number | null
}

export function mapProfileMediaRows(rows: Array<ProfileMediaRow>): ProfileMedia[] {
    return rows.map((media) => ({
        id: media.id,
        sfwImageKey: media.sfw_image_key,
        nsfwImageKey: media.nsfw_image_key,
        sfwPreviewImageKey: media.sfw_preview_image_key ?? null,
        nsfwPreviewImageKey: media.nsfw_preview_image_key ?? null,
        sfwPreviewContentType: media.sfw_preview_content_type,
        nsfwPreviewContentType: media.nsfw_preview_content_type,
        sfwPreviewAnimated: media.sfw_preview_animated === 1,
        nsfwPreviewAnimated: media.nsfw_preview_animated === 1,
        nsfwBlurImageKey: media.nsfw_blur_image_key ?? null,
        nsfwBlurContentType: media.nsfw_blur_content_type,
        sfwContentType: media.sfw_content_type ?? (media.sfw_image_key ? 'image/png' : null),
        nsfwContentType: media.nsfw_content_type ?? (media.nsfw_image_key ? 'image/png' : null),
        sfwArtist: media.sfw_artist,
        nsfwArtist: media.nsfw_artist,
        sfwWidth: media.sfw_width,
        sfwHeight: media.sfw_height,
        sfwPreviewWidth: media.sfw_preview_width ?? null,
        sfwPreviewHeight: media.sfw_preview_height ?? null,
        nsfwWidth: media.nsfw_width,
        nsfwHeight: media.nsfw_height,
        nsfwPreviewWidth: media.nsfw_preview_width ?? null,
        nsfwPreviewHeight: media.nsfw_preview_height ?? null,
    }))
}

export async function getProfileMedia(db: D1Database, userId: string, characterId: string): Promise<ProfileMedia[]> {
    const result = await profileMediaStatement(db, userId, characterId).all<ProfileMediaRow>()
    return mapProfileMediaRows(result.results)
}

export function profileGalleryTabsStatements(
    db: D1Database,
    userId: string,
    characterId: string,
): [D1PreparedStatement, D1PreparedStatement] {
    return [
        db
            .prepare(
                `SELECT id, name, sort_order
             FROM character_gallery_tabs
             WHERE character_id = ?
               AND user_id = ?
             ORDER BY sort_order, name`,
            )
            .bind(characterId, userId),
        db
            .prepare(
                `SELECT character_gallery_rows.id            AS row_id,
                    character_gallery_rows.tab_id        AS tab_id,
                    character_gallery_rows.sort_order    AS row_sort_order,
                    character_gallery_rows.force_full_width AS force_full_width,
                    character_gallery_row_media.media_id AS media_id,
                    character_gallery_row_media.sort_order AS media_sort_order
             FROM character_gallery_rows
                      LEFT JOIN character_gallery_row_media
                                ON character_gallery_row_media.row_id = character_gallery_rows.id
             WHERE character_gallery_rows.character_id = ?
               AND character_gallery_rows.user_id = ?
             ORDER BY character_gallery_rows.sort_order, character_gallery_row_media.sort_order`,
            )
            .bind(characterId, userId),
    ]
}

export type GalleryTabRow = {
    id: string
    name: string
    sort_order: number
}

export type GalleryRowJoinRow = {
    row_id: string
    tab_id: string
    row_sort_order: number
    force_full_width: number | null
    media_id: string | null
    media_sort_order: number | null
}

export function assembleProfileGalleryTabs(tabRows: Array<GalleryTabRow>, joinRows: Array<GalleryRowJoinRow>): ProfileGalleryTab[] {
    const rowsByTab = new Map<string, ProfileGalleryTab['rows']>()

    for (const row of joinRows) {
        const tabRows = rowsByTab.get(row.tab_id) ?? []
        let tabRow = tabRows.find((candidate) => candidate.id === row.row_id)

        if (!tabRow) {
            tabRow = {
                id: row.row_id,
                mediaIds: [],
                forceFullWidth: Boolean(row.force_full_width),
            }
            tabRows.push(tabRow)
            rowsByTab.set(row.tab_id, tabRows)
        }

        if (row.media_id) {
            tabRow.mediaIds.push(row.media_id)
        }
    }

    return tabRows.map((tab) => ({
        id: tab.id,
        name: tab.name,
        rows: normalizeGalleryRowFullWidths(splitOversizedGalleryRows(rowsByTab.get(tab.id) ?? [])),
    }))
}

export async function getProfileGalleryTabs(db: D1Database, userId: string, characterId: string): Promise<ProfileGalleryTab[]> {
    const [tabStatement, rowStatement] = profileGalleryTabsStatements(db, userId, characterId)
    const [tabResult, rowResult] = await Promise.all([tabStatement.all<GalleryTabRow>(), rowStatement.all<GalleryRowJoinRow>()])
    return assembleProfileGalleryTabs(tabResult.results, rowResult.results)
}

export function findFolderPath(folders: ProfileFolder[], pathSegments: string[]): ProfileFolder[] {
    const folderPath: ProfileFolder[] = []
    let parentFolderId: string | null = null

    for (const segment of pathSegments) {
        const folder = folders.find((candidate) => candidate.parentFolderId === parentFolderId && candidate.name === segment)

        if (!folder) {
            return folderPath
        }

        folderPath.push(folder)
        parentFolderId = folder.id
    }

    return folderPath
}

export function decodePathSegment(segment: string): string {
    try {
        return decodeURIComponent(segment)
    } catch {
        return segment
    }
}

export function getProfilePathSegments(rawPath: string): string[] {
    return rawPath.split('/').filter(Boolean).map(decodePathSegment)
}

export function userProfileUrl(username: string): string {
    return `/u/${encodeURIComponent(username)}`
}

export const PROFILE_FOLDER_PATH_PREFIX = '~folder'

export function folderUrl(username: string, folders: ProfileFolder[], characters: readonly {name: string}[] = []): string {
    const path = folders.map((folder) => encodeURIComponent(folder.name)).join('/')
    const needsExplicitPrefix = folderNameConflictsWithCharacter(folders, characters)

    return needsExplicitPrefix ? `${userProfileUrl(username)}/${PROFILE_FOLDER_PATH_PREFIX}/${path}` : `${userProfileUrl(username)}/${path}`
}

function folderNameConflictsWithCharacter(folders: readonly Pick<ProfileFolder, 'name'>[], characters: readonly {name: string}[]): boolean {
    const firstName = folders[0]?.name.toLowerCase()

    if (!firstName) {
        return false
    }

    return characters.some((character) => character.name.toLowerCase() === firstName)
}

export function characterUrl(username: string, characterName: string): string {
    return `${userProfileUrl(username)}/${encodeURIComponent(characterName)}`
}

export function profileRedirectUrl(username: string, rawPath = ''): string {
    const suffix = getProfilePathSegments(rawPath)
        .map((segment) => encodeURIComponent(segment))
        .join('/')

    return suffix ? `${userProfileUrl(username)}/${suffix}` : userProfileUrl(username)
}

function splitOversizedGalleryRows(rows: ProfileGalleryTab['rows']): ProfileGalleryTab['rows'] {
    return rows.flatMap((row) => {
        const mediaIdChunks = chunkGalleryItems(row.mediaIds)
        const canForceFullWidth = row.forceFullWidth && row.mediaIds.length === 1

        if (mediaIdChunks.length === 0) {
            return [
                {
                    ...row,
                    forceFullWidth: false,
                },
            ]
        }

        return mediaIdChunks.map((mediaIds, index) => ({
            id: index === 0 ? row.id : crypto.randomUUID(),
            mediaIds,
            forceFullWidth: canForceFullWidth && mediaIds.length === 1,
        }))
    })
}

function normalizeGalleryRowFullWidths(rows: ProfileGalleryTab['rows']): ProfileGalleryTab['rows'] {
    return rows.map((row, index) => ({
        ...row,
        forceFullWidth: shouldForceGalleryRowFullWidth(row, index, rows.length),
    }))
}

export function includeUnplacedMediaInGalleryTabs(media: {id: string}[], galleryTabs: ProfileGalleryTab[]): ProfileGalleryTab[] {
    const firstTab = galleryTabs[0]

    if (!firstTab) {
        return createDefaultGalleryTabs(media)
    }

    const placedMediaIds = new Set(galleryTabs.flatMap((tab) => tab.rows.flatMap((row) => row.mediaIds)))
    const unplacedMediaIds = media.map((item) => item.id).filter((mediaId) => !placedMediaIds.has(mediaId))

    if (unplacedMediaIds.length === 0) {
        return galleryTabs
    }

    const addedRows = chunkGalleryItems(unplacedMediaIds).map((mediaIds) => ({
        id: crypto.randomUUID(),
        mediaIds,
        forceFullWidth: false,
    }))

    return [
        {
            ...firstTab,
            rows: normalizeGalleryRowFullWidths([...firstTab.rows, ...addedRows]),
        },
        ...galleryTabs.slice(1),
    ]
}

function createDefaultGalleryTabs(media: {id: string}[]): ProfileGalleryTab[] {
    const mediaIdChunks = chunkGalleryItems(media.map((item) => item.id))

    return [
        {
            id: crypto.randomUUID(),
            name: 'default',
            rows: mediaIdChunks.map((mediaIds) => ({
                id: crypto.randomUUID(),
                mediaIds,
                forceFullWidth: false,
            })),
        },
    ]
}
