import {parseHeightChartJson} from './heightChart'
import {characterMediaImageUrl, characterMediaPreviewImageUrl} from './media'

function userProfileUrl(username: string): string {
    return `/u/${encodeURIComponent(username)}`
}

function characterProfileUrl(username: string, characterName: string): string {
    return `${userProfileUrl(username)}/${encodeURIComponent(characterName)}`
}

export const HOME_PAGE_STATS_CACHE_KEY = 'home:stats:v1'
const HOME_PAGE_DISCOVER_CACHE_KEY = 'home:discover:v2'
const HOME_PAGE_GALLERY_CACHE_KEY = 'home:gallery:v1'
const HOME_PAGE_CACHE_TTL_SECONDS = 600
const HOME_PAGE_GALLERY_CACHE_TTL_SECONDS = 60 * 60 * 24
const TOYHOUSE_IMPORT_ITEMS_PER_INSERT = 250
const HOME_PAGE_HEIGHT_CHART_TARGETS = [
    {
        name: 'ivo',
        image: {
            naturalHeight: 720,
            naturalWidth: 357,
            url: '/assets/home-height-ivo.webp',
        },
    },
    {
        name: 'luxor',
        image: {
            naturalHeight: 720,
            naturalWidth: 387,
            url: '/assets/home-height-luxor.webp',
        },
    },
] as const

export type HomePageStats = {
    users: number
    characters: number
    mediaItems: number
}

export type HomePageGalleryImage = {
    id: string
    alt: string
    fallbackSrc?: string | null
    height: number
    href: string
    src: string
    width: number
}

export type HomePageDiscoverCharacter = {
    id: string
    userId: string
    name: string
    ownerUsername: string
    profileImageKey: string
    previewMediaId: string
    previewImageKey: string
    previewThumbnailImageKey: string | null
    previewThumbnailContentType: string
    previewContentType: string | null
    previewArtist: string
    imageCount: number
}

export type HomePageHeightChartCharacter = {
    id: string
    name: string
    ownerUsername: string
    heightMeters: number
    image: {
        naturalHeight: number
        naturalWidth: number
        url: string
    }
    calibration: {
        footIsVirtual: boolean
        footYPercent: number
        headYPercent: number
    }
}

async function getHomePageStats(db: D1Database): Promise<HomePageStats> {
    const [users, characters, mediaItems] = await Promise.all([
        getTableCount(db, 'users'),
        getTableCount(db, 'characters'),
        getTableCount(db, 'character_media'),
    ])

    return {users, characters, mediaItems}
}

export async function getCachedHomePageStats(cache: KVNamespace | undefined, db: D1Database): Promise<HomePageStats> {
    const cached = await getCachedJson<HomePageStats>(cache, HOME_PAGE_STATS_CACHE_KEY)

    if (isHomePageStats(cached)) {
        return cached
    }

    const stats = await getHomePageStats(db)
    await putCachedJson(cache, HOME_PAGE_STATS_CACHE_KEY, stats)

    return stats
}

export async function getCachedHomePageDiscoverCharacters(
    cache: KVNamespace | undefined,
    db: D1Database,
): Promise<HomePageDiscoverCharacter[]> {
    const cached = await getCachedJson<HomePageDiscoverCharacter[]>(cache, HOME_PAGE_DISCOVER_CACHE_KEY)

    if (Array.isArray(cached) && cached.every(isHomePageDiscoverCharacter)) {
        return cached
    }

    const characters = await getDiscoverCharacters(db)
    await putCachedJson(cache, HOME_PAGE_DISCOVER_CACHE_KEY, characters)

    return characters
}

export async function getCachedHomePageGalleryImages(
    cache: KVNamespace | undefined,
    db: D1Database,
    mediaBaseUrl: string,
): Promise<HomePageGalleryImage[]> {
    const cached = await getCachedJson<HomePageGalleryImage[]>(cache, HOME_PAGE_GALLERY_CACHE_KEY)

    if (Array.isArray(cached) && cached.every(isHomePageGalleryImage)) {
        return cached
    }

    const images = await getHomePageGalleryImages(db, mediaBaseUrl)
    await putCachedJson(cache, HOME_PAGE_GALLERY_CACHE_KEY, images, HOME_PAGE_GALLERY_CACHE_TTL_SECONDS)

    return images
}

