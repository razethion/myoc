import {type HeightChartJson, parseHeightChartJson} from '@myoc/server/heightChart'
import {
    characterHeightChartImageUrl,
    characterMediaImageUrl,
    characterMediaPreviewImageUrl,
    isAnimatedImageContentType,
} from '@myoc/server/media'
import type {ProfileMedia} from '@myoc/server/profilePages'

export type CharacterStudioCharacter = {
    id: string
    userId: string
    name: string
    profileImageKey: string
    description: string
}

export type CharacterStudioMedia = ProfileMedia & {
    sfwImageUrl: string | null
    sfwPreviewImageUrl: string | null
    nsfwImageUrl: string | null
    nsfwPreviewImageUrl: string | null
}

type CharacterHeightChartEditorData = Omit<HeightChartJson, 'image'> & {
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
): Promise<CharacterStudioCharacter | null> {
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
            height_chart_json: string | null
        }>()

    if (!character) {
        return null
    }

    const chart = parseHeightChartJson(character.height_chart_json)
    const heightChart: CharacterHeightChartEditorData | null = chart
        ? {
              ...chart,
              image: chart.image
                  ? {
                        key: chart.image.key,
                        contentType: chart.image.contentType,
                        naturalWidth: chart.image.naturalWidth,
                        naturalHeight: chart.image.naturalHeight,
                        url: characterHeightChartImageUrl(
                            mediaBaseUrl,
                            character.user_id,
                            character.id,
                            chart.image.key,
                            chart.image.contentType,
                        ),
                    }
                  : null,
          }
        : null

    return {
        id: character.id,
        userId: character.user_id,
        name: character.name,
        heightChart,
    }
}

export function mediaWithUrls(mediaBaseUrl: string, character: {id: string; userId: string}, media: ProfileMedia): CharacterStudioMedia {
    return {
        ...media,
        sfwImageUrl: media.sfwImageKey
            ? characterMediaImageUrl(mediaBaseUrl, character.userId, character.id, media.id, media.sfwImageKey, 'sfw', media.sfwContentType)
            : null,
        sfwPreviewImageUrl:
            media.sfwPreviewImageKey && (!isAnimatedImageContentType(media.sfwContentType) || media.sfwPreviewAnimated)
                ? characterMediaPreviewImageUrl(
                      mediaBaseUrl,
                      character.userId,
                      character.id,
                      media.id,
                      media.sfwPreviewImageKey,
                      'sfw',
                      media.sfwPreviewContentType,
                  )
                : null,
        nsfwImageUrl: media.nsfwImageKey
            ? characterMediaImageUrl(
                  mediaBaseUrl,
                  character.userId,
                  character.id,
                  media.id,
                  media.nsfwImageKey,
                  'nsfw',
                  media.nsfwContentType,
              )
            : null,
        nsfwPreviewImageUrl:
            media.nsfwPreviewImageKey && (!isAnimatedImageContentType(media.nsfwContentType) || media.nsfwPreviewAnimated)
                ? characterMediaPreviewImageUrl(
                      mediaBaseUrl,
                      character.userId,
                      character.id,
                      media.id,
                      media.nsfwPreviewImageKey,
                      'nsfw',
                      media.nsfwPreviewContentType,
                  )
                : null,
    }
}
