import type {ServerBindings} from '@myoc/server/bindings'
import {handleImageUploadApi} from '@myoc/server/imageUploadApi'
import {Hono} from 'hono'
import type {Bindings} from '../../types/bindings'

export const imageUploadRoutes = new Hono<{Bindings: Bindings}>()

imageUploadRoutes.all('*', async (c) => {
    return await handleImageUploadApi(c.req.raw, c.env as unknown as ServerBindings)
})

export const imageUploadBatchRoutes = new Hono<{Bindings: Bindings}>()

imageUploadBatchRoutes.all('*', async (c) => {
    return await handleImageUploadApi(c.req.raw, c.env as unknown as ServerBindings)
})
