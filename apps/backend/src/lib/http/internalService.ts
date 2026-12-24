const INTERNAL_SERVICE_HOST = 'myoc-backend'

export function isInternalServiceRequest(request: Request): boolean {
    try {
        return new URL(request.url).hostname === INTERNAL_SERVICE_HOST
    } catch {
        return false
    }
}
