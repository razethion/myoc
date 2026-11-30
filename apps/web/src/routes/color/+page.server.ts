import {loadSearchPageData} from '../../lib/server/searchPage'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = async ({request, setHeaders, url}) => {
    // An empty query returns the navigation data without running a search.
    const {shell} = await loadSearchPageData(request, new URL('/api/search/page', url), 'Could not load the page navigation.')
    setHeaders({'cache-control': 'private, no-store'})
    return {shell}
}
