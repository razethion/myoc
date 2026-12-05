import {env} from 'cloudflare:workers'
import {
    getCachedHomePageDiscoverCharacters,
    getCachedHomePageGalleryImages,
    getCachedHomePageStats,
    getHomePageHeightChartCharacters,
} from '@myoc/server/homePage'
import {redirect} from '@sveltejs/kit'
import {readCurrentUser} from '../lib/server/currentUser'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = async ({cookies, request, url}) => {
    if (await readCurrentUser(cookies, url.protocol === 'https:')) {
        redirect(303, '/recent')
    }

    const [stats, discoverCharacters, galleryImages, heightChartCharacters] = await Promise.all([
        getCachedHomePageStats(env.CACHE, env.DB),
        getCachedHomePageDiscoverCharacters(env.CACHE, env.DB),
        getCachedHomePageGalleryImages(env.CACHE, env.DB, env.MEDIA_PUBLIC_BASE_URL),
        getHomePageHeightChartCharacters(env.DB),
    ])

    return {
        discoverCharacters,
        galleryImages,
        heightChartCharacters,
        mediaBaseUrl: env.MEDIA_PUBLIC_BASE_URL,
        siteUrl: new URL(request.url).origin,
        stats,
    }
}
