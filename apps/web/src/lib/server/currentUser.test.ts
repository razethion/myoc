/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {expect, it} from 'vitest'
import {seedAuthenticatedUser, useTestDatabase} from '../../../../backend/src/test/d1'
import {readCurrentUser} from './currentUser'

const db = useTestDatabase()

it('renews the session cookie when the session is due for renewal', async () => {
    await seedAuthenticatedUser({id: 'cu-user', username: 'cu_user'}, 'cu-session')
    await db.prepare("UPDATE sessions SET expires_at = datetime('now', '+2 days')").run()

    const set: Array<[string, string]> = []
    const cookies = {
        get: (name: string) => (name === 'myoc_session' ? 'cu-session' : undefined),
        set: (name: string, value: string) => {
            set.push([name, value])
        },
    }

    const user = (await withEnv({...env}, () => readCurrentUser(cookies as never, false))) as Awaited<ReturnType<typeof readCurrentUser>>

    expect(user?.username).toBe('cu_user')
    expect(set).toEqual([['myoc_session', 'cu-session']])
})
