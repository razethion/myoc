import {loadSearchResults} from '../../lib/server/searchPage'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = async ({url}) => {
    const backendUrl = new URL('/api/search/page', url)
    backendUrl.search = url.search
    return {results: await loadSearchResults(backendUrl)}
}
