export function absoluteUrl(siteUrl: string, path: string): string {
    return new URL(path, siteUrl).toString()
}

export function compactDescription(value: string, fallback: string): string {
    const description = value.replace(/\s+/g, ' ').trim() || fallback

    return description.length > 160 ? `${description.slice(0, 157).trimEnd()}...` : description
}

export function formatCount(value: number): string {
    return Math.max(0, value).toLocaleString('en-US')
}

export function homePageDescription(stats: {mediaItems: number}): string {
    return `Hosting over ${formatCount(stats.mediaItems)} images`
}

const PROFILE_FALLBACK_SOCIAL_IMAGE_PATH = '/assets/myocbanner.webp'
const PROFILE_FALLBACK_SOCIAL_IMAGE_ALT = 'MyOC original-character gallery'

export function profileSocialImageUrl(data: {
    profileImageUrl: string
    profileUser: {profilePhotoKey: string | null}
    siteUrl: string
}): string {
    return data.profileUser.profilePhotoKey ? data.profileImageUrl : absoluteUrl(data.siteUrl, PROFILE_FALLBACK_SOCIAL_IMAGE_PATH)
}

export function profileSocialImageAlt(data: {profileUser: {profilePhotoKey: string | null; username: string}}): string {
    return data.profileUser.profilePhotoKey ? `${data.profileUser.username} profile photo` : PROFILE_FALLBACK_SOCIAL_IMAGE_ALT
}
