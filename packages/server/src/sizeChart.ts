import {type HeightChartJson, parseHeightChartJson} from './heightChart'
import {characterHeightChartImageUrl, characterProfileImageUrl} from './media'
import {normalizeSearchQuery} from './search'

export type SizeChartCharacterSearchResult = {
    hasSizeChart: boolean
    heightChart: (HeightChartJson & {image: {url: string}}) | null
    id: string
    name: string
    ownerId: string
    ownerUsername: string
    profileImageUrl: string
    sizeChartId: string
}

type SizeChartCharacterSearchRow = {
    height_chart_json: string
    id: string
    name: string
    profile_image_key: string
    size_chart_id: string
    user_id: string
    username: string
}

const SIZE_CHART_ID_SELECT_SQL = 'lower(hex(characters.size_chart_id)) AS size_chart_id'
const SIZE_CHART_ID_LOOKUP_SQL = 'lower(hex(characters.size_chart_id))'
const SIZE_CHART_ID_LOOKUP_LIMIT = 99
const D1_MAX_BOUND_PARAMETERS = 100
const D1_MAX_LIKE_PATTERN_BYTES = 50

const JSON_HEADERS = {'content-type': 'application/json; charset=UTF-8'}

export async function sizeChartCharactersResponse(
    db: D1Database | undefined,
    mediaBaseUrl: string,
    params: URLSearchParams,
): Promise<Response> {
    const {query, wasTruncated} = normalizeSearchQuery(params.get('q'))

    if (!query) {
        return Response.json({items: [], query, wasTruncated}, {headers: JSON_HEADERS})
    }

    if (!db) {
        return Response.json({error: 'The search service is unavailable.'}, {status: 503, headers: JSON_HEADERS})
    }

    const terms = createSizeChartSearchTerms(query)
    const where = terms.map(() => `(lower(users.username) LIKE ? ESCAPE '\\' OR lower(characters.name) LIKE ? ESCAPE '\\')`).join(' AND ')
    const bindings = terms.flatMap((term) => [term.contains, term.contains])
    const result = await db
        .prepare(
            `SELECT characters.id,
                ${SIZE_CHART_ID_SELECT_SQL},
                characters.name,
                characters.user_id,
                characters.profile_image_key,
                characters.height_chart_json,
                users.username
         FROM characters
                  INNER JOIN users ON users.id = characters.user_id
         WHERE ${where}
         ORDER BY CASE WHEN characters.height_chart_json <> '' THEN 0 ELSE 1 END,
                  CASE
                      WHEN lower(users.username || ' ' || characters.name) = ? THEN 0
                      WHEN lower(characters.name) = ? THEN 1
                      WHEN lower(users.username) = ? THEN 2
                      WHEN lower(characters.name) LIKE ? ESCAPE '\\' THEN 3
                      WHEN lower(users.username) LIKE ? ESCAPE '\\' THEN 4
                      ELSE 5
                      END,
                  lower(users.username),
                  lower(characters.name)
         LIMIT 40`,
        )
        .bind(
            ...bindings,
            query.toLowerCase(),
            query.toLowerCase(),
            query.toLowerCase(),
            prefixLikePattern(query),
            prefixLikePattern(query),
        )
        .all<SizeChartCharacterSearchRow>()

    const items = (result.results ?? [])
        .map((row) => toSizeChartCharacterSearchResult(row, mediaBaseUrl))
        .sort((a, b) => Number(b.hasSizeChart) - Number(a.hasSizeChart))
        .slice(0, 20)

    return Response.json({items, query, wasTruncated}, {headers: JSON_HEADERS})
}

export async function sizeChartCharactersByIdResponse(
    db: D1Database | undefined,
    mediaBaseUrl: string,
    params: URLSearchParams,
): Promise<Response> {
    const ids = normalizeSizeChartIds(params.get('ids'))

    if (ids.length === 0) {
        return Response.json({items: []}, {headers: JSON_HEADERS})
    }

    if (!db) {
        return Response.json({error: 'The search service is unavailable.'}, {status: 503, headers: JSON_HEADERS})
    }

    const results = await Promise.all(
        createSizeChartLookupChunks(ids as [string, ...string[]]).map(async (idChunk) => await querySizeChartCharactersByIds(db, idChunk)),
    )

    const itemsById = new Map<string, SizeChartCharacterSearchResult>()

    for (const result of results) {
        for (const row of result.results) {
            const item = toSizeChartCharacterSearchResult(row, mediaBaseUrl)
            itemsById.set(row.id, item)
            itemsById.set(row.size_chart_id, item)
        }
    }

    return Response.json(
        {items: ids.map((id) => itemsById.get(id)).filter((item): item is SizeChartCharacterSearchResult => Boolean(item))},
        {headers: JSON_HEADERS},
    )
}

