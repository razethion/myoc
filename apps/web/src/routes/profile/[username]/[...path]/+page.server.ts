import {profileRedirectUrl} from '@myoc/server/profilePages'
import {redirect} from '@sveltejs/kit'
import type {PageServerLoad} from './$types'

export const load: PageServerLoad = ({params}) => {
    redirect(301, profileRedirectUrl(params.username, params.path ?? ''))
}
