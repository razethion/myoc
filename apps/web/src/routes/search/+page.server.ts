import {env} from 'cloudflare:workers'
import {searchAll} from '@myoc/server/search'
import {error} from '@sveltejs/kit'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = async ({url}) => {
    if (!env.DB) {
        error(503, 'The search service is unavailable.')
    }

    return {results: await searchAll(env.DB, env.MEDIA_PUBLIC_BASE_URL, url.searchParams.get('q'))}
}