async function querySizeChartCharactersByIds(db: D1Database, ids: string[]): Promise<D1Result<SizeChartCharacterSearchRow>> {
    const sizeChartIds = ids.filter(isSizeChartId).map((id) => id.toLowerCase())
    const where = [
        `characters.id IN (${ids.map(() => '?').join(', ')})`,
        ...(sizeChartIds.length > 0 ? [`${SIZE_CHART_ID_LOOKUP_SQL} IN (${sizeChartIds.map(() => '?').join(', ')})`] : []),
    ].join(' OR ')

    return await db
        .prepare(
            `SELECT characters.id,
                    ${SIZE_CHART_ID_SELECT_SQL},
                    characters.name,
                    characters.user_id,
                    characters.profile_image_key,
                    characters.height_chart_json,
                    users.username
             FROM characters
                      INNER JOIN users ON users.id = characters.user_id
             WHERE ${where}
             LIMIT ${SIZE_CHART_ID_LOOKUP_LIMIT}`,
        )
        .bind(...ids, ...sizeChartIds)
        .all<SizeChartCharacterSearchRow>()
}

function createSizeChartLookupChunks(ids: [string, ...string[]]): string[][] {
    const chunks: string[][] = []
    let chunk: string[] = []
    let boundParameterCount = 0

    for (const id of ids) {
        const idParameterCount = isSizeChartId(id) ? 2 : 1

        if (boundParameterCount + idParameterCount > D1_MAX_BOUND_PARAMETERS) {
            chunks.push(chunk)
            chunk = []
            boundParameterCount = 0
        }

        chunk.push(id)
        boundParameterCount += idParameterCount
    }

    chunks.push(chunk)

    return chunks
}

function createSizeChartSearchTerms(query: string): {contains: string}[] {
    return query
        .toLowerCase()
        .split(/\s+/)
        .map((term) => term.trim())
        .filter(Boolean)
        .slice(0, 8)
        .map((term) => ({contains: containsLikePattern(term)}))
}

function escapeSizeChartLike(value: string): string {
    return value.replace(/[\\%_]/g, (character) => `\\${character}`)
}

function containsLikePattern(term: string): string {
    return `%${clampLikeEscaped(escapeSizeChartLike(term), D1_MAX_LIKE_PATTERN_BYTES - 2)}%`
}

function prefixLikePattern(query: string): string {
    return `${clampLikeEscaped(escapeSizeChartLike(query.toLowerCase()), D1_MAX_LIKE_PATTERN_BYTES - 1)}%`
}

function clampLikeEscaped(escaped: string, maxBytes: number): string {
    const encoder = new TextEncoder()

    if (encoder.encode(escaped).length <= maxBytes) {
        return escaped
    }

    let result = ''

    for (const token of likeEscapeTokens(escaped)) {
        const candidate = result + token

        if (encoder.encode(candidate).length > maxBytes) {
            break
        }

        result = candidate
    }

    return result
}

function likeEscapeTokens(escaped: string): string[] {
    const tokens: string[] = []
    const characters = Array.from(escaped)

    for (let index = 0; index < characters.length; index += 1) {
        const character = characters[index] ?? ''

        if (character === '\\' && index + 1 < characters.length) {
            tokens.push(character + (characters[index + 1] ?? ''))
            index += 1
        } else {
            tokens.push(character)
        }
    }

    return tokens
}

function normalizeSizeChartIds(value: string | null | undefined): string[] {
    if (!value) {
        return []
    }

    const seen = new Set<string>()
    const ids: string[] = []

    for (const id of value.split(',')) {
        const trimmed = id.trim()
        const normalized = isSizeChartId(trimmed) ? trimmed.toLowerCase() : trimmed

        if (!normalized || normalized.length > 64 || seen.has(normalized)) {
            continue
        }

        seen.add(normalized)
        ids.push(normalized)

        if (ids.length >= SIZE_CHART_ID_LOOKUP_LIMIT) {
            break
        }
    }

    return ids
}

function isSizeChartId(value: string): boolean {
    return /^[0-9a-f]{12}$/i.test(value)
}

function toSizeChartCharacterSearchResult(row: SizeChartCharacterSearchRow, mediaBaseUrl: string): SizeChartCharacterSearchResult {
    const heightChart = parseHeightChartJson(row.height_chart_json)
    const hasSizeChart = Boolean(heightChart?.image)

    return {
        hasSizeChart,
        heightChart: heightChart?.image
            ? {
                  ...heightChart,
                  image: {
                      ...heightChart.image,
                      url: characterHeightChartImageUrl(
                          mediaBaseUrl,
                          row.user_id,
                          row.id,
                          heightChart.image.key,
                          heightChart.image.contentType,
                      ),
                  },
              }
            : null,
        id: row.id,
        name: row.name,
        ownerId: row.user_id,
        ownerUsername: row.username,
        profileImageUrl: characterProfileImageUrl(mediaBaseUrl, row.user_id, row.id, row.profile_image_key),
        sizeChartId: row.size_chart_id,
    }
}
