import type {RecentMediaItem} from '@myoc/server/recentFeed'

const RECENT_MAX_TILES_PER_ROW = 5

export type RecentMediaGroup = {
    id: string
    key: string
    items: RecentMediaItem[]
}

export function groupSequentialRecentMediaItems(items: RecentMediaItem[]): RecentMediaGroup[] {
    const groups: RecentMediaGroup[] = []

    for (const item of items) {
        const lastGroup = groups.at(-1)

        if (lastGroup?.key === item.groupId) {
            lastGroup.items.push(item)
        } else {
            groups.push({id: item.id, items: [item], key: item.groupId})
        }
    }

    return groups
}

export function recentMinimumTilesPerRow(innerWidth: number): number {
    if (innerWidth >= 1280) return 4
    if (innerWidth >= 1024) return 3
    if (innerWidth >= 768) return 2
    return 1
}

/** @internal Row-size split used by the recent layout and its tests. */
export function recentRowSizes(itemCount: number, minimumRowSize: number, maximumRowSize = RECENT_MAX_TILES_PER_ROW): number[] {
    if (itemCount === 0) return []
    const rowCount = Math.max(1, Math.ceil(itemCount / maximumRowSize))
    const balancedMinimum = Math.floor(itemCount / rowCount)
    if (balancedMinimum < minimumRowSize && itemCount > maximumRowSize) {
        return [maximumRowSize, ...recentRowSizes(itemCount - maximumRowSize, minimumRowSize, maximumRowSize)]
    }
    const largerRowCount = itemCount % rowCount
    return Array.from({length: rowCount}, (_, rowIndex) => balancedMinimum + (rowIndex < largerRowCount ? 1 : 0))
}

type RecentExpandedStack = {
    expanded: true
    group: RecentMediaGroup
}

export type RecentLayoutEntry =
    | {kind: 'card'; item: RecentMediaItem; stack?: RecentExpandedStack}
    | {group: RecentMediaGroup; head: RecentMediaItem; kind: 'stack'}

export function recentLayoutEntries(groups: RecentMediaGroup[], expandedKeys: Set<string>): RecentLayoutEntry[] {
    const entries: RecentLayoutEntry[] = []

    for (const group of groups) {
        const head = group.items[0]

        if (!head) {
            continue
        }

        if (group.items.length > 1 && !expandedKeys.has(group.id)) {
            entries.push({group, head, kind: 'stack'})
        } else {
            group.items.forEach((item, index) => {
                entries.push(
                    index === 0 && group.items.length > 1 ? {item, kind: 'card', stack: {expanded: true, group}} : {item, kind: 'card'},
                )
            })
        }
    }

    return entries
}

export function chunkRecentLayoutEntries(
    entries: RecentLayoutEntry[],
    minimumRowSize: number,
    frozenRowSizes: readonly number[] = [],
): RecentLayoutEntry[][] {
    const rows: RecentLayoutEntry[][] = []
    let index = 0

    for (const frozenSize of frozenRowSizes) {
        if (index >= entries.length || frozenSize <= 0) {
            break
        }

        const end = Math.min(index + frozenSize, entries.length)
        rows.push(entries.slice(index, end))
        index = end
    }

    const remaining = entries.slice(index)
    for (const size of recentRowSizes(remaining.length, minimumRowSize)) {
        rows.push(remaining.slice(0, size))
        remaining.splice(0, size)
    }

    return rows
}
