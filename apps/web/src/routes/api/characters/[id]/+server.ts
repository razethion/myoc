import {env} from 'cloudflare:workers'
import type {ServerBindings} from '@myoc/server/bindings'
import {handleCharacterApi} from '@myoc/server/characterApi'
import type {RouteContextOptions} from '@myoc/server/routeContext'
import type {RequestHandler} from './$types'

export const PATCH: RequestHandler = async ({request, cookies}) =>
    await handleCharacterApi(request, env as unknown as ServerBindings, {cookies: cookies as unknown as RouteContextOptions['cookies']})

export const DELETE: RequestHandler = async ({request, cookies}) =>
    await handleCharacterApi(request, env as unknown as ServerBindings, {cookies: cookies as unknown as RouteContextOptions['cookies']})
