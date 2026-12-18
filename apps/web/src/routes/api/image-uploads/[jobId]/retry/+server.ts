import {env} from 'cloudflare:workers'
import type {ServerBindings} from '@myoc/server/bindings'
import {handleImageUploadApi} from '@myoc/server/imageUploadApi'
import type {RouteContextOptions} from '@myoc/server/routeContext'
import {forwardToBackendOrRun} from '../../../../../lib/server/backendForwarding'
import type {RequestHandler} from './$types'

export const POST: RequestHandler = async ({request, cookies}) =>
    await forwardToBackendOrRun(request, env.HONO, () =>
        handleImageUploadApi(request, env as unknown as ServerBindings, {cookies: cookies as unknown as RouteContextOptions['cookies']}),
    )
