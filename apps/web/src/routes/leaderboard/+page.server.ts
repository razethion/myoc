import {env} from 'cloudflare:workers'
import {getLeaderboardSnapshot} from '@myoc/server/leaderboard'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = async () => {
    return {mediaBaseUrl: env.MEDIA_PUBLIC_BASE_URL, snapshot: await getLeaderboardSnapshot(env.CACHE)}
}