async function getDiscoverCharacters(db: D1Database): Promise<HomePageDiscoverCharacter[]> {
    const result = await db
        .prepare(
            `WITH approved_sfw_media AS (SELECT id,
                                            character_id,
                                            sfw_image_key,
                                             sfw_preview_image_key,
                                             sfw_preview_content_type,
                                            sfw_content_type,
                                            sfw_artist,
                                            sfw_homepage_allowed
                                     FROM character_media
                                     WHERE sfw_image_key IS NOT NULL
                                       AND sfw_review_status = 'approved'
                                       AND sfw_approved_at IS NOT NULL
                                       AND sfw_approved_at >= updated_at),
              character_image_counts AS (SELECT character_id,
                                                SUM(
                                                        CASE WHEN sfw_image_key IS NOT NULL THEN 1 ELSE 0 END
                                                            + CASE WHEN nsfw_image_key IS NOT NULL THEN 1 ELSE 0 END
                                                ) AS image_count
                                         FROM character_media
                                         WHERE sfw_image_key IS NOT NULL
                                            OR nsfw_image_key IS NOT NULL
                                         GROUP BY character_id),
              eligible_characters AS (SELECT characters.id,
                                             characters.user_id,
                                             characters.name,
                                             characters.profile_image_key,
                                             users.username AS owner_username,
                                             character_image_counts.image_count
                                      FROM characters
                                               INNER JOIN users ON users.id = characters.user_id
                                               INNER JOIN character_image_counts
                                                          ON character_image_counts.character_id = characters.id
                                               INNER JOIN approved_sfw_media
                                                          ON approved_sfw_media.character_id = characters.id
                                      GROUP BY characters.id,
                                               characters.user_id,
                                               characters.name,
                                               characters.profile_image_key,
                                               users.username,
                                               character_image_counts.image_count
                                      HAVING COUNT(approved_sfw_media.id) >= 5
                                         AND
                                          SUM(CASE WHEN approved_sfw_media.sfw_homepage_allowed = 1 THEN 1 ELSE 0 END) >=
                                          1
                                      ORDER BY RANDOM()
                                      LIMIT 6)
         SELECT eligible_characters.id,
                eligible_characters.user_id,
                eligible_characters.name,
                eligible_characters.profile_image_key,
                eligible_characters.owner_username,
                eligible_characters.image_count,
                preview_media.id                    AS preview_media_id,
                preview_media.sfw_image_key         AS preview_image_key,
                preview_media.sfw_preview_image_key AS preview_thumbnail_image_key,
                preview_media.sfw_preview_content_type AS preview_thumbnail_content_type,
                preview_media.sfw_content_type      AS preview_content_type,
                preview_media.sfw_artist            AS preview_artist
         FROM eligible_characters
                  INNER JOIN approved_sfw_media AS preview_media
                             ON preview_media.id = (SELECT id
                                                    FROM approved_sfw_media
                                                    WHERE character_id = eligible_characters.id
                                                      AND sfw_homepage_allowed = 1
                                                    ORDER BY RANDOM()
                                                    LIMIT 1)`,
        )
        .all<{
            id: string
            user_id: string
            name: string
            profile_image_key: string
            owner_username: string
            image_count: number | string
            preview_media_id: string
            preview_image_key: string
            preview_thumbnail_image_key: string | null
            preview_thumbnail_content_type: string
            preview_content_type: string | null
            preview_artist: string | null
        }>()

    return (result.results ?? []).map((character) => ({
        id: character.id,
        userId: character.user_id,
        name: character.name,
        ownerUsername: character.owner_username,
        profileImageKey: character.profile_image_key,
        previewMediaId: character.preview_media_id,
        previewImageKey: character.preview_image_key,
        previewThumbnailImageKey: character.preview_thumbnail_image_key ?? null,
        previewThumbnailContentType: character.preview_thumbnail_content_type,
        previewContentType: character.preview_content_type ?? 'image/png',
        previewArtist: character.preview_artist ?? '',
        imageCount: Number(character.image_count) || 0,
    }))
}

