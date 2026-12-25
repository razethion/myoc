import {fallbackAvatarDataUrl} from './avatar'
import {
    characterMediaImageUrl,
    characterMediaNsfwBlurImageUrl,
    characterMediaPreviewImageUrl,
    isAnimatedImageContentType,
    profilePhotoUrl,
} from './media/url'
import type {ProfileGalleryTab, ProfileMedia} from './profilePages'

export const GALLERY_MAX_IMAGES_PER_ROW = 5

export function chunkGalleryItems<T>(items: T[], maxItemsPerRow = GALLERY_MAX_IMAGES_PER_ROW): T[][] {
    if (items.length === 0) {
        return []
    }

    const chunks: T[][] = []

    for (let index = 0; index < items.length; index += maxItemsPerRow) {
        chunks.push(items.slice(index, index + maxItemsPerRow))
    }

    return chunks
}

export function shouldForceGalleryRowFullWidth(
    row: {mediaIds: readonly unknown[]; forceFullWidth?: boolean},
    rowIndex: number,
    rowCount: number,
): boolean {
    return row.mediaIds.length === 1 && (rowIndex < rowCount - 1 || row.forceFullWidth === true)
}

export type GalleryMediaVariant = {
    rating: 'sfw' | 'nsfw'
    artist: string
    imageAlt: string
    displayHeight: number | null
    displayPreviewUrl: string | null
    displayUrl: string
    displayWidth: number | null
}

export type GalleryDisplayMedia = ProfileMedia & {
    artist: string
    imageAlt: string
    displayHeight: number
    displayPreviewUrl: string | null
    displayUrl: string
    displayWidth: number
    isNsfw: boolean
    isNsfwHidden: boolean
    nsfwArtist: string
    nsfwDisplayHeight: number | null
    nsfwDisplayPreviewUrl: string | null
    nsfwDisplayUrl: string | null
    nsfwDisplayWidth: number | null
    nsfwImageAlt: string | null
    safeDisplayHeight: number | null
    safeDisplayIsNsfwHidden: boolean
    safeDisplayPreviewUrl: string | null
    safeDisplayTitle: string
    safeDisplayUrl: string
    safeDisplayWidth: number | null
    safeImageAlt: string
}

export type GalleryDisplayCharacter = {
    userId: string
    id: string
}

export type GallerySafeMediaDisplay = {
    displayHeight: number | null
    displayPreviewUrl: string | null
    displayTitle: string
    displayUrl: string
    displayWidth: number | null
    imageAlt: string
    isNsfwHidden: boolean
}

export function hiddenNsfwPlaceholderUrl(): string {
    return 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 9%22%3E%3Crect width=%2216%22 height=%229%22 fill=%22%23232323%22/%3E%3C/svg%3E'
}

export function preferredArtist(primary: string, fallback: string): string {
    return primary || fallback || 'Unknown artist'
}

export function imageAltForArtist(artist: string): string {
    return artist === 'Unknown artist' ? 'Character media by an unknown artist' : `Character media by ${artist}`
}

export function positiveDimension(value: number | null): number | null {
    return value !== null && value > 0 ? value : null
}

export function createSfwDisplayVariant(
    media: ProfileMedia,
    character: GalleryDisplayCharacter,
    mediaBaseUrl: string,
): GalleryMediaVariant | null {
    if (!media.sfwImageKey) {
        return null
    }

    const artist = preferredArtist(media.sfwArtist, media.nsfwArtist)
    return {
        rating: 'sfw',
        artist,
        imageAlt: imageAltForArtist(artist),
        displayHeight: positiveDimension(media.sfwHeight),
        displayPreviewUrl:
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
        displayUrl: characterMediaImageUrl(
            mediaBaseUrl,
            character.userId,
            character.id,
            media.id,
            media.sfwImageKey,
            'sfw',
            media.sfwContentType,
        ),
        displayWidth: positiveDimension(media.sfwWidth),
    }
}

