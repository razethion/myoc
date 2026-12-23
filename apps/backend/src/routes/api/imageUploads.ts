import {
    handleCancelImageUpload,
    handleCreateImageUpload,
    handleGetImageUploadBatch,
    handleGetImageUploadStatus,
    handleRetryImageUpload,
} from '@myoc/server/api/imageUploads'
import {Hono} from 'hono'
import type {Bindings} from '../../types/bindings'
import {toApiContext} from './sharedAdapter'

export const imageUploadRoutes = new Hono<{Bindings: Bindings}>()

imageUploadRoutes.post('/', (c) => handleCreateImageUpload(toApiContext(c)))
imageUploadRoutes.get('/:jobId', (c) => handleGetImageUploadStatus(toApiContext(c)))
imageUploadRoutes.post('/:jobId/retry', (c) => handleRetryImageUpload(toApiContext(c)))
imageUploadRoutes.delete('/:jobId', (c) => handleCancelImageUpload(toApiContext(c)))

export const imageUploadBatchRoutes = new Hono<{Bindings: Bindings}>()

imageUploadBatchRoutes.get('/:batchId', (c) => handleGetImageUploadBatch(toApiContext(c)))
