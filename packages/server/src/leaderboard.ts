const LEADERBOARD_CACHE_KEY = 'leaderboard:daily:v1'

type LeaderboardUserBaseEntry = {
    rank: number
    userId: string
    username: string
    profilePhotoKey: string | null
}

export type LeaderboardUserCharacterEntry = LeaderboardUserBaseEntry & {
    characterCount: number
}

export type LeaderboardUserImageEntry = LeaderboardUserBaseEntry & {
    imageCount: number
}

export type LeaderboardUserDataEntry = LeaderboardUserBaseEntry & {
    bytes: number
    monthlyStorageCostUsd: number
}

export type LeaderboardTopUserEntry = LeaderboardUserBaseEntry & {
    characterCount: number
    imageCount: number
    bytes: number
    monthlyStorageCostUsd: number
}

export type LeaderboardCharacterDataEntry = {
    rank: number
    characterId: string
    userId: string
    name: string
    ownerUsername: string
    profileImageKey: string
    bytes: number
    monthlyStorageCostUsd: number
}

export type LeaderboardSnapshot = {
    version: 1
    generatedAt: string
    costPerGbMonthUsd: number
    totalManagedBytes: number
    totalUsers: number
    totalCharacters: number
    totalImages: number
    topUsers: LeaderboardTopUserEntry[]
    usersByCharacters: LeaderboardUserCharacterEntry[]
    usersByImages: LeaderboardUserImageEntry[]
    usersByData: LeaderboardUserDataEntry[]
    charactersByData: LeaderboardCharacterDataEntry[]
}

export const LEADERBOARD_SNAPSHOT_CACHE_KEY = LEADERBOARD_CACHE_KEY

export async function getLeaderboardSnapshot(cache: KVNamespace | undefined): Promise<LeaderboardSnapshot | null> {
    if (!cache) {
        return null
    }

    try {
        const snapshot = await cache.get<unknown>(LEADERBOARD_CACHE_KEY, 'json')
        return isLeaderboardSnapshot(snapshot) ? snapshot : null
    } catch {
        return null
    }
}

function isLeaderboardSnapshot(value: unknown): value is LeaderboardSnapshot {
    if (!isRecord(value)) {
        return false
    }

    return (
        value.version === 1 &&
        typeof value.generatedAt === 'string' &&
        Number.isFinite(value.costPerGbMonthUsd) &&
        Number.isFinite(value.totalManagedBytes) &&
        Number.isFinite(value.totalUsers) &&
        Number.isFinite(value.totalCharacters) &&
        Number.isFinite(value.totalImages) &&
        Array.isArray(value.topUsers) &&
        value.topUsers.every(isTopUserEntry) &&
        Array.isArray(value.usersByCharacters) &&
        value.usersByCharacters.every(isUserCharacterEntry) &&
        Array.isArray(value.usersByImages) &&
        value.usersByImages.every(isUserImageEntry) &&
        Array.isArray(value.usersByData) &&
        value.usersByData.every(isUserDataEntry) &&
        Array.isArray(value.charactersByData) &&
        value.charactersByData.every(isCharacterDataEntry)
    )
}

function isUserBaseEntry(value: unknown): value is LeaderboardUserBaseEntry {
    if (!isRecord(value)) {
        return false
    }

    return (
        Number.isFinite(value.rank) &&
        typeof value.userId === 'string' &&
        typeof value.username === 'string' &&
        (typeof value.profilePhotoKey === 'string' || value.profilePhotoKey === null)
    )
}

function isUserCharacterEntry(value: unknown): value is LeaderboardUserCharacterEntry {
    if (!isUserBaseEntry(value) || !isRecord(value)) {
        return false
    }

    const entry = value as Record<string, unknown>
    return Number.isFinite(entry.characterCount)
}

function isUserImageEntry(value: unknown): value is LeaderboardUserImageEntry {
    if (!isUserBaseEntry(value) || !isRecord(value)) {
        return false
    }

    const entry = value as Record<string, unknown>
    return Number.isFinite(entry.imageCount)
}

function isUserDataEntry(value: unknown): value is LeaderboardUserDataEntry {
    if (!isUserBaseEntry(value) || !isRecord(value)) {
        return false
    }

    const entry = value as Record<string, unknown>
    return Number.isFinite(entry.bytes) && Number.isFinite(entry.monthlyStorageCostUsd)
}

function isTopUserEntry(value: unknown): value is LeaderboardTopUserEntry {
    if (!isUserBaseEntry(value) || !isRecord(value)) {
        return false
    }

    const entry = value as Record<string, unknown>

    return (
        Number.isFinite(entry.characterCount) &&
        Number.isFinite(entry.imageCount) &&
        Number.isFinite(entry.bytes) &&
        Number.isFinite(entry.monthlyStorageCostUsd)
    )
}

function isCharacterDataEntry(value: unknown): value is LeaderboardCharacterDataEntry {
    if (!isRecord(value)) {
        return false
    }

    return (
        Number.isFinite(value.rank) &&
        typeof value.characterId === 'string' &&
        typeof value.userId === 'string' &&
        typeof value.name === 'string' &&
        typeof value.ownerUsername === 'string' &&
        typeof value.profileImageKey === 'string' &&
        Number.isFinite(value.bytes) &&
        Number.isFinite(value.monthlyStorageCostUsd)
    )
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}