export function createNsfwDisplayVariant(
    media: ProfileMedia,
    character: GalleryDisplayCharacter,
    mediaBaseUrl: string,
): GalleryMediaVariant | null {
    if (!media.nsfwImageKey) {
        return null
    }

    const artist = preferredArtist(media.nsfwArtist, media.sfwArtist)
    return {
        rating: 'nsfw',
        artist,
        imageAlt: imageAltForArtist(artist),
        displayHeight: positiveDimension(media.nsfwHeight),
        displayPreviewUrl:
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
        displayUrl: characterMediaImageUrl(
            mediaBaseUrl,
            character.userId,
            character.id,
            media.id,
            media.nsfwImageKey,
            'nsfw',
            media.nsfwContentType,
        ),
        displayWidth: positiveDimension(media.nsfwWidth),
    }
}

export function selectDisplayVariant(
    sfw: GalleryMediaVariant | null,
    nsfw: GalleryMediaVariant | null,
    displayNsfwMedia: boolean,
): GalleryMediaVariant | null {
    if (nsfw && (displayNsfwMedia || !sfw)) {
        return nsfw
    }

    return sfw ?? nsfw
}

export function createSafeMediaDisplay(
    media: ProfileMedia,
    character: GalleryDisplayCharacter,
    mediaBaseUrl: string,
    sfw: GalleryMediaVariant | null,
    nsfw: GalleryMediaVariant | null,
): GallerySafeMediaDisplay {
    if (sfw) {
        return {
            displayHeight: sfw.displayHeight,
            displayPreviewUrl: sfw.displayPreviewUrl,
            displayTitle: sfw.artist,
            displayUrl: sfw.displayUrl,
            displayWidth: sfw.displayWidth,
            imageAlt: sfw.imageAlt,
            isNsfwHidden: false,
        }
    }

    const hiddenNsfw = nsfw as GalleryMediaVariant
    const displayUrl = media.nsfwBlurImageKey
        ? characterMediaNsfwBlurImageUrl(
              mediaBaseUrl,
              character.userId,
              character.id,
              media.id,
              media.nsfwBlurImageKey,
              media.nsfwBlurContentType,
          )
        : hiddenNsfwPlaceholderUrl()

    return {
        displayHeight: positiveDimension(media.nsfwPreviewHeight ?? media.nsfwHeight),
        displayPreviewUrl: null,
        displayTitle: hiddenNsfw.artist,
        displayUrl,
        displayWidth: positiveDimension(media.nsfwPreviewWidth ?? media.nsfwWidth),
        imageAlt: hiddenNsfw.imageAlt,
        isNsfwHidden: true,
    }
}

function createDisplayMedia(
    media: ProfileMedia,
    selected: GalleryMediaVariant,
    safe: GallerySafeMediaDisplay,
    nsfw: GalleryMediaVariant | null,
    display: Pick<
        GalleryDisplayMedia,
        'displayHeight' | 'displayPreviewUrl' | 'displayUrl' | 'displayWidth' | 'imageAlt' | 'isNsfw' | 'isNsfwHidden'
    >,
): GalleryDisplayMedia {
    return {
        ...media,
        ...display,
        artist: selected.artist,
        nsfwArtist: nsfw?.artist ?? preferredArtist(media.nsfwArtist, media.sfwArtist),
        nsfwDisplayHeight: nsfw?.displayHeight ?? null,
        nsfwDisplayPreviewUrl: nsfw?.displayPreviewUrl ?? null,
        nsfwDisplayUrl: nsfw?.displayUrl ?? null,
        nsfwDisplayWidth: nsfw?.displayWidth ?? null,
        nsfwImageAlt: nsfw?.imageAlt ?? null,
        safeDisplayHeight: safe.displayHeight,
        safeDisplayIsNsfwHidden: safe.isNsfwHidden,
        safeDisplayPreviewUrl: safe.displayPreviewUrl,
        safeDisplayTitle: safe.displayTitle,
        safeDisplayUrl: safe.displayUrl,
        safeDisplayWidth: safe.displayWidth,
        safeImageAlt: safe.imageAlt,
    }
}

