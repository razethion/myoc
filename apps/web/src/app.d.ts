declare global {
    namespace App {
        interface Platform {
            env: Env
            ctx: ExecutionContext
            caches: CacheStorage
            cf?: IncomingRequestCfProperties
        }
    }

    interface Window {
        /** Upload center installed by initUploadCenter while the studio page is mounted. */
        myocUploadCenter?: {
            track(
                payload: {job?: {id?: string}; statusUrl?: string} | null | undefined,
                options?: {
                    label?: string
                    csrfToken?: string
                    onReady?: (result: {key?: string | null; url?: string | null}) => void
                    onFailed?: (error: {message?: string} | null | undefined) => void
                },
            ): void
        }
    }
}

export {}
