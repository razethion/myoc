import {env} from 'cloudflare:workers'
import type {ServerBindings} from '@myoc/server/bindings'
import {handleImageUploadApi} from '@myoc/server/imageUploadApi'
import type {RouteContextOptions} from '@myoc/server/routeContext'
import type {RequestHandler} from './$types'

export const GET: RequestHandler = async ({request, cookies}) =>
    await handleImageUploadApi(request, env as unknown as ServerBindings, {cookies: cookies as unknown as RouteContextOptions['cookies']})

export const DELETE: RequestHandler = async ({request, cookies}) =>
    await handleImageUploadApi(request, env as unknown as ServerBindings, {cookies: cookies as unknown as RouteContextOptions['cookies']})
