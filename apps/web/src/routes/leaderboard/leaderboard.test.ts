/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {getLeaderboardSnapshot, LEADERBOARD_SNAPSHOT_CACHE_KEY} from '@myoc/server/leaderboard'
import {describe, expect, it} from 'vitest'
import {load} from './+page.server'

function fakeCache(payload: unknown) {
    return {get: async () => payload}
}

describe('SvelteKit leaderboard page', () => {
    it('serves the stored snapshot', async () => {
        const snapshot = {
            charactersByData: [],
            costPerGbMonthUsd: 0.015,
            generatedAt: '2026-12-01T00:00:00.000Z',
            topUsers: [],
            totalCharacters: 1,
            totalImages: 2,
            totalManagedBytes: 3,
            totalUsers: 4,
            usersByCharacters: [],
            usersByData: [],
            usersByImages: [],
            version: 1,
        }

        const data = (await withEnv({...env, CACHE: fakeCache(snapshot)}, () => load({} as Parameters<typeof load>[0]))) as {
            mediaBaseUrl: string
            snapshot: unknown
        }

        expect(data.mediaBaseUrl).toBe(env.MEDIA_PUBLIC_BASE_URL)
        expect(data.snapshot).toEqual(snapshot)
    })

    it('serves a null snapshot when the cache entry is missing or malformed', async () => {
        await expect(
            withEnv({...env, CACHE: fakeCache({version: 2})}, () => load({} as Parameters<typeof load>[0])),
        ).resolves.toMatchObject({snapshot: null})

        await expect(withEnv({...env, CACHE: undefined}, () => load({} as Parameters<typeof load>[0]))).resolves.toMatchObject({
            snapshot: null,
        })
    })

    it('rejects malformed snapshots and cache failures', async () => {
        const snapshot = {
            charactersByData: [],
            costPerGbMonthUsd: 0.015,
            generatedAt: '2026-12-01T00:00:00.000Z',
            topUsers: [],
            totalCharacters: 1,
            totalImages: 2,
            totalManagedBytes: 3,
            totalUsers: 4,
            usersByCharacters: [],
            usersByData: [],
            usersByImages: [],
            version: 1,
        }

        await expect(
            getLeaderboardSnapshot({
                get: async () => {
                    throw new Error('kv down')
                },
            } as unknown as KVNamespace),
        ).resolves.toBeNull()

        await expect(getLeaderboardSnapshot(fakeCache('nope') as unknown as KVNamespace)).resolves.toBeNull()

        for (const key of ['topUsers', 'usersByCharacters', 'usersByImages', 'usersByData', 'charactersByData']) {
            await expect(getLeaderboardSnapshot(fakeCache({...snapshot, [key]: [null]}) as unknown as KVNamespace)).resolves.toBeNull()
        }
    })

    it('exposes the cache key used by the refresh job', () => {
        expect(LEADERBOARD_SNAPSHOT_CACHE_KEY).toBe('leaderboard:daily:v1')
    })
})
