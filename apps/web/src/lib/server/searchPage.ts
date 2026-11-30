import {env} from 'cloudflare:workers'
import {SearchPageDataSchema} from '@myoc/contracts/search'
import {error} from '@sveltejs/kit'

export async function loadSearchPageData(request: Request, backendUrl: URL, failureMessage: string) {
    const backend = env.HONO

    if (!backend) {
        error(503, 'The application backend is unavailable.')
    }

    const headers = new Headers(request.headers)
    headers.set('accept', 'application/json')
    const response = await backend.fetch(backendUrl.toString(), {headers})

    if (!response.ok) {
        error(response.status, failureMessage)
    }

    const parsed = SearchPageDataSchema.safeParse(await response.json())

    if (!parsed.success) {
        console.error('The Hono Worker returned invalid search page data.', {issues: parsed.error.issues})
        error(502, 'The search service returned an invalid response.')
    }

    return parsed.data
}
