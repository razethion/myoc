import type {ServerBindings} from '@myoc/server/bindings'
import {handleCharacterApi} from '@myoc/server/characterApi'
import {Hono} from 'hono'
import type {Bindings} from '../../types/bindings'

export const characterRoutes = new Hono<{Bindings: Bindings}>()

characterRoutes.all('*', async (c) => {
    return await handleCharacterApi(c.req.raw, c.env as unknown as ServerBindings)
})
