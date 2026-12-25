import type {ApiBindings, ApiContext} from '@myoc/server/api/types'
import type {Context} from 'hono'
import {getCurrentUser} from '../../lib/auth/session'
import type {Bindings} from '../../types/bindings'

export function toApiContext(c: Context<{Bindings: Bindings}>): ApiContext {
    let currentUserPromise: Promise<Awaited<ReturnType<typeof getCurrentUser>>> | undefined

    return {
        env: c.env as unknown as ApiBindings,
        request: c.req.raw,
        url: new URL(c.req.url),
        params: c.req.param() as Record<string, string | undefined>,
        param: (name) => c.req.param(name) ?? '',
        query: (name) => c.req.query(name) ?? null,
        header: (name) => c.req.header(name) ?? null,
        getCurrentUser: () => {
            currentUserPromise ??= getCurrentUser(c)
            return currentUserPromise
        },
    }
}
