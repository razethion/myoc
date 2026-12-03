import type {RecentMediaItem} from '@myoc/server/recentFeed'
import {describe, expect, it} from 'vitest'
import {
    chunkRecentLayoutEntries,
    groupSequentialRecentMediaItems,
    recentLayoutEntries,
    recentMinimumTilesPerRow,
    recentRowSizes,
} from './recentFeedLayout'

function item(id: string, groupId: string): RecentMediaItem {
    return {
        alt: id,
        character: {avatarUrl: 'a', href: '/c', name: 'C'},
        groupId,
        height: 2,
        id,
        originalSrc: 'o',
        previewSrc: 'p',
        user: {avatarUrl: null, href: '/u', initial: 'U', username: 'u'},
        width: 1,
    }
}

describe('recent feed layout', () => {
    it('groups consecutive items by group id', () => {
        const groups = groupSequentialRecentMediaItems([item('a', 'g1'), item('b', 'g1'), item('c', 'g2'), item('d', 'g1')])
        expect(groups.map((group) => [group.key, group.items.map((entry) => entry.id)])).toEqual([
            ['g1', ['a', 'b']],
            ['g2', ['c']],
            ['g1', ['d']],
        ])
    })

    it('picks the minimum tiles per row from the viewport width', () => {
        expect(recentMinimumTilesPerRow(400)).toBe(1)
        expect(recentMinimumTilesPerRow(768)).toBe(2)
        expect(recentMinimumTilesPerRow(1024)).toBe(3)
        expect(recentMinimumTilesPerRow(1280)).toBe(4)
    })

    it('drops groups without items', () => {
        expect(recentLayoutEntries([{items: [], key: 'g'}], new Set())).toEqual([])
    })

    it('balances row sizes within the maximum row size', () => {
        expect(recentRowSizes(0, 4)).toEqual([])
        expect(recentRowSizes(3, 4)).toEqual([3])
        expect(recentRowSizes(10, 4)).toEqual([5, 5])
        expect(recentRowSizes(11, 4)).toEqual([5, 5, 1])
        expect(recentRowSizes(6, 4)).toEqual([5, 1])
        expect(recentRowSizes(7, 2)).toEqual([4, 3])
        expect(recentRowSizes(7, 2)).toEqual([4, 3])
    })

    it('collapses expanded stacks to one entry and keeps expanded groups flat', () => {
        const groups = groupSequentialRecentMediaItems([item('a', 'g1'), item('b', 'g1'), item('c', 'g2')])
        const collapsed = recentLayoutEntries(groups, new Set())
        expect(collapsed.map((entry) => entry.kind)).toEqual(['stack', 'card'])
        if (collapsed[0]?.kind !== 'stack') throw new Error('expected a stack entry')
        expect(collapsed[0].head.id).toBe('a')

        const expanded = recentLayoutEntries(groups, new Set(['g1']))
        expect(expanded.map((entry) => entry.kind)).toEqual(['card', 'card', 'card'])
    })

    it('chunks layout entries into rows', () => {
        const groups = groupSequentialRecentMediaItems(Array.from({length: 7}, (_, index) => item(`m${index}`, `solo-${index}`)))
        const rows = chunkRecentLayoutEntries(recentLayoutEntries(groups, new Set()), 4)
        expect(rows.map((row) => row.length)).toEqual([5, 2])
    })
})
