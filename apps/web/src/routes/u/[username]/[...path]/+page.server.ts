import {readCurrentUser} from '../../../../lib/server/currentUser'
import {loadProfilePageData} from '../../../../lib/server/profileData'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = async ({cookies, params, request, url}) => {
    const viewer = await readCurrentUser(cookies, url.protocol === 'https:')

    return loadProfilePageData(params.username, params.path ?? '', {currentUser: viewer, requestUrl: request.url})
}