async function getHomePageGalleryImages(db: D1Database, mediaBaseUrl: string): Promise<HomePageGalleryImage[]> {
    const result = await db
        .prepare(
            `SELECT character_media.id,
                character_media.user_id,
                character_media.character_id,
                character_media.sfw_image_key,
                character_media.sfw_preview_image_key,
                character_media.sfw_preview_content_type,
                character_media.sfw_content_type,
                character_media.sfw_width,
                character_media.sfw_height,
                character_media.sfw_preview_width,
                character_media.sfw_preview_height,
                character_media.sfw_artist,
                characters.name AS character_name,
                users.username  AS owner_username
         FROM character_media
                  INNER JOIN characters ON characters.id = character_media.character_id
                  INNER JOIN users ON users.id = characters.user_id
         WHERE character_media.sfw_review_status = 'approved'
           AND character_media.sfw_homepage_allowed = 1
           AND character_media.sfw_preview_image_key IS NOT NULL
         ORDER BY RANDOM()
         LIMIT 90`,
        )
        .all<{
            id: string
            user_id: string
            character_id: string
            sfw_image_key: string | null
            sfw_preview_image_key: string | null
            sfw_preview_content_type: string
            sfw_content_type: string | null
            sfw_width: number | null
            sfw_height: number | null
            sfw_preview_width: number | null
            sfw_preview_height: number | null
            sfw_artist: string | null
            character_name: string | null
            owner_username: string | null
        }>()

    const images = (result.results ?? [])
        .filter(
            (
                image,
            ): image is typeof image & {
                sfw_preview_image_key: string
            } => Boolean(image.sfw_preview_image_key),
        )
        .map((image) => {
            const artist = image.sfw_artist?.trim() || 'an unknown artist'
            const characterName = image.character_name?.trim() || 'character'
            const ownerUsername = image.owner_username?.trim() || 'unknown'
            const width = image.sfw_preview_width ?? image.sfw_width ?? 512
            const height = image.sfw_preview_height ?? image.sfw_height ?? 512

            return {
                id: image.id,
                alt: `${characterName} gallery art by ${artist}`,
                fallbackSrc: image.sfw_image_key
                    ? characterMediaImageUrl(
                          mediaBaseUrl,
                          image.user_id,
                          image.character_id,
                          image.id,
                          image.sfw_image_key,
                          'sfw',
                          image.sfw_content_type,
                      )
                    : null,
                height,
                href: characterProfileUrl(ownerUsername, characterName),
                src: characterMediaPreviewImageUrl(
                    mediaBaseUrl,
                    image.user_id,
                    image.character_id,
                    image.id,
                    image.sfw_preview_image_key,
                    'sfw',
                    image.sfw_preview_content_type,
                ),
                width,
            }
        })

    return shuffleHomePageGalleryImages(selectHomePageGalleryImageMix(images))
}

type HomePageHeightChartRow = {
    id: string
    name: string
    user_id: string
    username: string
    height_chart_json: string
}

type HomePageHeightChartJson = {
    version: 1
    height: {
        meters: number
    }
    image: {
        key: string
        contentType: string
        naturalWidth: number
        naturalHeight: number
    } | null
    calibration: {
        headYPercent: number
        footYPercent: number
        footIsVirtual: boolean
        nameTagXPercent: number
    }
}

export async function getHomePageHeightChartCharacters(db: D1Database): Promise<HomePageHeightChartCharacter[]> {
    const result = await db
        .prepare(
            `SELECT characters.id,
                characters.name,
                characters.user_id,
                characters.height_chart_json,
                users.username
         FROM characters
                  INNER JOIN users ON users.id = characters.user_id
         WHERE lower(users.username) = ?
           AND characters.height_chart_json <> ''
           AND (
             lower(characters.name) LIKE ? ESCAPE '\\'
                 OR lower(characters.name) LIKE ? ESCAPE '\\'
             )
         ORDER BY lower(characters.name)
         LIMIT 12`,
        )
        .bind('razeth', '%ivo%', '%luxor%')
        .all<HomePageHeightChartRow>()

    const rows = result.results ?? []
    const selected: HomePageHeightChartCharacter[] = []
    const selectedIds = new Set<string>()

    for (const target of HOME_PAGE_HEIGHT_CHART_TARGETS) {
        const candidate = rows
            .map((row) => ({
                row,
                score: targetNameScore(row.name, target.name),
                chart: parseHomePageHeightChartJson(row.height_chart_json),
            }))
            .filter(
                (
                    item,
                ): item is typeof item & {
                    chart: HomePageHeightChartJson & {image: NonNullable<HomePageHeightChartJson['image']>}
                    score: number
                } => item.score !== null && Boolean(item.chart?.image) && !selectedIds.has(item.row.id),
            )
            .sort((a, b) => a.score - b.score || a.row.name.localeCompare(b.row.name))
            .at(0)

        if (!candidate) {
            continue
        }

        selectedIds.add(candidate.row.id)
        selected.push({
            id: candidate.row.id,
            name: candidate.row.name,
            ownerUsername: candidate.row.username,
            heightMeters: candidate.chart.height.meters,
            image: target.image,
            calibration: candidate.chart.calibration,
        })
    }

    return selected
}

function targetNameScore(characterName: string, targetName: string): number | null {
    const normalizedName = characterName.trim().toLowerCase()
    const tokens = normalizedName.split(/[^a-z0-9]+/).filter(Boolean)

    if (normalizedName === targetName) {
        return 0
    }

    if (tokens.includes(targetName)) {
        return 1
    }

    return normalizedName.includes(targetName) ? 2 : null
}