function createHiddenDisplayMedia(
    media: ProfileMedia,
    selected: GalleryMediaVariant,
    safe: GallerySafeMediaDisplay,
    nsfw: GalleryMediaVariant | null,
): GalleryDisplayMedia {
    return createDisplayMedia(media, selected, safe, nsfw, {
        displayHeight: safe.displayHeight ?? 1,
        displayPreviewUrl: safe.displayPreviewUrl,
        displayUrl: safe.displayUrl,
        displayWidth: safe.displayWidth ?? 1,
        imageAlt: safe.imageAlt,
        isNsfw: true,
        isNsfwHidden: true,
    })
}

function createVisibleDisplayMedia(
    media: ProfileMedia,
    selected: GalleryMediaVariant,
    safe: GallerySafeMediaDisplay,
    nsfw: GalleryMediaVariant | null,
): GalleryDisplayMedia {
    return createDisplayMedia(media, selected, safe, nsfw, {
        displayHeight: selected.displayHeight ?? 1,
        displayPreviewUrl: selected.displayPreviewUrl,
        displayUrl: selected.displayUrl,
        displayWidth: selected.displayWidth ?? 1,
        imageAlt: selected.imageAlt,
        isNsfw: selected.rating === 'nsfw',
        isNsfwHidden: false,
    })
}

export function displayMediaFor(
    media: ProfileMedia,
    character: GalleryDisplayCharacter,
    mediaBaseUrl: string,
    displayNsfwMedia: boolean,
): GalleryDisplayMedia | null {
    const sfw = createSfwDisplayVariant(media, character, mediaBaseUrl)
    const nsfw = createNsfwDisplayVariant(media, character, mediaBaseUrl)
    const selected = selectDisplayVariant(sfw, nsfw, displayNsfwMedia)

    if (!selected) {
        return null
    }

    const safe = createSafeMediaDisplay(media, character, mediaBaseUrl, sfw, nsfw)
    return selected.rating === 'nsfw' && !displayNsfwMedia
        ? createHiddenDisplayMedia(media, selected, safe, nsfw)
        : createVisibleDisplayMedia(media, selected, safe, nsfw)
}

export type GalleryVisualRow = {
    forceFullWidth: boolean
    mediaItems: GalleryDisplayMedia[]
}

export function galleryTabsForPage(galleryTabs: ProfileGalleryTab[], media: ProfileMedia[]): ProfileGalleryTab[] {
    if (galleryTabs.length > 0) {
        return galleryTabs
    }

    return [
        {
            id: 'default',
            name: 'default',
            rows: [
                {
                    id: 'default-row',
                    mediaIds: media.map((item) => item.id),
                    forceFullWidth: false,
                },
            ],
        },
    ]
}

function visualRowsForGalleryRow(
    row: ProfileGalleryTab['rows'][number],
    rowIndex: number,
    rowCount: number,
    mediaById: Map<string, GalleryDisplayMedia | null>,
): GalleryVisualRow[] {
    const rowMedia = row.mediaIds.map((mediaId) => mediaById.get(mediaId)).filter((item): item is GalleryDisplayMedia => Boolean(item))

    return chunkGalleryItems(rowMedia).map((mediaItems, index) => ({
        forceFullWidth:
            shouldForceGalleryRowFullWidth(row, rowIndex, rowCount) && rowMedia.length === 1 && mediaItems.length === 1 && index === 0,
        mediaItems,
    }))
}

export function visualRowsForTab(tab: ProfileGalleryTab, mediaById: Map<string, GalleryDisplayMedia | null>): GalleryVisualRow[] {
    if (tab.rows.length === 0) {
        const mediaItems = [...mediaById.values()].filter((item): item is GalleryDisplayMedia => Boolean(item))
        return chunkGalleryItems(mediaItems).map((items) => ({forceFullWidth: false, mediaItems: items}))
    }

    return tab.rows.flatMap((row, rowIndex) => visualRowsForGalleryRow(row, rowIndex, tab.rows.length, mediaById))
}

export function profileImageFor(user: {id: string; username: string; profilePhotoKey: string | null}, mediaBaseUrl: string): string {
    if (user.profilePhotoKey) {
        return profilePhotoUrl(mediaBaseUrl, user.id, user.profilePhotoKey)
    }

    return fallbackAvatarDataUrl(user.username)
}
