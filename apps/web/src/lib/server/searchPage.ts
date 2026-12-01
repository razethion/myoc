import {env} from 'cloudflare:workers'
import {SearchPageDataSchema} from '@myoc/contracts/search'
import {error} from '@sveltejs/kit'

export async function loadSearchResults(backendUrl: URL) {
    const backend = env.HONO

    if (!backend) {
        error(503, 'The application backend is unavailable.')
    }

    const response = await backend.fetch(backendUrl.toString(), {headers: {accept: 'application/json'}})

    if (!response.ok) {
        error(response.status, 'Could not load the search page.')
    }

    const parsed = SearchPageDataSchema.safeParse(await response.json())

    if (!parsed.success) {
        console.error('The Hono Worker returned invalid search page data.', {issues: parsed.error.issues})
        error(502, 'The search service returned an invalid response.')
    }

    return parsed.data.results
}
