import {
    handleAbortGalleryChunkedUpload,
    handleAbortHeightChartChunkedUpload,
    handleCharacterOrder,
    handleCompleteGalleryChunkedUpload,
    handleCompleteGalleryReplacementChunkedUpload,
    handleCompleteToyhouseImportItem,
    handleCreateCharacter,
    handleCreateFolder,
    handleDeleteCharacter,
    handleDeleteFolder,
    handleDeleteFolderImage,
    handleDeleteMedia,
    handleFailToyhouseImportItem,
    handleFolderTree,
    handleInitGalleryChunkedUpload,
    handleInitGalleryReplacementChunkedUpload,
    handleInitHeightChartChunkedUpload,
    handleSaveFolderPlacements,
    handleSaveGalleryLayout,
    handleSaveHeightChart,
    handleUpdateCharacter,
    handleUpdateCharacterProfileImage,
    handleUpdateFolder,
    handleUpdateFolderImage,
    handleUploadGalleryChunk,
    handleUploadHeightChartChunk,
} from '@myoc/server/api/characters'
import {Hono} from 'hono'
import type {Bindings} from '../../types/bindings'
import {toApiContext} from './sharedAdapter'

export const characterRoutes = new Hono<{Bindings: Bindings}>()

characterRoutes.post('/folders/tree', (c) => handleFolderTree(toApiContext(c)))
characterRoutes.post('/order', (c) => handleCharacterOrder(toApiContext(c)))
characterRoutes.put('/folders/:id/placements', (c) => handleSaveFolderPlacements(toApiContext(c)))
characterRoutes.post('/folders', (c) => handleCreateFolder(toApiContext(c)))
characterRoutes.patch('/folders/:id', (c) => handleUpdateFolder(toApiContext(c)))
characterRoutes.post('/folders/:id/image', (c) => handleUpdateFolderImage(toApiContext(c)))
characterRoutes.delete('/folders/:id/image', (c) => handleDeleteFolderImage(toApiContext(c)))
characterRoutes.delete('/folders/:id', (c) => handleDeleteFolder(toApiContext(c)))
characterRoutes.post('/', (c) => handleCreateCharacter(toApiContext(c)))
characterRoutes.patch('/:id', (c) => handleUpdateCharacter(toApiContext(c)))
characterRoutes.post('/:id/profile-image', (c) => handleUpdateCharacterProfileImage(toApiContext(c)))
characterRoutes.put('/:id/height-chart', (c) => handleSaveHeightChart(toApiContext(c)))
characterRoutes.post('/:id/height-chart/chunked/init', (c) => handleInitHeightChartChunkedUpload(toApiContext(c)))
characterRoutes.put('/:id/height-chart/chunked/:imageKey/:uploadId/:partNumber', (c) => handleUploadHeightChartChunk(toApiContext(c)))
characterRoutes.delete('/:id/height-chart/chunked/:imageKey/:uploadId', (c) => handleAbortHeightChartChunkedUpload(toApiContext(c)))
characterRoutes.post('/:id/media/chunked/init', (c) => handleInitGalleryChunkedUpload(toApiContext(c)))
characterRoutes.put('/:id/media/chunked/:mediaId/:rating/:uploadId/:partNumber', (c) => handleUploadGalleryChunk(toApiContext(c)))
characterRoutes.delete('/:id/media/chunked/:mediaId/:rating/:uploadId', (c) => handleAbortGalleryChunkedUpload(toApiContext(c)))
characterRoutes.post('/toyhouse-import-items/:itemId/fail', (c) => handleFailToyhouseImportItem(toApiContext(c)))
characterRoutes.post('/toyhouse-import-items/:itemId/complete', (c) => handleCompleteToyhouseImportItem(toApiContext(c)))
characterRoutes.post('/:id/media/chunked/complete', (c) => handleCompleteGalleryChunkedUpload(toApiContext(c)))
characterRoutes.post('/:id/media/:mediaId/chunked/init', (c) => handleInitGalleryReplacementChunkedUpload(toApiContext(c)))
characterRoutes.post('/:id/media/:mediaId/chunked/complete', (c) => handleCompleteGalleryReplacementChunkedUpload(toApiContext(c)))
characterRoutes.delete('/:id/media/:mediaId', (c) => handleDeleteMedia(toApiContext(c)))
characterRoutes.put('/:id/gallery', (c) => handleSaveGalleryLayout(toApiContext(c)))
characterRoutes.delete('/:id', (c) => handleDeleteCharacter(toApiContext(c)))
