function mediaUrlForKey(baseUrl: string, key: string): string {
    let end = baseUrl.length
    while (end > 0 && baseUrl[end - 1] === '/') {
        end -= 1
    }
    const encodedKey = key.split('/').map(encodeURIComponent).join('/')

    return `${baseUrl.slice(0, end)}/${encodedKey}`
}

export function profilePhotoObjectKey(userId: string, profilePhotoKey: string): string {
    return `users/${userId}/profile/${generatedImageFileName(profilePhotoKey)}`
}

export function profilePhotoUrl(baseUrl: string, userId: string, profilePhotoKey: string): string {
    return mediaUrlForKey(baseUrl, profilePhotoObjectKey(userId, profilePhotoKey))
}

export function characterProfileImageObjectKey(userId: string, characterId: string, profileImageKey: string): string {
    return `characters/${userId}/${characterId}/profile/${generatedImageFileName(profileImageKey)}`
}

export function characterProfileImageUrl(baseUrl: string, userId: string, characterId: string, profileImageKey: string): string {
    return mediaUrlForKey(baseUrl, characterProfileImageObjectKey(userId, characterId, profileImageKey))
}

export function characterFolderImageObjectKey(userId: string, folderId: string, folderImageKey: string): string {
    return `characters/${userId}/folders/${folderId}/image/${generatedImageFileName(folderImageKey)}`
}

export function characterFolderImageUrl(baseUrl: string, userId: string, folderId: string, folderImageKey: string): string {
    return mediaUrlForKey(baseUrl, characterFolderImageObjectKey(userId, folderId, folderImageKey))
}

export function characterMediaImageObjectKey(
    userId: string,
    characterId: string,
    mediaId: string,
    imageKey: string,
    rating: 'sfw' | 'nsfw',
    contentType: string | null | undefined = 'image/png',
): string {
    return `characters/${userId}/${characterId}/media/${mediaId}/${rating}/${imageKey}.${extensionForImageContentType(contentType)}`
}

export function characterMediaPreviewImageObjectKey(
    userId: string,
    characterId: string,
    mediaId: string,
    imageKey: string,
    rating: 'sfw' | 'nsfw',
    contentType: string | null | undefined = 'image/webp',
): string {
    return `characters/${userId}/${characterId}/media/${mediaId}/${rating}/preview/${imageKey}.${extensionForImageContentType(contentType)}`
}

export function characterMediaNsfwBlurImageObjectKey(
    userId: string,
    characterId: string,
    mediaId: string,
    imageKey: string,
    contentType: string | null | undefined = 'image/webp',
): string {
    return `characters/${userId}/${characterId}/media/${mediaId}/nsfw/blur/${imageKey}.${extensionForImageContentType(contentType)}`
}

export function characterHeightChartImageObjectKey(
    userId: string,
    characterId: string,
    imageKey: string,
    contentType: string | null | undefined = 'image/png',
): string {
    return `characters/${userId}/${characterId}/height-chart/${imageKey}.${extensionForImageContentType(contentType)}`
}

export function characterHeightChartImageUrl(
    baseUrl: string,
    userId: string,
    characterId: string,
    imageKey: string,
    contentType: string | null | undefined = 'image/png',
): string {
    return mediaUrlForKey(baseUrl, characterHeightChartImageObjectKey(userId, characterId, imageKey, contentType))
}

export function characterMediaImageUrl(
    baseUrl: string,
    userId: string,
    characterId: string,
    mediaId: string,
    imageKey: string,
    rating: 'sfw' | 'nsfw',
    contentType: string | null | undefined = 'image/png',
): string {
    return mediaUrlForKey(baseUrl, characterMediaImageObjectKey(userId, characterId, mediaId, imageKey, rating, contentType))
}

export function characterMediaPreviewImageUrl(
    baseUrl: string,
    userId: string,
    characterId: string,
    mediaId: string,
    imageKey: string,
    rating: 'sfw' | 'nsfw',
    contentType: string | null | undefined = 'image/webp',
): string {
    return mediaUrlForKey(baseUrl, characterMediaPreviewImageObjectKey(userId, characterId, mediaId, imageKey, rating, contentType))
}

export function characterMediaNsfwBlurImageUrl(
    baseUrl: string,
    userId: string,
    characterId: string,
    mediaId: string,
    imageKey: string,
    contentType: string | null | undefined = 'image/webp',
): string {
    return mediaUrlForKey(baseUrl, characterMediaNsfwBlurImageObjectKey(userId, characterId, mediaId, imageKey, contentType))
}

export function isAnimatedImageContentType(contentType: string | null | undefined): boolean {
    return (contentType ?? '').toLowerCase() === 'image/gif'
}

function extensionForImageContentType(contentType: string | null | undefined): string {
    switch ((contentType ?? 'image/png').toLowerCase()) {
        case 'image/jpeg':
            return 'jpg'
        case 'image/gif':
            return 'gif'
        case 'image/webp':
            return 'webp'
        case 'image/avif':
            return 'avif'
        default:
            return 'png'
    }
}

function generatedImageFileName(key: string): string {
    return key.startsWith('avif-') ? `${key}.avif` : `${key}.webp`
}
