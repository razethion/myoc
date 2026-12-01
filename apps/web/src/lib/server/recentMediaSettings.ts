import type {CurrentUser} from '@myoc/server/session'

export type RecentMediaVisibilityQuery = {
    nsfw?: 'true' | 'false'
    unapproved?: 'true' | 'false'
}

export async function resolveRecentMediaSettings(
    query: RecentMediaVisibilityQuery,
    readViewer: () => Promise<CurrentUser | null>,
    hasSessionCookie: boolean,
): Promise<{showNsfw: boolean; showUnapproved: boolean}> {
    const needsAccountDefaults = query.nsfw === undefined || query.unapproved === undefined
    const currentUser = needsAccountDefaults && hasSessionCookie ? await readViewer() : null

    return {
        showNsfw: query.nsfw === undefined ? Boolean(currentUser?.displayNsfwMedia) : query.nsfw === 'true',
        showUnapproved: query.unapproved === undefined ? currentUser?.showUnapprovedMedia !== false : query.unapproved === 'true',
    }
}
