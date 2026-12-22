import {GALLERY_CHUNK_SIZE, GALLERY_IMAGE_MAX_BYTES} from './api/gallery'
import {HEIGHT_CHART_MAX_MULTIPART_REQUEST_BYTES, type HeightChartJson, parseHeightChartJson} from './heightChart'
import {characterHeightChartImageUrl, characterMediaImageUrl, characterMediaPreviewImageUrl, isAnimatedImageContentType} from './media'
import {
    assembleProfileGalleryTabs,
    type GalleryRowJoinRow,
    type GalleryTabRow,
    includeUnplacedMediaInGalleryTabs,
    mapProfileMediaRows,
    type ProfileMedia,
    type ProfileMediaRow,
    profileGalleryTabsStatements,
    profileMediaStatement,
} from './profilePages'

// Files at or above this size upload through the chunked endpoints. The margin keeps
// multipart framing and the JSON field under the route's request-body cap.
export const HEIGHT_CHART_DIRECT_UPLOAD_FILE_MAX_BYTES = HEIGHT_CHART_MAX_MULTIPART_REQUEST_BYTES - 131072

export const HEIGHT_CHART_UPLOAD_CHUNK_SIZE = GALLERY_CHUNK_SIZE
export const HEIGHT_CHART_MAX_IMAGE_FILE_BYTES = GALLERY_IMAGE_MAX_BYTES

export type CharacterSettingsCharacter = {
    id: string
    userId: string
    name: string
    profileImageKey: string
    description: string
}

export type CharacterHeightChartEditorData = Omit<HeightChartJson, 'image'> & {
    image: null | {
        key: string
        contentType: string
        naturalWidth: number
        naturalHeight: number
        url: string
    }
}

export type CharacterHeightChartEditorCharacter = {
    id: string
    userId: string
    name: string
    heightChart: CharacterHeightChartEditorData | null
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

export type CharacterSettingsMediaWithUrls = ProfileMedia & {
    sfwImageUrl: string | null
    sfwPreviewImageUrl: string | null
    nsfwImageUrl: string | null
    nsfwPreviewImageUrl: string | null
}

export type CharacterSettingsPageData = {
    character: CharacterSettingsCharacter
    media: CharacterSettingsMediaWithUrls[]
    galleryTabs: ReturnType<typeof includeUnplacedMediaInGalleryTabs>
}

export function withCharacterSettingsMediaUrls(
    mediaBaseUrl: string,
    character: CharacterSettingsCharacter,
    media: ProfileMedia[],
): CharacterSettingsMediaWithUrls[] {
    return media.map((item) => ({
        ...item,
        sfwImageUrl: item.sfwImageKey
            ? characterMediaImageUrl(mediaBaseUrl, character.userId, character.id, item.id, item.sfwImageKey, 'sfw', item.sfwContentType)
            : null,
        sfwPreviewImageUrl:
            item.sfwPreviewImageKey && (!isAnimatedImageContentType(item.sfwContentType) || item.sfwPreviewAnimated)
                ? characterMediaPreviewImageUrl(
                      mediaBaseUrl,
                      character.userId,
                      character.id,
                      item.id,
                      item.sfwPreviewImageKey,
                      'sfw',
                      item.sfwPreviewContentType,
                  )
                : null,
        nsfwImageUrl: item.nsfwImageKey
            ? characterMediaImageUrl(mediaBaseUrl, character.userId, character.id, item.id, item.nsfwImageKey, 'nsfw', item.nsfwContentType)
            : null,
        nsfwPreviewImageUrl:
            item.nsfwPreviewImageKey && (!isAnimatedImageContentType(item.nsfwContentType) || item.nsfwPreviewAnimated)
                ? characterMediaPreviewImageUrl(
                      mediaBaseUrl,
                      character.userId,
                      character.id,
                      item.id,
                      item.nsfwPreviewImageKey,
                      'nsfw',
                      item.nsfwPreviewContentType,
                  )
                : null,
    }))
}

export async function getCharacterSettingsPageData(
    db: D1Database,
    userId: string,
    characterId: string,
    mediaBaseUrl: string,
): Promise<CharacterSettingsPageData | null> {
    const character = await getCharacterSettingsCharacter(db, userId, characterId)

    if (!character) {
        return null
    }

    // Read the media rows and the gallery layout in one D1 batch. Separate
    // awaits let another tab's commit land between the reads, which listed a
    // placement without its media row (every gallery save was then rejected) or
    // hid a media row behind a placement the page would drop. D1 runs batch
    // statements in order in one SQLite transaction, so all three reads share
    // one snapshot and media and placements here always agree.
    const [mediaResult, tabResult, rowResult] = (await db.batch([
        profileMediaStatement(db, userId, characterId),
        ...profileGalleryTabsStatements(db, userId, characterId),
    ])) as [D1Result, D1Result, D1Result]
    const media = mapProfileMediaRows(mediaResult.results as unknown as Array<ProfileMediaRow>)
    const galleryTabs = assembleProfileGalleryTabs(
        tabResult.results as unknown as Array<GalleryTabRow>,
        rowResult.results as unknown as Array<GalleryRowJoinRow>,
    )

    return {
        character,
        media: withCharacterSettingsMediaUrls(mediaBaseUrl, character, media),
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

function parseCharacterHeightChartEditorData(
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
        ...chart,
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
