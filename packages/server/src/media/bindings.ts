export type MediaRuntimeBindings = {
    DB: D1Database
    MEDIA_BUCKET: R2Bucket
    MEDIA_PUBLIC_BASE_URL: string
    MYOC_DOCKER_SHARP_CONTAINER?: DurableObjectNamespace
    PREVIEW_PROCESSOR_TOKEN?: string
    HONO?: Fetcher
    IMAGE_PROCESSING_QUEUE?: Queue
    IMAGE_PROCESSING_DLQ?: Queue
    IMAGE_UPLOAD_ASYNC_ENABLED?: string
    IMAGE_UPLOAD_NETWORK_RATE_LIMITER?: RateLimit
    IMAGE_UPLOAD_ACCOUNT_RATE_LIMITER?: RateLimit
}

export type PreviewGeneratorBindings = Pick<MediaRuntimeBindings, 'HONO' | 'MYOC_DOCKER_SHARP_CONTAINER' | 'PREVIEW_PROCESSOR_TOKEN'>
