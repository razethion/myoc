export type BackendFetcher = {
    fetch(input: RequestInfo | URL, init?: RequestInit & {duplex?: 'half'}): Promise<Response>
}

/**
 * Forward queue-owning upload mutations to the backend Worker so queue and
 * dead-letter bindings stay behind the service boundary. Other deployments
 * without a backend binding keep the shared handler path.
 */
export async function forwardToBackendOrRun(
    request: Request,
    backend: BackendFetcher | undefined,
    fallback: () => Promise<Response>,
): Promise<Response> {
    if (!backend) {
        return await fallback()
    }

    const init: RequestInit & {duplex?: 'half'} = {
        headers: request.headers,
        method: request.method,
        redirect: request.redirect,
    }

    if (request.body) {
        init.body = request.body
        init.duplex = 'half'
    }

    return await backend.fetch(request.url, init)
}
