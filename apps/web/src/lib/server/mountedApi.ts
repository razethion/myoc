import {env} from 'cloudflare:workers'
import type {Bindings} from '@myoc/server/api/apiBindings'
import {characterRoutes} from '@myoc/server/api/characters'
import {csrfProtection} from '@myoc/server/api/csrf'
import {imageUploadBatchRoutes, imageUploadRoutes} from '@myoc/server/api/imageUploads'
import type {RequestEvent} from '@sveltejs/kit'
import {Hono} from 'hono'

const api = new Hono<{Bindings: Bindings}>()

api.use('*', csrfProtection)
api.route('/api/characters', characterRoutes)
api.route('/api/image-uploads', imageUploadRoutes)
api.route('/api/image-upload-batches', imageUploadBatchRoutes)

export async function handleApiRequest(event: RequestEvent): Promise<Response> {
    return await api.fetch(event.request, env, event.platform?.ctx)
}
