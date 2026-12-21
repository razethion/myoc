import type {ImageProcessingFailureMessage, ImageProcessingMessage} from './imageProcessing'

/**
 * Bindings shared by the migrated character and media APIs. Both the SvelteKit
 * Worker and the jobs Worker satisfy this shape; the shared route code is typed
 * against it so it never depends on a single Worker's generated Env type.
 */
export type Bindings = {
    DB: D1Database
    IMAGE_PROCESSING_DLQ: Queue<ImageProcessingFailureMessage>
    IMAGE_PROCESSING_QUEUE: Queue<ImageProcessingMessage>
    IMAGE_UPLOAD_ACCOUNT_RATE_LIMITER?: RateLimit
    IMAGE_UPLOAD_ASYNC_ENABLED?: string
    IMAGE_UPLOAD_NETWORK_RATE_LIMITER?: RateLimit
    MEDIA_BUCKET: R2Bucket
    MEDIA_PUBLIC_BASE_URL: string
    MYOC_DOCKER_SHARP_CONTAINER: DurableObjectNamespace
    PREVIEW_PROCESSOR_TOKEN: string
}
