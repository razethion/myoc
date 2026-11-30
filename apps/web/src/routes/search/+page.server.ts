import {loadSearchPageData} from '../../lib/server/searchPage'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = ({request, url}) => {
    const backendUrl = new URL('/api/search/page', url)
    backendUrl.search = url.search
    return loadSearchPageData(request, backendUrl, 'Could not load the search page.')
}