function parseHomePageHeightChartJson(value: string | null | undefined): HomePageHeightChartJson | null {
    const chart = parseHeightChartJson(value)

    if (!chart?.image || chart.height.meters <= 0 || chart.calibration.footYPercent <= chart.calibration.headYPercent) {
        return null
    }

    return chart
}

function selectHomePageGalleryImageMix(images: HomePageGalleryImage[]): HomePageGalleryImage[] {
    const unused = new Set(images.map((image) => image.id))
    const groups = {
        tall: images.filter((image) => image.height / Math.max(1, image.width) >= 1.2),
        wide: images.filter((image) => image.width / Math.max(1, image.height) >= 1.2),
        square: images.filter((image) => {
            const ratio = image.width / Math.max(1, image.height)

            return ratio > 0.8 && ratio < 1.2
        }),
    }
    const pattern: Array<keyof typeof groups> = [
        'tall',
        'wide',
        'tall',
        'square',
        'wide',
        'tall',
        'wide',
        'square',
        'tall',
        'wide',
        'tall',
        'square',
        'wide',
        'tall',
        'wide',
        'tall',
        'square',
        'wide',
        'tall',
        'wide',
        'square',
    ]
    const selected: HomePageGalleryImage[] = []

    for (const groupName of pattern) {
        const candidate = groups[groupName].find((image) => unused.has(image.id)) ?? images.find((image) => unused.has(image.id))

        if (!candidate) {
            break
        }

        unused.delete(candidate.id)
        selected.push(candidate)
    }

    return selected
}

function shuffleHomePageGalleryImages(images: HomePageGalleryImage[]): HomePageGalleryImage[] {
    const shuffled = images.slice()

    for (let index = shuffled.length - 1; index > 0; index -= 1) {
        const swapIndex = Math.floor(Math.random() * (index + 1))
        const current = shuffled[index]
        const swap = shuffled[swapIndex]

        if (!current || !swap) {
            continue
        }

        shuffled[index] = swap
        shuffled[swapIndex] = current
    }

    return shuffled
}

async function getTableCount(db: D1Database, tableName: 'users' | 'characters' | 'character_media'): Promise<number> {
    const row = await db
        .prepare(`SELECT COUNT(*) AS count
                                  FROM ${tableName}`)
        .first<{count: number | string | null}>()
    const count = Number(row?.count ?? 0)

    return Number.isFinite(count) ? count : 0
}

async function getCachedJson<T>(cache: KVNamespace | undefined, key: string): Promise<T | null> {
    if (!cache) {
        return null
    }

    try {
        return await cache.get<T>(key, 'json')
    } catch {
        return null
    }
}

async function putCachedJson(
    cache: KVNamespace | undefined,
    key: string,
    value: unknown,
    expirationTtl = HOME_PAGE_CACHE_TTL_SECONDS,
): Promise<void> {
    if (!cache) {
        return
    }

    try {
        await cache.put(key, JSON.stringify(value), {expirationTtl})
    } catch {
        // Homepage cache misses should not block rendering.
    }
}

function isHomePageStats(value: unknown): value is HomePageStats {
    if (!value || typeof value !== 'object') {
        return false
    }

    const stats = value as Record<string, unknown>

    return Number.isFinite(stats.users) && Number.isFinite(stats.characters) && Number.isFinite(stats.mediaItems)
}

function isHomePageDiscoverCharacter(value: unknown): value is HomePageDiscoverCharacter {
    if (!value || typeof value !== 'object') {
        return false
    }

    const character = value as Record<string, unknown>

    return (
        typeof character.id === 'string' &&
        typeof character.userId === 'string' &&
        typeof character.name === 'string' &&
        typeof character.ownerUsername === 'string' &&
        typeof character.profileImageKey === 'string' &&
        typeof character.previewMediaId === 'string' &&
        typeof character.previewImageKey === 'string' &&
        (typeof character.previewThumbnailImageKey === 'string' || character.previewThumbnailImageKey === null) &&
        (typeof character.previewContentType === 'string' || character.previewContentType === null) &&
        typeof character.previewArtist === 'string' &&
        Number.isFinite(character.imageCount)
    )
}

function isHomePageGalleryImage(value: unknown): value is HomePageGalleryImage {
    if (!value || typeof value !== 'object') {
        return false
    }

    const image = value as Record<string, unknown>

    return (
        typeof image.id === 'string' &&
        typeof image.alt === 'string' &&
        (typeof image.fallbackSrc === 'string' || image.fallbackSrc === null || image.fallbackSrc === undefined) &&
        typeof image.height === 'number' &&
        Number.isFinite(image.height) &&
        typeof image.href === 'string' &&
        typeof image.src === 'string' &&
        typeof image.width === 'number' &&
        Number.isFinite(image.width)
    )
}
