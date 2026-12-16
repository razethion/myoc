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
        expect(recentLayoutEntries([{id: 'g', items: [], key: 'g'}], new Set())).toEqual([])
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

        const expanded = recentLayoutEntries(groups, new Set(['a']))
        expect(expanded.map((entry) => entry.kind)).toEqual(['card', 'card', 'card'])
        expect(expanded[0]).toEqual(
            expect.objectContaining({item: expect.objectContaining({id: 'a'}), stack: expect.objectContaining({expanded: true})}),
        )
        expect(expanded[1]).toEqual({item: expect.objectContaining({id: 'b'}), kind: 'card'})
    })

    it('expands only the selected run when separate runs share a group key', () => {
        const groups = groupSequentialRecentMediaItems([
            item('a', 'g1'),
            item('b', 'g1'),
            item('c', 'g2'),
            item('d', 'g1'),
            item('e', 'g1'),
        ])

        expect(groups.map((group) => group.id)).toEqual(['a', 'c', 'd'])
        const expanded = recentLayoutEntries(groups, new Set(['d']))
        expect(expanded.map((entry) => entry.kind)).toEqual(['stack', 'card', 'card', 'card'])
        if (expanded[0]?.kind !== 'stack') throw new Error('expected a stack entry')
        expect(expanded[0].head.id).toBe('a')
        expect(expanded[2]).toEqual(
            expect.objectContaining({item: expect.objectContaining({id: 'd'}), stack: expect.objectContaining({expanded: true})}),
        )
        expect(expanded[3]).toEqual({item: expect.objectContaining({id: 'e'}), kind: 'card'})
    })

    it('chunks layout entries into rows', () => {
        const groups = groupSequentialRecentMediaItems(Array.from({length: 7}, (_, index) => item(`m${index}`, `solo-${index}`)))
        const rows = chunkRecentLayoutEntries(recentLayoutEntries(groups, new Set()), 4)
        expect(rows.map((row) => row.length)).toEqual([5, 2])
    })

    it('keeps frozen rows stable when entries are expanded or added', () => {
        const groups = groupSequentialRecentMediaItems(Array.from({length: 7}, (_, index) => item(`m${index}`, `solo-${index}`)))
        const entries = recentLayoutEntries(groups, new Set())
        const expanded = recentLayoutEntries(
            groupSequentialRecentMediaItems([
                ...Array.from({length: 3}, (_, index) => item(`m${index}`, `solo-${index}`)),
                item('a', 'g1'),
                item('b', 'g1'),
                item('c', 'g1'),
                ...Array.from({length: 4}, (_, index) => item(`n${index}`, `solo-n${index}`)),
            ]),
            new Set(['a']),
        )
        const rows = chunkRecentLayoutEntries(expanded, 4, [3])
        expect(rows[0]?.map((entry) => (entry.kind === 'card' ? entry.item.id : entry.head.id))).toEqual(['m0', 'm1', 'm2'])
        expect(rows.slice(1).reduce((total, row) => total + row.length, 0)).toBe(expanded.length - 3)
        expect(chunkRecentLayoutEntries(entries, 4, [2, 0, 99]).map((row) => row.length)).toEqual([2, 5])
    })
})
