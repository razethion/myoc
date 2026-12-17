export type RateLimitBinding = {
    limit(options: {key: string}): Promise<{success: boolean}>
}

export type DurableObjectContainerNamespace = {
    idFromName(name: string): DurableObjectId
    get(id: DurableObjectId): {
        fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>
    }
}

export type ServerBindings = {
    DB: D1Database
    MEDIA_BUCKET: R2Bucket
    MEDIA_PUBLIC_BASE_URL: string
    CACHE?: KVNamespace
    MYOC_DOCKER_SHARP_CONTAINER?: DurableObjectContainerNamespace
    PREVIEW_PROCESSOR_TOKEN?: string
    IMAGE_UPLOAD_ASYNC_ENABLED?: string
    IMAGE_PROCESSING_QUEUE?: Queue
    IMAGE_UPLOAD_QUEUE?: Queue
    IMAGE_PROCESSING_DLQ?: Queue
    IMAGE_PROCESSING_DLQ_NAME?: string
    IMAGE_UPLOAD_NETWORK_RATE_LIMITER?: RateLimitBinding
    IMAGE_UPLOAD_ACCOUNT_RATE_LIMITER?: RateLimitBinding
}
