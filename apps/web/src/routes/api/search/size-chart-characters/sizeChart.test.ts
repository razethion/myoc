/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {describe, expect, it} from 'vitest'
import {GET as search} from './+server'
import {GET as byId} from './by-id/+server'

function call(handler: typeof search, query: string, bindings: Record<string, unknown> = {}) {
    const url = new URL(`/api/search/size-chart-characters${query}`, 'https://example.test')
    return withEnv({...env, ...bindings}, () => handler({url} as Parameters<typeof search>[0]))
}

function callById(query: string, bindings: Record<string, unknown> = {}) {
    const url = new URL(`/api/search/size-chart-characters${query}`, 'https://example.test')

    return withEnv({...env, ...bindings}, () => byId({url} as Parameters<typeof byId>[0]))
}

describe('SvelteKit size chart search API', () => {
    it('returns an empty result set for a blank query without touching the database', async () => {
        const response = (await call(search, '?q=', {DB: undefined})) as Response

        expect(response.status).toBe(200)
        expect(response.headers.get('Content-Security-Policy')).toContain("default-src 'none'")
        await expect(response.json()).resolves.toMatchObject({query: '', items: []})
    })

    it('reports 503 when the database is unbound for an active query', async () => {
        const response = (await call(search, '?q=fox', {DB: undefined})) as Response

        expect(response.status).toBe(503)
        await expect(response.json()).resolves.toEqual({error: 'The search service is unavailable.'})
    })

    it('returns an empty result set for an empty by-id list', async () => {
        const response = (await callById('/by-id?ids=', {DB: undefined})) as Response

        expect(response.status).toBe(200)
        await expect(response.json()).resolves.toEqual({items: []})
    })

    it('reports 503 for by-id lookups when the database is unbound', async () => {
        const response = (await callById('/by-id?ids=abc', {DB: undefined})) as Response

        expect(response.status).toBe(503)
    })

    it('treats a result set without rows as empty', async () => {
        const db = {
            prepare: () => ({
                bind: () => ({all: async () => ({})}),
            }),
        }
        const response = (await call(search, '?q=fox', {DB: db})) as Response

        expect(response.status).toBe(200)
        await expect(response.json()).resolves.toMatchObject({items: []})
    })

    it('keeps every LIKE pattern within the D1 50-byte limit', async () => {
        const bound: unknown[][] = []
        const db = {
            prepare: () => ({
                bind: (...values: unknown[]) => {
                    bound.push(values)

                    return {all: async () => ({results: []})}
                },
            }),
        }
        const longTerm = `${'a_b'.repeat(30)}\u00e9\u200blong tail`
        const response = (await call(search, `?q=${encodeURIComponent(`${longTerm} ${longTerm}`)}`, {DB: db})) as Response

        expect(response.status).toBe(200)
        expect(bound.length).toBeGreaterThan(0)

        for (const values of bound) {
            for (const value of values) {
                if (typeof value === 'string' && (value.startsWith('%') || value.endsWith('%'))) {
                    expect(new TextEncoder().encode(value).length).toBeLessThanOrEqual(50)
                }
            }
        }
    })
})
