import {SearchPageDataSchema} from '@myoc/contracts/search'
import {createNavbarData} from '@myoc/server/navbar'
import {normalizeSearchQuery, paginatedSearchResponse, searchAll} from '@myoc/server/search'
import {sizeChartCharactersByIdResponse, sizeChartCharactersResponse} from '@myoc/server/sizeChart'
import {Hono} from 'hono'
import {getCurrentUser} from '../../lib/auth/session'
import {jsonResponse} from '../../lib/http/jsonResponse'
import type {Bindings} from '../../types/bindings'

export const searchRoutes = new Hono<{Bindings: Bindings}>()

searchRoutes.get('/', (c) => paginatedSearchResponse(c.env.DB, c.env.MEDIA_PUBLIC_BASE_URL, new URL(c.req.url).searchParams))

searchRoutes.get('/page', async (c) => {
    const [currentUser, results] = await Promise.all([
        getCurrentUser(c),
        searchAll(c.env.DB, c.env.MEDIA_PUBLIC_BASE_URL, c.req.query('q')),
    ])

    return jsonResponse(c, SearchPageDataSchema, {
        shell: createNavbarData(currentUser, c.env.MEDIA_PUBLIC_BASE_URL),
        results,
    })
})

searchRoutes.get('/size-chart-characters', (c) =>
    sizeChartCharactersResponse(c.env.DB, c.env.MEDIA_PUBLIC_BASE_URL, new URL(c.req.url).searchParams),
)

searchRoutes.get('/size-chart-characters/by-id', (c) =>
    sizeChartCharactersByIdResponse(c.env.DB, c.env.MEDIA_PUBLIC_BASE_URL, new URL(c.req.url).searchParams),
)
