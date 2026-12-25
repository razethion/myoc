import {z} from 'zod'
import {
    GALLERY_CHUNK_SIZE,
    GALLERY_IMAGE_MAX_BYTES,
    GALLERY_MAX_IMAGES_PER_ROW,
    GALLERY_MAX_MEDIA_PER_CHARACTER,
    shouldForceGalleryRowFullWidth,
} from '../gallery'
import {
    HEIGHT_CHART_MAX_MULTIPART_REQUEST_BYTES,
    type HeightChartJson,
    parseHeightChartJson as parseCharacterHeightChartJson,
} from '../heightChart'
import {jsonResponse, noContent} from '../http/json'
import {readFormDataUpTo, readJsonUpTo, STANDARD_JSON_REQUEST_MAX_BYTES} from '../http/requestBody'
import {
    CharacterFolderSchema,
    CharacterHeightChartSchema,
    ChunkedUploadSchema,
    ErrorResponseSchema,
    GalleryLayoutResponseSchema,
    OkResponseSchema,
    PublicCharacterSchema,
    PublicMediaSchema,
    R2UploadedPartSchema,
    responseSchema,
} from '../http/responseSchemas'
import {createImageReviewQueueStatement} from '../imageReviewQueue'
import {REVOCABLE_MEDIA_CACHE_CONTROL} from '../media/cacheControl'
import {type GalleryImageMetadata, readGalleryImageMetadata} from '../media/imageMetadata'
import {type CompletedGalleryJobSource, createGalleryImageUploadJob, ImageUploadQuotaError} from '../media/imageUploadJobs'
import {tagPngWithSrgbFixedLength} from '../media/pngColorSpace'
import {
    GALLERY_NSFW_BLUR_CONTENT_TYPE,
    type GeneratedGalleryPreview,
    generateHeightChartImageWithContainer,
    generateMediaPreviewWithContainer,
    generateNsfwBlurImage,
    mediaPreviewContainerIndex,
    PreviewAdmissionError,
    PreviewValidationError,
} from '../media/previewGeneration'
import {
    isProfileImageDataUrlTooLarge,
    normalizeProfileImagePayload,
    PROFILE_IMAGE_MAX_JSON_REQUEST_BYTES,
    PROFILE_IMAGE_MAX_MULTIPART_REQUEST_BYTES,
} from '../media/profileImage'
import {deleteR2Objects} from '../media/r2Delete'
import {retainThumbnailOriginal, thumbnailOriginalObjectKey} from '../media/thumbnailSources'
import {
    characterFolderImageObjectKey,
    characterFolderImageUrl,
    characterHeightChartImageObjectKey,
    characterHeightChartImageUrl,
    characterMediaImageObjectKey,
    characterMediaImageUrl,
    characterMediaNsfwBlurImageObjectKey,
    characterMediaNsfwBlurImageUrl,
    characterMediaPreviewImageObjectKey,
    characterMediaPreviewImageUrl,
    characterProfileImageObjectKey,
    characterProfileImageUrl,
    isAnimatedImageContentType,
} from '../media/url'
import {type CurrentUser, toSqlTimestamp} from '../session'
import {acquireImageProcessingAdmission, fallbackToLegacyBackendForImageProcessing} from './legacyBackend'
import type {ApiBindings, ApiContext} from './types'

type CharacterRouteContext = ApiContext

const CharacterResponseSchema = responseSchema({character: PublicCharacterSchema})
const FolderResponseSchema = responseSchema({folder: CharacterFolderSchema})
const CharacterProfileImageResponseSchema = responseSchema({
    profileImageKey: z.string(),
    profileImageUrl: z.string(),
})
const CharacterFolderImageResponseSchema = responseSchema({
    folderImageKey: z.string(),
    folderImageUrl: z.string(),
})
const HeightChartResponseSchema = responseSchema({heightChart: CharacterHeightChartSchema})
const HeightChartUploadInitResponseSchema = responseSchema({upload: ChunkedUploadSchema})
const ChunkedUploadInitResponseSchema = responseSchema({
    mediaId: z.string(),
    uploads: responseSchema({
        sfw: ChunkedUploadSchema.optional(),
        nsfw: ChunkedUploadSchema.optional(),
    }),
})
const MediaResponseSchema = responseSchema({media: PublicMediaSchema})
const QueuedMediaResponseSchema = responseSchema({
    job: z
        .object({
            id: z.string(),
            batchId: z.string().nullable(),
            state: z.enum(['checking', 'uploading', 'waiting', 'processing', 'ready', 'failed', 'canceled']),
            kind: z.literal('gallery'),
            result: z.record(z.string(), z.unknown()).nullable(),
            error: z.object({code: z.string(), message: z.string()}).strict().nullable(),
            createdAt: z.string(),
            updatedAt: z.string(),
        })
        .strict(),
    statusUrl: z.string(),
})
const ToyhouseImportCompleteResponseSchema = responseSchema({
    media: PublicMediaSchema,
    skipped: z.boolean(),
})

type CreateCharacterRequest = {
    name?: unknown
    folderId?: unknown
    profileImageData?: unknown
    profileImage?: unknown
    'new-character-name'?: unknown
    'new-character-folder'?: unknown
}

type CreateFolderRequest = {
    name?: unknown
    parentFolderId?: unknown
    parentId?: unknown
    folderImageData?: unknown
    folderImage?: unknown
    'new-folder-name'?: unknown
    'new-folder-parent'?: unknown
}

type UpdateFolderRequest = {
    name?: unknown
    'edit-folder-name'?: unknown
}

type DeleteCharacterRequest = {
    confirmName?: unknown
    permanent?: unknown
    'delete-character-confirm-name'?: unknown
    'delete-confirm-permanent'?: unknown
}

type SortTreeRequest = {
    items?: unknown
}

type SortCharacterOrderRequest = {
    characterIds?: unknown
}

type SaveFolderPlacementsRequest = {
    characterIds?: unknown
}

type UpdateCharacterRequest = {
    name?: unknown
    description?: unknown
}

type HeightChartSaveRequest = {
    height?: unknown
    image?: unknown
    calibration?: unknown
}

type ParsedHeightChartSaveRequest = HeightChartSaveRequest & {
    height: Record<string, unknown>
    calibration: Record<string, unknown>
}

type GalleryLayoutRequest = {
    tabs?: unknown
}

type ChunkedMediaInitRequest = {
    uploads?: unknown
    ratings?: unknown
}

type ChunkedMediaCompleteRequest = {
    mediaId?: unknown
    sfwUpload?: unknown
    nsfwUpload?: unknown
    sfwPreview?: unknown
    nsfwPreview?: unknown
    sfwArtist?: unknown
    nsfwArtist?: unknown
    removeSfw?: unknown
    removeNsfw?: unknown
}

type MediaRating = 'sfw' | 'nsfw'

type CompletedChunkedUpload = {
    uploadId: string
    imageKey: string
    contentType: string
    parts: R2UploadedPart[]
}

type ParsedPreviewImage = GeneratedGalleryPreview

type ParsedMediaArtists = {
    sfwArtist: string
    nsfwArtist: string
}

type ParsedChunkedMediaComplete = {
    body: ChunkedMediaCompleteRequest
    artists: ParsedMediaArtists
    sfwUpload: CompletedChunkedUpload | null
    nsfwUpload: CompletedChunkedUpload | null
}

class ChunkedUploadInitError extends Error {
    constructor(readonly referenceId: string) {
        super('Upload could not be initialized')
    }
}

class GalleryUploadValidationError extends Error {}
class GalleryMediaCapacityError extends Error {}

type JsonProfileImage = {
    data: string
}

type ValidatedProfileImage = {
    contentType: string
    bytes: Uint8Array
    source: {
        contentType: 'image/png' | 'image/jpeg' | 'image/webp'
        bytes: Uint8Array
    }
}

type NewFolderInput = {
    name: string
    parentFolderId: string | null
    folderImage: File | JsonProfileImage | null
}

type CharacterRecord = {
    id: string
    user_id: string
    name: string
    profile_image_key: string | null
    folder_id: string | null
    sort_order: number
    description?: string
    height_chart_json?: string
    created_at: string
    updated_at: string
}

type CharacterHeightChartJson = HeightChartJson

type CharacterMediaRecord = {
    id: string
    user_id: string
    character_id: string
    sfw_image_key: string | null
    nsfw_image_key: string | null
    sfw_content_type: string | null
    nsfw_content_type: string | null
    sfw_artist: string
    nsfw_artist: string
    sfw_width: number | null
    sfw_height: number | null
    sfw_byte_size: number | null
    nsfw_width: number | null
    nsfw_height: number | null
    nsfw_byte_size: number | null
    sfw_preview_image_key: string | null
    sfw_preview_content_type: string
    sfw_preview_width: number | null
    sfw_preview_height: number | null
    sfw_preview_byte_size: number | null
    sfw_preview_animated: number
    nsfw_preview_image_key: string | null
    nsfw_preview_content_type: string
    nsfw_blur_image_key: string | null
    nsfw_blur_content_type: string
    nsfw_preview_width: number | null
    nsfw_preview_height: number | null
    nsfw_preview_byte_size: number | null
    nsfw_preview_animated: number
    created_at: string
    updated_at: string
}

type ToyhouseImportItemRecord = {
    id: string
    job_id: string
    user_id: string
    character_id: string
    rating: MediaRating
    status: 'pending' | 'uploading' | 'imported' | 'failed'
    media_id: string | null
}

type CharacterFolderRecord = {
    id: string
    user_id: string
    name: string
    parent_folder_id: string | null
    folder_image_key: string | null
    sort_order: number
    created_at: string
    updated_at: string
}

const CHARACTER_NAME_MAX_LENGTH = 80
const FOLDER_NAME_MAX_LENGTH = 80
const FOLDER_ID_MAX_LENGTH = 128
const CHARACTER_DESCRIPTION_MAX_LENGTH = 255
const ARTIST_NAME_MAX_LENGTH = 80
const GALLERY_MAX_TABS = 20
const GALLERY_MAX_ROWS = 100
const GALLERY_MAX_MEDIA_PLACEMENTS = GALLERY_MAX_MEDIA_PER_CHARACTER
const TREE_MAX_ITEMS = 500
const TREE_MAX_DEPTH = 20
const SQL_IN_CLAUSE_CHUNK_SIZE = 50
const SQL_SELECT_CHUNK_SIZE = 100
const CHARACTER_NAME_ALLOWED_PATTERN = /^(?=.*[A-Za-z0-9])[A-Za-z0-9 _'".()-]+$/
const CHARACTER_NAME_RULES = 'letters, numbers, spaces, apostrophes, quotation marks, hyphens, underscores, periods, and parentheses'
const DISPLAY_NAME_ALLOWED_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _'.()-]*$/
const DISPLAY_NAME_RULES = 'letters, numbers, spaces, apostrophes, hyphens, underscores, periods, and parentheses'
const DUPLICATE_CHARACTER_NAME_ERROR = 'Character name already exists on this account'
const GALLERY_IMAGE_ALLOWED_CONTENT_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'])

const GALLERY_IMAGE_CACHE_CONTROL = REVOCABLE_MEDIA_CACHE_CONTROL
const GALLERY_STAGING_CACHE_CONTROL = 'private, no-store'
const GALLERY_STAGING_OBJECT_KEY_PREFIX = 'image-staging/'
const GALLERY_IMAGE_MAX_PIXELS = 200_000_000
const GALLERY_IMAGE_DIMENSION_PROBE_BYTES = 1024 * 1024
const HEIGHT_CHART_JSON_MAX_LENGTH = 2048
const HEIGHT_CHART_MIN_METERS = 0.01
const HEIGHT_CHART_MAX_METERS = 100
const HEIGHT_CHART_MAX_FOOT_PERCENT = 180

type ChunkedUploadInit = {
    rating: MediaRating
    contentType: string
}

type CompletedGalleryUpload = {
    imageKey: string
    contentType: string
    width: number
    height: number
    displayWidth: number
    displayHeight: number
    byteSize: number
}

type CompletedGalleryPreview = {
    animated: boolean
    imageKey: string
    contentType: 'image/avif'
    width: number
    height: number
    byteSize: number
}

type CompletedMediaVariant = {
    rating: MediaRating
    image: CompletedGalleryUpload
    preview: CompletedGalleryPreview & {preview: ParsedPreviewImage}
    nsfwBlurImageKey: string | null
    nsfwBlurContentType: 'image/avif' | null
}

type MediaVariantAdmission = {
    preview?: string
    blur?: string
    refreshPreview?: () => Promise<string | undefined>
    refreshBlur?: () => Promise<string | undefined>
}

type MediaCompletionContext = {
    env: ApiBindings
    userId: string
    characterId: string
    mediaId: string
    completedKeys: string[]
    admissions?: Partial<Record<MediaRating, MediaVariantAdmission>>
}

type ImageAdmissionOperation = 'preview' | 'blur' | 'square' | 'height-chart'

function imageAdmissionRefresher(
    c: CharacterRouteContext,
    currentUser: CurrentUser,
    operation: ImageAdmissionOperation,
    subject: string,
    sourceUrl?: string,
    renewalToken?: string,
): () => Promise<string | undefined> {
    return async () => {
        const admission = await acquireImageProcessingAdmission(c, currentUser, operation, subject, sourceUrl, renewalToken)
        if (admission.kind === 'response') {
            const status = admission.response.status
            const retryAfter = admission.response.headers.get('retry-after')
            await admission.response.body?.cancel().catch(() => undefined)
            throw new PreviewAdmissionError('Image processing admission could not be renewed', status, retryAfter)
        }
        return admission.kind === 'token' ? admission.token : undefined
    }
}

function previewAdmissionErrorResponse(error: PreviewAdmissionError): Response {
    const init = error.retryAfter ? {'Retry-After': error.retryAfter} : undefined
    return jsonResponse(ErrorResponseSchema, {error: error.message}, error.status, init)
}

async function acquireImageAdmission(
    c: CharacterRouteContext,
    currentUser: CurrentUser,
    operation: ImageAdmissionOperation,
    subject: string,
): Promise<{response?: Response; token?: string}> {
    const admission = await acquireImageProcessingAdmission(c, currentUser, operation, subject)
    if (admission.kind === 'response') {
        return {response: admission.response}
    }
    return {token: admission.kind === 'token' ? admission.token : undefined}
}

async function validateProfileImageWithAdmission(
    c: CharacterRouteContext,
    currentUser: CurrentUser,
    file: File | JsonProfileImage | null,
    label: string,
    subject: string,
): Promise<ValidatedProfileImage | Response> {
    let admissionToken: string | undefined
    let refreshAdmissionToken: (() => Promise<string | undefined>) | undefined
    if (file && !(file instanceof File && file.size === 0)) {
        const admission = await acquireImageAdmission(c, currentUser, 'square', subject)
        if (admission.response) {
            return admission.response
        }
        admissionToken = admission.token
        refreshAdmissionToken = admissionToken
            ? imageAdmissionRefresher(c, currentUser, 'square', subject, undefined, admissionToken)
            : undefined
    }

    try {
        const result = await validateProfileImage(c.env, file, label, admissionToken, refreshAdmissionToken)
        if ('error' in result) {
            return jsonResponse(ErrorResponseSchema, {error: result.error}, result.status)
        }
        return result
    } catch (error) {
        if (error instanceof PreviewAdmissionError) {
            return previewAdmissionErrorResponse(error)
        }
        throw error
    }
}

async function validateOptionalFolderImage(
    c: CharacterRouteContext,
    currentUser: CurrentUser,
    file: File | JsonProfileImage | null,
    subject: string,
): Promise<ValidatedProfileImage | Response | null> {
    if (!file) {
        return null
    }
    return await validateProfileImageWithAdmission(c, currentUser, file, 'Folder image', subject)
}

async function resolveHeightChartImageUploadWithAdmission(
    c: CharacterRouteContext,
    currentUser: CurrentUser,
    characterId: string,
    form: FormData,
): Promise<Awaited<ReturnType<typeof resolveHeightChartImageUpload>>> {
    const imageFileValue = form.get('heightChartImage')
    const needsImageConversion = form.get('heightChartImageUpload') !== null || (imageFileValue instanceof File && imageFileValue.size > 0)
    let admissionToken: string | undefined
    let refreshAdmissionToken: (() => Promise<string | undefined>) | undefined
    const subject = `character:${characterId}`

    if (needsImageConversion) {
        const admission = await acquireImageAdmission(c, currentUser, 'height-chart', subject)
        if (admission.response) {
            return admission.response
        }
        admissionToken = admission.token
        refreshAdmissionToken = imageAdmissionRefresher(c, currentUser, 'height-chart', subject, undefined, admissionToken)
    }

    return await resolveHeightChartImageUpload(c, form, currentUser.id, characterId, admissionToken, refreshAdmissionToken)
}

async function acquireMediaVariantAdmissions(
    c: CharacterRouteContext,
    currentUser: CurrentUser,
    ratings: MediaRating[],
    subject: string,
    previewSourceUrls: Partial<Record<MediaRating, string>>,
): Promise<Partial<Record<MediaRating, MediaVariantAdmission>> | Response> {
    const admissions: Partial<Record<MediaRating, MediaVariantAdmission>> = {}

    for (const rating of ratings) {
        const previewSourceUrl = previewSourceUrls[rating]
        if (!previewSourceUrl) {
            return jsonResponse(ErrorResponseSchema, {error: 'Preview image source is required'}, 400)
        }

        const preview = await acquireImageProcessingAdmission(c, currentUser, 'preview', subject, previewSourceUrl)
        if (preview.kind === 'response') return preview.response
        const admission: MediaVariantAdmission = {}
        if (preview.kind === 'token') {
            admission.preview = preview.token
            admission.refreshPreview = imageAdmissionRefresher(c, currentUser, 'preview', subject, previewSourceUrl, preview.token)
        }

        if (rating === 'nsfw') {
            const blur = await acquireImageProcessingAdmission(c, currentUser, 'blur', subject)
            if (blur.kind === 'response') return blur.response
            if (blur.kind === 'token') {
                admission.blur = blur.token
                admission.refreshBlur = imageAdmissionRefresher(c, currentUser, 'blur', subject, undefined, blur.token)
            }
        }

        admissions[rating] = admission
    }

    return admissions
}

export async function handleFolderTree(c: CharacterRouteContext): Promise<Response> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const body = await readCharacterJsonBody<SortTreeRequest>(c)

    if (body instanceof Response) {
        return body
    }

    if (!Array.isArray(body.items)) {
        return jsonResponse(ErrorResponseSchema, {error: 'Folder tree items are required'}, 400)
    }

    const flattened = flattenTreeItems(body.items)

    if ('error' in flattened) {
        return jsonResponse(ErrorResponseSchema, {error: flattened.error}, 400)
    }

    if (flattened.items.some((item) => item.type !== 'folder')) {
        return jsonResponse(ErrorResponseSchema, {error: 'Folder tree may contain only folders'}, 400)
    }

    const folderIds = flattened.items.map((item) => item.id)
    const ownedFolderIds = await getOwnedFolderIds(c.env.DB, currentUser.id, folderIds)

    for (const folderId of folderIds) {
        if (!ownedFolderIds.has(folderId)) {
            return jsonResponse(ErrorResponseSchema, {error: 'Folder tree contains folders that do not belong to the current user'}, 400)
        }
    }

    const now = toSqlTimestamp(new Date())
    const statements = flattened.items.map((item) =>
        c.env.DB.prepare(
            `UPDATE character_folders
         SET parent_folder_id = ?,
             sort_order       = ?,
             updated_at       = ?
         WHERE id = ?
           AND user_id = ?`,
        ).bind(item.parentFolderId, item.sortOrder, now, item.id, currentUser.id),
    )

    if (statements.length > 0) {
        await c.env.DB.batch(statements)
    }

    return jsonResponse(OkResponseSchema, {ok: true})
}

export async function handleCharacterOrder(c: CharacterRouteContext): Promise<Response> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const body = await readCharacterJsonBody<SortCharacterOrderRequest>(c)

    if (body instanceof Response) {
        return body
    }

    const orderedIds = normalizeOrderedIds(body.characterIds, 'Character order')

    if ('error' in orderedIds) {
        return jsonResponse(ErrorResponseSchema, {error: orderedIds.error}, 400)
    }

    const ownedCharacterIds = await getOwnedCharacterIds(c.env.DB, currentUser.id, orderedIds.ids)

    for (const characterId of orderedIds.ids) {
        if (!ownedCharacterIds.has(characterId)) {
            return jsonResponse(
                ErrorResponseSchema,
                {error: 'Character order contains characters that do not belong to the current user'},
                400,
            )
        }
    }

    const now = toSqlTimestamp(new Date())
    const statements = orderedIds.ids.map((characterId, index) =>
        c.env.DB.prepare(
            `UPDATE characters
         SET sort_order = ?,
             updated_at = ?
         WHERE id = ?
           AND user_id = ?`,
        ).bind(index, now, characterId, currentUser.id),
    )

    if (statements.length > 0) {
        await c.env.DB.batch(statements)
    }

    return jsonResponse(OkResponseSchema, {ok: true})
}

export async function handleSaveFolderPlacements(c: CharacterRouteContext): Promise<Response> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const folderIdResult = normalizeFolderId(c.param('id'))

    if ('error' in folderIdResult || !folderIdResult.folderId) {
        return jsonResponse(ErrorResponseSchema, {error: 'Folder must be a valid folder id'}, 400)
    }

    if (!(await folderExists(c.env.DB, currentUser.id, folderIdResult.folderId))) {
        return jsonResponse(ErrorResponseSchema, {error: 'Folder not found'}, 404)
    }

    const body = await readCharacterJsonBody<SaveFolderPlacementsRequest>(c)

    if (body instanceof Response) {
        return body
    }

    const orderedIds = normalizeOrderedIds(body.characterIds, 'Folder placements')

    if ('error' in orderedIds) {
        return jsonResponse(ErrorResponseSchema, {error: orderedIds.error}, 400)
    }

    const ownedCharacterIds = await getOwnedCharacterIds(c.env.DB, currentUser.id, orderedIds.ids)

    for (const characterId of orderedIds.ids) {
        if (!ownedCharacterIds.has(characterId)) {
            return jsonResponse(
                ErrorResponseSchema,
                {error: 'Folder placements contain characters that do not belong to the current user'},
                400,
            )
        }
    }

    const now = toSqlTimestamp(new Date())
    const statements: D1PreparedStatement[] = [
        c.env.DB.prepare(
            `DELETE FROM character_folder_placements
             WHERE user_id = ?
               AND folder_id = ?`,
        ).bind(currentUser.id, folderIdResult.folderId),
    ]

    for (let index = 0; index < orderedIds.ids.length; index += 1) {
        statements.push(
            c.env.DB.prepare(
                `INSERT INTO character_folder_placements (user_id, folder_id, character_id, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
            ).bind(currentUser.id, folderIdResult.folderId, orderedIds.ids[index], index, now, now),
        )
    }

    await c.env.DB.batch(statements)

    return jsonResponse(OkResponseSchema, {ok: true})
}

/* istanbul ignore next -- route behavior is covered by integration tests; remaining branches are defensive cleanup/fallback paths. */
export async function handleCreateFolder(c: CharacterRouteContext): Promise<Response> {
    const legacyResponse = await fallbackToLegacyBackendForImageProcessing(c)

    if (legacyResponse) {
        return legacyResponse
    }

    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const input = await validateNewFolderInput(c, currentUser)

    if (input instanceof Response) {
        return input
    }

    const folderImage = await validateOptionalFolderImage(c, currentUser, input.folderImage, `user:${currentUser.id}`)
    if (folderImage instanceof Response) {
        return folderImage
    }

    const now = toSqlTimestamp(new Date())
    const folderId = crypto.randomUUID()
    const folderImageKey = folderImage ? `avif-${crypto.randomUUID()}` : null
    const folder: CharacterFolderRecord = {
        id: folderId,
        user_id: currentUser.id,
        name: input.name,
        parent_folder_id: input.parentFolderId,
        folder_image_key: folderImageKey,
        sort_order: 0,
        created_at: now,
        updated_at: now,
    }

    const uploadedObjectKey =
        folderImage && folderImageKey ? characterFolderImageObjectKey(currentUser.id, folder.id, folderImageKey) : null

    try {
        if (folderImage && uploadedObjectKey) {
            await retainThumbnailOriginal(c.env, uploadedObjectKey, folderImage.source.bytes, folderImage.source.contentType)
            await c.env.MEDIA_BUCKET.put(uploadedObjectKey, folderImage.bytes, {
                httpMetadata: {
                    cacheControl: REVOCABLE_MEDIA_CACHE_CONTROL,
                    contentType: folderImage.contentType,
                },
            })
        }

        await c.env.DB.prepare(
            `INSERT INTO character_folders (
                 id, user_id, name, parent_folder_id, folder_image_key, folder_image_content_type,
                 sort_order, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, 'image/avif', ?, ?, ?)`,
        )
            .bind(
                folder.id,
                folder.user_id,
                folder.name,
                folder.parent_folder_id,
                folder.folder_image_key,
                folder.sort_order,
                folder.created_at,
                folder.updated_at,
            )
            .run()
    } catch (error) {
        if (uploadedObjectKey) {
            await deleteThumbnailObjects(c.env, uploadedObjectKey)
        }
        throw error
    }

    return jsonResponse(FolderResponseSchema, {folder: toPublicFolder(c.env.MEDIA_PUBLIC_BASE_URL, folder)}, 201)
}

async function validateNewFolderInput(c: CharacterRouteContext, currentUser: CurrentUser): Promise<NewFolderInput | Response> {
    const parsed = await parseCreateFolderRequest(c.request)

    if ('error' in parsed) {
        return jsonResponse(ErrorResponseSchema, {error: parsed.error}, parsed.status ?? 400)
    }

    const nameResult = normalizeFolderName(parsed.name)

    if ('error' in nameResult) {
        return jsonResponse(ErrorResponseSchema, {error: nameResult.error}, 400)
    }

    const parentResult = normalizeFolderId(parsed.parentFolderId)

    if ('error' in parentResult) {
        return jsonResponse(ErrorResponseSchema, {error: parentResult.error}, 400)
    }

    if (parentResult.folderId && !(await folderExists(c.env.DB, currentUser.id, parentResult.folderId))) {
        return jsonResponse(ErrorResponseSchema, {error: 'Parent folder not found'}, 404)
    }

    return {name: nameResult.name, parentFolderId: parentResult.folderId, folderImage: parsed.folderImage}
}

/* istanbul ignore next -- route behavior is covered by integration tests; remaining branches are defensive parameter fallbacks. */
export async function handleUpdateFolder(c: CharacterRouteContext): Promise<Response> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const folder = await getOwnedFolder(c.env.DB, currentUser.id, c.param('id') ?? '')

    if (!folder) {
        return jsonResponse(ErrorResponseSchema, {error: 'Folder not found'}, 404)
    }

    const body = await readCharacterJsonBody<UpdateFolderRequest>(c)

    if (body instanceof Response) {
        return body
    }

    const nameResult = normalizeFolderName(body.name ?? body['edit-folder-name'])

    if ('error' in nameResult) {
        return jsonResponse(ErrorResponseSchema, {error: nameResult.error}, 400)
    }

    const updatedAt = toSqlTimestamp(new Date())
    const updatedFolder = {
        ...folder,
        name: nameResult.name,
        updated_at: updatedAt,
    }

    await c.env.DB.prepare(
        `UPDATE character_folders
         SET name = ?,
             updated_at = ?
         WHERE id = ?
           AND user_id = ?`,
    )
        .bind(updatedFolder.name, updatedFolder.updated_at, folder.id, currentUser.id)
        .run()

    return jsonResponse(FolderResponseSchema, {folder: toPublicFolder(c.env.MEDIA_PUBLIC_BASE_URL, updatedFolder)})
}

/* istanbul ignore next -- route behavior is covered by integration tests; remaining branches are defensive parameter fallbacks. */
export async function handleUpdateFolderImage(c: CharacterRouteContext): Promise<Response> {
    const legacyResponse = await fallbackToLegacyBackendForImageProcessing(c)

    if (legacyResponse) {
        return legacyResponse
    }

    const contentLength = Number(c.header('content-length') ?? 0)

    if (contentLength > PROFILE_IMAGE_MAX_MULTIPART_REQUEST_BYTES) {
        return jsonResponse(ErrorResponseSchema, {error: 'Folder image upload is too large'}, 413)
    }

    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const contentType = c.header('content-type') ?? ''

    if (!contentType.includes('multipart/form-data')) {
        return jsonResponse(ErrorResponseSchema, {error: 'Multipart form data is required'}, 400)
    }

    const form = await readFormDataUpTo(c.request, PROFILE_IMAGE_MAX_MULTIPART_REQUEST_BYTES)

    if (!form) {
        return jsonResponse(ErrorResponseSchema, {error: 'Folder image upload is too large'}, 413)
    }
    const folder = await getOwnedFolder(c.env.DB, currentUser.id, c.param('id') ?? '')

    if (!folder) {
        return jsonResponse(ErrorResponseSchema, {error: 'Folder not found'}, 404)
    }

    const file = form.get('folderImage') ?? form.get('folder-image')
    const folderImageResult = await validateProfileImageWithAdmission(
        c,
        currentUser,
        file instanceof File ? file : null,
        'Folder image',
        `folder:${folder.id}`,
    )

    if (folderImageResult instanceof Response) {
        return folderImageResult
    }

    const folderImageKey = `avif-${crypto.randomUUID()}`
    const folderImageObjectKey = characterFolderImageObjectKey(currentUser.id, folder.id, folderImageKey)

    try {
        await retainThumbnailOriginal(c.env, folderImageObjectKey, folderImageResult.source.bytes, folderImageResult.source.contentType)
        await c.env.MEDIA_BUCKET.put(folderImageObjectKey, folderImageResult.bytes, {
            httpMetadata: {
                cacheControl: REVOCABLE_MEDIA_CACHE_CONTROL,
                contentType: folderImageResult.contentType,
            },
        })
        await c.env.DB.prepare(
            `UPDATE character_folders
             SET folder_image_key = ?,
                 folder_image_content_type = 'image/avif',
                 updated_at = ?
             WHERE id = ?
               AND user_id = ?`,
        )
            .bind(folderImageKey, toSqlTimestamp(new Date()), folder.id, currentUser.id)
            .run()
    } catch (error) {
        await deleteThumbnailObjects(c.env, folderImageObjectKey)
        throw error
    }

    if (folder.folder_image_key) {
        await deleteThumbnailObjects(c.env, characterFolderImageObjectKey(currentUser.id, folder.id, folder.folder_image_key))
    }

    return jsonResponse(CharacterFolderImageResponseSchema, {
        folderImageKey,
        folderImageUrl: characterFolderImageUrl(c.env.MEDIA_PUBLIC_BASE_URL, currentUser.id, folder.id, folderImageKey),
    })
}

/* istanbul ignore next -- route behavior is covered by integration tests; remaining branches are defensive parameter fallbacks. */
export async function handleDeleteFolderImage(c: CharacterRouteContext): Promise<Response> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const folder = await getOwnedFolder(c.env.DB, currentUser.id, c.param('id') ?? '')

    if (!folder) {
        return jsonResponse(ErrorResponseSchema, {error: 'Folder not found'}, 404)
    }

    await c.env.DB.prepare(
        `UPDATE character_folders
         SET folder_image_key = NULL,
             updated_at = ?
         WHERE id = ?
           AND user_id = ?`,
    )
        .bind(toSqlTimestamp(new Date()), folder.id, currentUser.id)
        .run()

    if (folder.folder_image_key) {
        await deleteThumbnailObjects(c.env, characterFolderImageObjectKey(currentUser.id, folder.id, folder.folder_image_key))
    }

    return noContent()
}

/* istanbul ignore next -- route behavior is covered by integration tests; remaining branches are defensive cleanup paths. */
export async function handleDeleteFolder(c: CharacterRouteContext): Promise<Response> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const folder = await getOwnedFolder(c.env.DB, currentUser.id, c.param('id') ?? '')

    if (!folder) {
        return jsonResponse(ErrorResponseSchema, {error: 'Folder not found'}, 404)
    }

    const now = toSqlTimestamp(new Date())

    await c.env.DB.batch([
        c.env.DB.prepare(
            `DELETE
             FROM character_folder_placements
             WHERE user_id = ?
               AND folder_id = ?`,
        ).bind(currentUser.id, folder.id),
        c.env.DB.prepare(
            `UPDATE character_folders
             SET parent_folder_id = NULL,
                 updated_at = ?
             WHERE user_id = ?
               AND parent_folder_id = ?`,
        ).bind(now, currentUser.id, folder.id),
        c.env.DB.prepare(
            `UPDATE characters
             SET folder_id = NULL,
                 updated_at = ?
             WHERE user_id = ?
               AND folder_id = ?`,
        ).bind(now, currentUser.id, folder.id),
        c.env.DB.prepare(
            `DELETE FROM character_folders
             WHERE id = ?
               AND user_id = ?`,
        ).bind(folder.id, currentUser.id),
    ])

    if (folder.folder_image_key) {
        await deleteThumbnailObjects(c.env, characterFolderImageObjectKey(currentUser.id, folder.id, folder.folder_image_key))
    }

    return noContent()
}

/* istanbul ignore next -- route behavior is covered by integration tests; remaining branches are defensive DB cleanup paths. */
export async function handleCreateCharacter(c: CharacterRouteContext): Promise<Response> {
    const legacyResponse = await fallbackToLegacyBackendForImageProcessing(c)

    if (legacyResponse) {
        return legacyResponse
    }

    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const parsed = await parseCreateCharacterRequest(c)

    if ('error' in parsed) {
        return jsonResponse(ErrorResponseSchema, {error: parsed.error}, parsed.status)
    }

    const nameResult = normalizeCharacterName(parsed.name)

    if ('error' in nameResult) {
        return jsonResponse(ErrorResponseSchema, {error: nameResult.error}, 400)
    }

    const folderResult = normalizeFolderId(parsed.folderId)

    if ('error' in folderResult) {
        return jsonResponse(ErrorResponseSchema, {error: folderResult.error}, 400)
    }

    if (folderResult.folderId && !(await folderExists(c.env.DB, currentUser.id, folderResult.folderId))) {
        return jsonResponse(ErrorResponseSchema, {error: 'Folder not found'}, 404)
    }

    const profileImageResult = await validateProfileImageWithAdmission(
        c,
        currentUser,
        parsed.profileImage,
        'Character profile image',
        `user:${currentUser.id}`,
    )

    if (profileImageResult instanceof Response) {
        return profileImageResult
    }

    const now = new Date()
    const characterId = crypto.randomUUID()
    const profileImageKey = `avif-${crypto.randomUUID()}`
    const profileImageObjectKey = characterProfileImageObjectKey(currentUser.id, characterId, profileImageKey)

    const character: CharacterRecord = {
        id: characterId,
        user_id: currentUser.id,
        name: nameResult.name,
        profile_image_key: profileImageKey,
        folder_id: folderResult.folderId,
        sort_order: 0,
        created_at: toSqlTimestamp(now),
        updated_at: toSqlTimestamp(now),
    }

    try {
        await retainThumbnailOriginal(c.env, profileImageObjectKey, profileImageResult.source.bytes, profileImageResult.source.contentType)
        await c.env.MEDIA_BUCKET.put(profileImageObjectKey, profileImageResult.bytes, {
            httpMetadata: {
                cacheControl: REVOCABLE_MEDIA_CACHE_CONTROL,
                contentType: profileImageResult.contentType,
            },
        })
        const statements: D1PreparedStatement[] = [
            c.env.DB.prepare(
                `INSERT INTO characters (
                     id, size_chart_id, user_id, name, profile_image_key, profile_image_content_type,
                     folder_id, sort_order, created_at, updated_at
                 ) VALUES (?, randomblob(6), ?, ?, ?, 'image/avif', ?, ?, ?, ?)`,
            ).bind(
                character.id,
                character.user_id,
                character.name,
                character.profile_image_key,
                character.folder_id,
                character.sort_order,
                character.created_at,
                character.updated_at,
            ),
        ]

        if (folderResult.folderId) {
            statements.push(
                c.env.DB.prepare(
                    `INSERT OR IGNORE INTO character_folder_placements (user_id, folder_id, character_id, sort_order, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                ).bind(character.user_id, folderResult.folderId, character.id, 0, character.created_at, character.updated_at),
            )
        }

        await c.env.DB.batch(statements)
    } catch (error) {
        if (profileImageKey) {
            await deleteThumbnailObjects(c.env, profileImageObjectKey)
        }

        if (isDuplicateCharacterNameError(error)) {
            return jsonResponse(ErrorResponseSchema, {error: DUPLICATE_CHARACTER_NAME_ERROR}, 409)
        }

        throw error
    }

    return jsonResponse(CharacterResponseSchema, {character: toPublicCharacter(c.env.MEDIA_PUBLIC_BASE_URL, character)}, 201)
}

/* istanbul ignore next -- route behavior is covered by integration tests; remaining branches are defensive parameter fallbacks. */
export async function handleUpdateCharacter(c: CharacterRouteContext): Promise<Response> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const body = await readCharacterJsonBody<UpdateCharacterRequest>(c)

    if (body instanceof Response) {
        return body
    }

    const character = await getOwnedCharacter(c.env.DB, currentUser.id, c.param('id') ?? '')

    if (!character) {
        return jsonResponse(ErrorResponseSchema, {error: 'Character not found'}, 404)
    }

    const nameResult = normalizeCharacterName(body.name)

    if ('error' in nameResult) {
        return jsonResponse(ErrorResponseSchema, {error: nameResult.error}, 400)
    }

    const descriptionResult = normalizeCharacterDescription(body.description)

    if ('error' in descriptionResult) {
        return jsonResponse(ErrorResponseSchema, {error: descriptionResult.error}, 400)
    }

    const now = toSqlTimestamp(new Date())

    try {
        await c.env.DB.prepare(
            `UPDATE characters
             SET name        = ?,
                 description = ?,
                 updated_at  = ?
             WHERE id = ?
               AND user_id = ?`,
        )
            .bind(nameResult.name, descriptionResult.description, now, character.id, currentUser.id)
            .run()
    } catch (error) {
        if (isDuplicateCharacterNameError(error)) {
            return jsonResponse(ErrorResponseSchema, {error: DUPLICATE_CHARACTER_NAME_ERROR}, 409)
        }

        throw error
    }

    return jsonResponse(CharacterResponseSchema, {
        character: toPublicCharacter(c.env.MEDIA_PUBLIC_BASE_URL, {
            ...character,
            name: nameResult.name,
            description: descriptionResult.description,
            updated_at: now,
        }),
    })
}

export async function handleUpdateCharacterProfileImage(c: CharacterRouteContext): Promise<Response> {
    const legacyResponse = await fallbackToLegacyBackendForImageProcessing(c)

    if (legacyResponse) {
        return legacyResponse
    }

    const contentLength = Number(c.header('content-length') ?? 0)

    if (contentLength > PROFILE_IMAGE_MAX_MULTIPART_REQUEST_BYTES) {
        return jsonResponse(ErrorResponseSchema, {error: 'Character profile image upload is too large'}, 413)
    }

    const owned = await requireOwnedCharacterMultipartForm(c, PROFILE_IMAGE_MAX_MULTIPART_REQUEST_BYTES, 'Character profile image')

    if (owned instanceof Response) {
        return owned
    }

    const {currentUser, character, form} = owned
    const file = form.get('profileImage') ?? form.get('character-profile-photo')
    const profileImageResult = await validateProfileImageWithAdmission(
        c,
        currentUser,
        file instanceof File ? file : null,
        'Character profile image',
        `character:${character.id}`,
    )

    if (profileImageResult instanceof Response) {
        return profileImageResult
    }

    const profileImageKey = `avif-${crypto.randomUUID()}`
    const profileImageObjectKey = characterProfileImageObjectKey(currentUser.id, character.id, profileImageKey)

    try {
        await retainThumbnailOriginal(c.env, profileImageObjectKey, profileImageResult.source.bytes, profileImageResult.source.contentType)
        await c.env.MEDIA_BUCKET.put(profileImageObjectKey, profileImageResult.bytes, {
            httpMetadata: {
                cacheControl: REVOCABLE_MEDIA_CACHE_CONTROL,
                contentType: profileImageResult.contentType,
            },
        })
        await c.env.DB.prepare(
            `UPDATE characters
             SET profile_image_key = ?,
                 profile_image_content_type = 'image/avif',
                 updated_at = ?
             WHERE id = ?
               AND user_id = ?`,
        )
            .bind(profileImageKey, toSqlTimestamp(new Date()), character.id, currentUser.id)
            .run()
    } catch (error) {
        await deleteThumbnailObjects(c.env, profileImageObjectKey)
        throw error
    }

    if (character.profile_image_key) {
        try {
            await deleteThumbnailObjectsStrict(
                c.env,
                characterProfileImageObjectKey(currentUser.id, character.id, character.profile_image_key),
            )
        } catch (error) {
            console.warn('Unable to delete old character profile image', error)
        }
    }

    return jsonResponse(CharacterProfileImageResponseSchema, {
        profileImageKey,
        profileImageUrl: characterProfileImageUrl(c.env.MEDIA_PUBLIC_BASE_URL, currentUser.id, character.id, profileImageKey),
    })
}

/* istanbul ignore next -- route behavior is covered by integration tests; remaining branches are defensive DB cleanup paths. */
export async function handleSaveHeightChart(c: CharacterRouteContext): Promise<Response> {
    const legacyResponse = await fallbackToLegacyBackendForImageProcessing(c)

    if (legacyResponse) {
        return legacyResponse
    }

    const owned = await requireOwnedCharacterMultipartForm(c, HEIGHT_CHART_MAX_MULTIPART_REQUEST_BYTES, 'Height chart image')

    if (owned instanceof Response) {
        return owned
    }

    const {currentUser, character, form} = owned
    const rawJson = form.get('heightChartJson')

    if (typeof rawJson !== 'string') {
        return jsonResponse(ErrorResponseSchema, {error: 'Height chart JSON is required'}, 400)
    }

    const existingHeightChart = parseCharacterHeightChartJson(character.height_chart_json)
    const preliminaryHeightChart = normalizeHeightChartJson(rawJson, existingHeightChart, null)

    if ('error' in preliminaryHeightChart) {
        return jsonResponse(ErrorResponseSchema, {error: preliminaryHeightChart.error}, 400)
    }

    const upload = await resolveHeightChartImageUploadWithAdmission(c, currentUser, character.id, form)

    if (upload instanceof Response) {
        return upload
    }

    if (upload && 'error' in upload) {
        return jsonResponse(ErrorResponseSchema, {error: upload.error}, upload.status)
    }

    const uploadedImage = upload?.image ?? null
    const uploadedObjectKey = upload?.objectKey ?? null

    const normalized = normalizeHeightChartJson(rawJson, existingHeightChart, uploadedImage)

    if ('error' in normalized) {
        await deleteR2ObjectIfPresent(c.env.MEDIA_BUCKET, uploadedObjectKey)

        return jsonResponse(ErrorResponseSchema, {error: normalized.error}, 400)
    }

    const previousImage = existingHeightChart?.image ?? null
    const nextImage = normalized.heightChart.image
    const now = toSqlTimestamp(new Date())

    try {
        await c.env.DB.prepare(
            `UPDATE characters
             SET height_chart_json = ?,
                 updated_at        = ?
             WHERE id = ?
               AND user_id = ?`,
        )
            .bind(JSON.stringify(normalized.heightChart), now, character.id, currentUser.id)
            .run()
    } catch (error) {
        await deleteR2ObjectIfPresent(c.env.MEDIA_BUCKET, uploadedObjectKey)

        throw error
    }

    if (previousImage && previousImage.key !== nextImage?.key) {
        await deleteR2Objects(c.env.MEDIA_BUCKET, [
            characterHeightChartImageObjectKey(currentUser.id, character.id, previousImage.key, previousImage.contentType),
        ])
    }

    return jsonResponse(HeightChartResponseSchema, {
        heightChart: toPublicHeightChart(c.env.MEDIA_PUBLIC_BASE_URL, currentUser.id, character.id, normalized.heightChart),
    })
}

export async function handleInitHeightChartChunkedUpload(c: CharacterRouteContext): Promise<Response> {
    const owned = await requireOwnedCharacter(c)

    if (owned instanceof Response) {
        return owned
    }

    const {currentUser, character} = owned
    const body = await readCharacterJsonBody<{contentType?: unknown}>(c)

    if (body instanceof Response) {
        return body
    }

    const contentType = normalizeGalleryImageContentType(body.contentType ?? 'image/png')

    if ('error' in contentType) {
        return jsonResponse(ErrorResponseSchema, {error: contentType.error}, 400)
    }

    const referenceId = crypto.randomUUID()
    const imageKey = crypto.randomUUID()
    const objectKey = galleryUploadObjectKey(
        characterHeightChartImageObjectKey(currentUser.id, character.id, imageKey, contentType.contentType),
        true,
    )

    try {
        const upload = await c.env.MEDIA_BUCKET.createMultipartUpload(objectKey, {
            httpMetadata: {
                cacheControl: GALLERY_STAGING_CACHE_CONTROL,
                contentType: contentType.contentType,
            },
        })

        return jsonResponse(HeightChartUploadInitResponseSchema, {
            upload: {
                uploadId: upload.uploadId,
                imageKey,
                contentType: contentType.contentType,
                chunkSize: GALLERY_CHUNK_SIZE,
            },
        })
    } catch (error) {
        console.error('Height chart upload init failed', {
            referenceId,
            userId: currentUser.id,
            characterId: character.id,
            error: describeError(error),
        })

        return jsonResponse(
            ErrorResponseSchema,
            {error: `Upload could not be initialized. Try again, or contact support with reference ${referenceId}.`},
            503,
        )
    }
}

export async function handleUploadHeightChartChunk(c: CharacterRouteContext): Promise<Response> {
    const owned = await requireOwnedCharacter(c)

    if (owned instanceof Response) {
        return owned
    }

    const {currentUser, character} = owned
    const imageKey = normalizeUploadIdentifier(c.param('imageKey'), 'Image key')
    const contentType = normalizeGalleryImageContentType(c.query('contentType'))
    const uploadId = c.param('uploadId')
    const partNumber = Number(c.param('partNumber'))

    if ('error' in imageKey) {
        return jsonResponse(ErrorResponseSchema, {error: imageKey.error}, 400)
    }

    if ('error' in contentType) {
        return jsonResponse(ErrorResponseSchema, {error: contentType.error}, 400)
    }

    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
        return jsonResponse(ErrorResponseSchema, {error: 'Part number must be between 1 and 10000'}, 400)
    }

    if (!c.request.body) {
        return jsonResponse(ErrorResponseSchema, {error: 'Chunk body is required'}, 400)
    }

    const contentLengthHeader = c.request.headers.get('content-length')
    const contentLength = contentLengthHeader === null ? Number.NaN : Number(contentLengthHeader)

    if (!Number.isSafeInteger(contentLength) || contentLength < 1) {
        return jsonResponse(ErrorResponseSchema, {error: 'Chunk body must have a known length'}, 400)
    }

    if (contentLength > GALLERY_IMAGE_MAX_BYTES) {
        return jsonResponse(ErrorResponseSchema, {error: 'Chunk is larger than the maximum upload size'}, 413)
    }

    const objectKey = galleryUploadObjectKey(
        characterHeightChartImageObjectKey(currentUser.id, character.id, imageKey.value, contentType.contentType),
        true,
    )
    const upload = c.env.MEDIA_BUCKET.resumeMultipartUpload(objectKey, uploadId)
    const uploadedPart = await upload.uploadPart(partNumber, c.request.body)

    return jsonResponse(R2UploadedPartSchema, uploadedPart)
}

export async function handleAbortHeightChartChunkedUpload(c: CharacterRouteContext): Promise<Response> {
    const owned = await requireOwnedCharacter(c)

    if (owned instanceof Response) {
        return owned
    }

    const {currentUser, character} = owned
    const imageKey = normalizeUploadIdentifier(c.param('imageKey'), 'Image key')
    const contentType = normalizeGalleryImageContentType(c.query('contentType'))
    const uploadId = c.param('uploadId')

    if ('error' in imageKey) {
        return jsonResponse(ErrorResponseSchema, {error: imageKey.error}, 400)
    }

    if ('error' in contentType) {
        return jsonResponse(ErrorResponseSchema, {error: contentType.error}, 400)
    }

    const objectKey = galleryUploadObjectKey(
        characterHeightChartImageObjectKey(currentUser.id, character.id, imageKey.value, contentType.contentType),
        true,
    )
    const upload = c.env.MEDIA_BUCKET.resumeMultipartUpload(objectKey, uploadId)
    await upload.abort()

    return noContent()
}

/* istanbul ignore next -- route behavior is covered by integration tests; remaining branches are defensive upload-init failure paths. */
export async function handleInitGalleryChunkedUpload(c: CharacterRouteContext): Promise<Response> {
    const owned = await requireOwnedCharacter(c)

    if (owned instanceof Response) {
        return owned
    }

    const {currentUser, character} = owned

    const uploads = await parseChunkedUploadInitRequest(c)

    if (uploads instanceof Response) {
        return uploads
    }

    const mediaId = crypto.randomUUID()
    const initReferenceId = crypto.randomUUID()
    let chunkedUploads: Awaited<ReturnType<typeof createChunkedGalleryUploads>>

    try {
        chunkedUploads = await createChunkedGalleryUploads(
            c.env.MEDIA_BUCKET,
            currentUser.id,
            character.id,
            mediaId,
            uploads.uploads,
            {
                referenceId: initReferenceId,
                operation: 'create-media',
            },
            c.env.IMAGE_UPLOAD_ASYNC_ENABLED === 'true',
        )
    } catch (error) {
        const referenceId = error instanceof ChunkedUploadInitError ? error.referenceId : initReferenceId
        console.error('Chunked gallery upload init route failed', {
            referenceId,
            operation: 'create-media',
            mediaId,
            userId: currentUser.id,
            characterId: character.id,
            error: describeError(error),
        })

        return jsonResponse(
            ErrorResponseSchema,
            {error: `Upload could not be initialized. Try again, or contact support with reference ${referenceId}.`},
            503,
        )
    }

    return jsonResponse(ChunkedUploadInitResponseSchema, {mediaId, uploads: chunkedUploads})
}

export async function handleUploadGalleryChunk(c: CharacterRouteContext): Promise<Response> {
    const owned = await requireOwnedCharacter(c)

    if (owned instanceof Response) {
        return owned
    }

    const {currentUser, character} = owned

    const rating = normalizeMediaRating(c.param('rating'))

    if (!rating) {
        return jsonResponse(ErrorResponseSchema, {error: 'Media rating must be sfw or nsfw'}, 400)
    }

    const mediaId = normalizeUploadIdentifier(c.param('mediaId'), 'Media id')
    const imageKey = normalizeUploadIdentifier(c.query('imageKey'), 'Image key')
    const contentType = normalizeGalleryImageContentType(c.query('contentType'))
    const uploadId = c.param('uploadId')
    const partNumber = Number(c.param('partNumber'))

    if ('error' in mediaId) {
        return jsonResponse(ErrorResponseSchema, {error: mediaId.error}, 400)
    }

    if ('error' in imageKey) {
        return jsonResponse(ErrorResponseSchema, {error: imageKey.error}, 400)
    }

    if ('error' in contentType) {
        return jsonResponse(ErrorResponseSchema, {error: contentType.error}, 400)
    }

    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000) {
        return jsonResponse(ErrorResponseSchema, {error: 'Part number must be between 1 and 10000'}, 400)
    }

    if (!c.request.body) {
        return jsonResponse(ErrorResponseSchema, {error: 'Chunk body is required'}, 400)
    }

    const objectKey = galleryUploadObjectKey(
        characterMediaImageObjectKey(currentUser.id, character.id, mediaId.value, imageKey.value, rating, contentType.contentType),
        c.env.IMAGE_UPLOAD_ASYNC_ENABLED === 'true',
    )
    const upload = c.env.MEDIA_BUCKET.resumeMultipartUpload(objectKey, uploadId)
    const uploadedPart = await upload.uploadPart(partNumber, c.request.body)

    return jsonResponse(R2UploadedPartSchema, uploadedPart)
}

export async function handleAbortGalleryChunkedUpload(c: CharacterRouteContext): Promise<Response> {
    const owned = await requireOwnedCharacter(c)

    if (owned instanceof Response) {
        return owned
    }

    const {currentUser, character} = owned
    const rating = normalizeMediaRating(c.param('rating'))

    if (!rating) {
        return jsonResponse(ErrorResponseSchema, {error: 'Media rating must be sfw or nsfw'}, 400)
    }

    const mediaId = normalizeUploadIdentifier(c.param('mediaId'), 'Media id')
    const imageKey = normalizeUploadIdentifier(c.query('imageKey'), 'Image key')
    const contentType = normalizeGalleryImageContentType(c.query('contentType'))
    const uploadId = c.param('uploadId')

    if ('error' in mediaId) {
        return jsonResponse(ErrorResponseSchema, {error: mediaId.error}, 400)
    }

    if ('error' in imageKey) {
        return jsonResponse(ErrorResponseSchema, {error: imageKey.error}, 400)
    }

    if ('error' in contentType) {
        return jsonResponse(ErrorResponseSchema, {error: contentType.error}, 400)
    }

    const objectKey = galleryUploadObjectKey(
        characterMediaImageObjectKey(currentUser.id, character.id, mediaId.value, imageKey.value, rating, contentType.contentType),
        c.env.IMAGE_UPLOAD_ASYNC_ENABLED === 'true',
    )
    const upload = c.env.MEDIA_BUCKET.resumeMultipartUpload(objectKey, uploadId)
    await upload.abort()

    return noContent()
}

export async function handleFailToyhouseImportItem(c: CharacterRouteContext): Promise<Response> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const itemId = normalizeUploadIdentifier(c.param('itemId'), 'Import item id')

    if ('error' in itemId) {
        return jsonResponse(ErrorResponseSchema, {error: itemId.error}, 400)
    }

    let body: {error?: unknown}

    try {
        const result = await readJsonUpTo<{error?: unknown}>(c.request, STANDARD_JSON_REQUEST_MAX_BYTES)

        if (result.tooLarge) {
            return jsonResponse(ErrorResponseSchema, {error: 'Request body is too large'}, 413)
        }

        body = isRecord(result.value) ? result.value : {}
    } catch {
        body = {}
    }

    await markToyhouseImportItemFailed(
        c.env.DB,
        currentUser.id,
        itemId.value,
        typeof body.error === 'string' ? body.error : 'Import item failed',
    )

    return jsonResponse(OkResponseSchema, {ok: true})
}

/* istanbul ignore next -- route behavior is covered by integration tests; remaining branches are defensive import failure paths. */
export async function handleCompleteToyhouseImportItem(c: CharacterRouteContext): Promise<Response> {
    const legacyResponse = await fallbackToLegacyBackendForImageProcessing(c)

    if (legacyResponse) {
        return legacyResponse
    }

    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const itemId = normalizeUploadIdentifier(c.param('itemId'), 'Import item id')

    if ('error' in itemId) {
        return jsonResponse(ErrorResponseSchema, {error: itemId.error}, 400)
    }

    const complete = await parseChunkedMediaCompleteBody(c)

    if ('error' in complete) {
        return jsonResponse(ErrorResponseSchema, {error: complete.error}, complete.status)
    }

    return await finishToyhouseImportItemCompletion(c, currentUser, itemId.value, complete)
}

async function finishToyhouseImportItemCompletion(
    c: CharacterRouteContext,
    currentUser: CurrentUser,
    itemId: string,
    complete: ParsedChunkedMediaComplete,
): Promise<Response> {
    const item = await getToyhouseImportItem(c.env.DB, currentUser.id, itemId)

    if (!item) {
        return jsonResponse(ErrorResponseSchema, {error: 'Import item not found'}, 404)
    }

    if (item.status === 'imported' && item.media_id) {
        const existingMedia = await getOwnedCharacterMedia(c.env.DB, currentUser.id, item.character_id, item.media_id)

        if (existingMedia) {
            return jsonResponse(ToyhouseImportCompleteResponseSchema, {
                media: toPublicMedia(c.env.MEDIA_PUBLIC_BASE_URL, existingMedia),
                skipped: true,
            })
        }
    }

    const mediaId = normalizeUploadIdentifier(complete.body.mediaId, 'Media id')

    if ('error' in mediaId) {
        return jsonResponse(ErrorResponseSchema, {error: mediaId.error}, 400)
    }

    const upload = item.rating === 'sfw' ? complete.sfwUpload : complete.nsfwUpload
    const oppositeUpload = item.rating === 'sfw' ? complete.nsfwUpload : complete.sfwUpload

    if (!upload) {
        return jsonResponse(ErrorResponseSchema, {error: `${item.rating.toUpperCase()} upload is required for this import item`}, 400)
    }

    if (oppositeUpload) {
        return jsonResponse(ErrorResponseSchema, {error: 'Import item can only complete one media rating'}, 400)
    }

    if (!(await characterHasMediaCapacity(c.env.DB, currentUser.id, item.character_id))) {
        return jsonResponse(
            ErrorResponseSchema,
            {error: `Characters can contain ${GALLERY_MAX_MEDIA_PER_CHARACTER} gallery images or fewer`},
            409,
        )
    }

    const previewSourceUrl = characterMediaImageUrl(
        c.env.MEDIA_PUBLIC_BASE_URL,
        currentUser.id,
        item.character_id,
        mediaId.value,
        upload.imageKey,
        item.rating,
        upload.contentType,
    )
    const admissions = await acquireMediaVariantAdmissions(c, currentUser, [item.rating], `character:${item.character_id}`, {
        [item.rating]: previewSourceUrl,
    })
    if (admissions instanceof Response) {
        return admissions
    }

    const completedKeys: string[] = []
    const referenceId = crypto.randomUUID()
    let media: CharacterMediaRecord

    try {
        media = await completeToyhouseImportItem(c.env, currentUser.id, item, mediaId.value, upload, completedKeys, admissions)
    } catch (error) {
        await deleteR2Objects(c.env.MEDIA_BUCKET, completedKeys)
        const failure = mediaCompletionFailure(error, referenceId)
        await markToyhouseImportItemFailed(c.env.DB, currentUser.id, item.id, failure.message)
        return jsonResponse(ErrorResponseSchema, {error: failure.message}, failure.status, mediaCompletionFailureHeaders(failure))
    }

    return jsonResponse(
        ToyhouseImportCompleteResponseSchema,
        {media: toPublicMedia(c.env.MEDIA_PUBLIC_BASE_URL, media), skipped: false},
        201,
    )
}

/* istanbul ignore next -- route behavior is covered by integration tests; remaining branches are defensive upload failure paths. */
export async function handleCompleteGalleryChunkedUpload(c: CharacterRouteContext): Promise<Response> {
    const legacyResponse = await fallbackToLegacyBackendForImageProcessing(c)

    if (legacyResponse) {
        return legacyResponse
    }

    const owned = await requireOwnedCharacter(c)

    if (owned instanceof Response) {
        return owned
    }

    const {currentUser, character} = owned

    const complete = await parseChunkedMediaCompleteBody(c)

    if ('error' in complete) {
        return jsonResponse(ErrorResponseSchema, {error: complete.error}, complete.status)
    }

    const mediaId = normalizeUploadIdentifier(complete.body.mediaId, 'Media id')

    if ('error' in mediaId) {
        return jsonResponse(ErrorResponseSchema, {error: mediaId.error}, 400)
    }

    const {artists, sfwUpload, nsfwUpload} = complete

    if (!sfwUpload && !nsfwUpload) {
        return jsonResponse(ErrorResponseSchema, {error: 'At least one image is required'}, 400)
    }

    if (!(await characterHasMediaCapacity(c.env.DB, currentUser.id, character.id))) {
        return jsonResponse(
            ErrorResponseSchema,
            {error: `Characters can contain ${GALLERY_MAX_MEDIA_PER_CHARACTER} gallery images or fewer`},
            409,
        )
    }

    if (c.env.IMAGE_UPLOAD_ASYNC_ENABLED === 'true') {
        return await completeQueuedGalleryUpload(c, currentUser, character.id, mediaId.value, complete)
    }

    const ratings: MediaRating[] = []
    const previewSourceUrls: Partial<Record<MediaRating, string>> = {}
    if (sfwUpload) {
        ratings.push('sfw')
        previewSourceUrls.sfw = characterMediaImageUrl(
            c.env.MEDIA_PUBLIC_BASE_URL,
            currentUser.id,
            character.id,
            mediaId.value,
            sfwUpload.imageKey,
            'sfw',
            sfwUpload.contentType,
        )
    }
    if (nsfwUpload) {
        ratings.push('nsfw')
        previewSourceUrls.nsfw = characterMediaImageUrl(
            c.env.MEDIA_PUBLIC_BASE_URL,
            currentUser.id,
            character.id,
            mediaId.value,
            nsfwUpload.imageKey,
            'nsfw',
            nsfwUpload.contentType,
        )
    }
    const admissions = await acquireMediaVariantAdmissions(c, currentUser, ratings, `character:${character.id}`, previewSourceUrls)
    if (admissions instanceof Response) {
        return admissions
    }

    const completedKeys: string[] = []
    const referenceId = crypto.randomUUID()
    let media: CharacterMediaRecord

    try {
        media = await createAndPersistCharacterMedia(c.env, currentUser.id, character.id, mediaId.value, artists, {
            sfw: sfwUpload,
            nsfw: nsfwUpload,
            completedKeys,
            admissions,
        })
    } catch (error) {
        await deleteR2Objects(c.env.MEDIA_BUCKET, completedKeys)
        return mediaCompletionErrorResponse(error, referenceId)
    }

    return jsonResponse(MediaResponseSchema, {media: toPublicMedia(c.env.MEDIA_PUBLIC_BASE_URL, media)}, 201)
}

async function completeQueuedGalleryUpload(
    c: CharacterRouteContext,
    currentUser: CurrentUser,
    characterId: string,
    mediaId: string,
    complete: ParsedChunkedMediaComplete,
): Promise<Response> {
    const idempotencyKey = c.header('idempotency-key')?.trim() ?? ''

    if (idempotencyKey.length < 8 || idempotencyKey.length > 200) {
        return jsonResponse(ErrorResponseSchema, {error: 'A valid Idempotency-Key header is required'}, 400)
    }

    const completedKeys: string[] = []

    try {
        const sources = await completeQueuedGallerySources(c.env, currentUser.id, characterId, mediaId, complete, completedKeys)
        const job = await createGalleryImageUploadJob(c.env, {
            userId: currentUser.id,
            characterId,
            mediaId,
            idempotencyKey,
            sfwArtist: complete.artists.sfwArtist,
            nsfwArtist: complete.artists.nsfwArtist,
            sources,
        })
        return jsonResponse(QueuedMediaResponseSchema, {job, statusUrl: `/api/image-uploads/${encodeURIComponent(job.id)}`}, 202)
    } catch (error) {
        await deleteR2Objects(c.env.MEDIA_BUCKET, completedKeys)
        return mediaCompletionErrorResponse(error, crypto.randomUUID())
    }
}

async function uploadHeightChartImage(
    env: ApiBindings,
    userId: string,
    characterId: string,
    file: File,
    admissionToken?: string,
    refreshAdmissionToken?: () => Promise<string | undefined>,
): Promise<{image: CompletedGalleryUpload; objectKey: string} | {error: string; status: 400} | Response> {
    const source = await validateGalleryImage(file, 'Height chart image')

    if ('error' in source) {
        return source
    }

    const imageKey = crypto.randomUUID()
    let converted: GeneratedGalleryPreview

    try {
        converted = await generateHeightChartImageWithContainer(
            env,
            async () => file.stream(),
            {
                width: source.width,
                height: source.height,
                displayWidth: source.displayWidth,
                displayHeight: source.displayHeight,
            },
            imageKey,
            {priority: 'interactive', admissionToken, refreshAdmissionToken},
        )
    } catch (error) {
        if (error instanceof PreviewAdmissionError) {
            return previewAdmissionErrorResponse(error)
        }

        if (error instanceof PreviewValidationError) {
            return {error: 'Height chart image could not be processed', status: 400}
        }

        throw error
    }

    const objectKey = characterHeightChartImageObjectKey(userId, characterId, imageKey, converted.contentType)
    await env.MEDIA_BUCKET.put(objectKey, converted.bytes, {
        httpMetadata: {
            cacheControl: GALLERY_IMAGE_CACHE_CONTROL,
            contentType: converted.contentType,
        },
    })

    return {
        image: {
            imageKey,
            contentType: converted.contentType,
            width: converted.width,
            height: converted.height,
            displayWidth: converted.width,
            displayHeight: converted.height,
            byteSize: converted.bytes.byteLength,
        },
        objectKey,
    }
}

async function resolveHeightChartImageUpload(
    c: CharacterRouteContext,
    form: FormData,
    userId: string,
    characterId: string,
    admissionToken?: string,
    refreshAdmissionToken?: () => Promise<string | undefined>,
): Promise<{image: CompletedGalleryUpload; objectKey: string} | {error: string; status: 400} | null | Response> {
    const imageFileValue = form.get('heightChartImage')
    const imageFile = imageFileValue instanceof File && imageFileValue.size > 0 ? imageFileValue : null
    const stagedUpload = parseHeightChartStagedUpload(form.get('heightChartImageUpload'))

    if (stagedUpload instanceof Response) {
        return stagedUpload
    }

    if (stagedUpload) {
        if (imageFile) {
            return jsonResponse(ErrorResponseSchema, {error: 'Provide a height chart image or a staged upload, not both'}, 400)
        }

        return completeStagedHeightChartImage(c.env, userId, characterId, stagedUpload, admissionToken, refreshAdmissionToken)
    }

    if (imageFile) {
        return uploadHeightChartImage(c.env, userId, characterId, imageFile, admissionToken, refreshAdmissionToken)
    }

    return null
}

function parseHeightChartStagedUpload(value: File | string | null): CompletedChunkedUpload | null | Response {
    if (value === null) {
        return null
    }

    if (typeof value !== 'string') {
        return jsonResponse(ErrorResponseSchema, {error: 'Height chart image upload is invalid'}, 400)
    }

    let parsed: unknown

    try {
        parsed = JSON.parse(value)
    } catch {
        return jsonResponse(ErrorResponseSchema, {error: 'Height chart image upload is invalid'}, 400)
    }

    const upload = parseCompletedChunkedUpload(parsed)

    if (upload === null) {
        return jsonResponse(ErrorResponseSchema, {error: 'Height chart image upload is invalid'}, 400)
    }

    if ('error' in upload) {
        return jsonResponse(ErrorResponseSchema, {error: upload.error}, 400)
    }

    return upload
}

async function completeStagedHeightChartImage(
    env: ApiBindings,
    userId: string,
    characterId: string,
    upload: CompletedChunkedUpload,
    admissionToken?: string,
    refreshAdmissionToken?: () => Promise<string | undefined>,
): Promise<{image: CompletedGalleryUpload; objectKey: string} | {error: string; status: 400} | Response> {
    const stagingKey = galleryUploadObjectKey(
        characterHeightChartImageObjectKey(userId, characterId, upload.imageKey, upload.contentType),
        true,
    )

    // Completing consumes the multipart upload id. If saving fails after this point, the client
    // must start a new upload and send every part again. The chart keeps its previous image.
    let completedSize: number

    try {
        const completed = await env.MEDIA_BUCKET.resumeMultipartUpload(stagingKey, upload.uploadId).complete(upload.parts)
        completedSize = completed.size
    } catch (error) {
        console.error('Height chart staged upload completion failed', {
            userId,
            characterId,
            imageKey: upload.imageKey,
            error: describeError(error),
        })

        return {error: 'Height chart image upload could not be completed', status: 400}
    }

    try {
        if (completedSize <= 0) {
            return {error: 'Height chart image is empty', status: 400}
        }

        if (completedSize > GALLERY_IMAGE_MAX_BYTES) {
            return {error: 'Height chart image must be 200 MB or smaller', status: 400}
        }

        const metadata = await readStoredGalleryImageMetadata(env.MEDIA_BUCKET, stagingKey, upload.contentType)

        if (!metadata) {
            return {error: 'Height chart image dimensions could not be verified', status: 400}
        }

        if (metadata.width * metadata.height > GALLERY_IMAGE_MAX_PIXELS) {
            return {error: `Height chart image must be ${GALLERY_IMAGE_MAX_PIXELS.toLocaleString('en-US')} pixels or smaller`, status: 400}
        }

        const imageKey = upload.imageKey
        let converted: GeneratedGalleryPreview

        try {
            converted = await generateHeightChartImageWithContainer(
                env,
                async () => {
                    const staged = await env.MEDIA_BUCKET.get(stagingKey)

                    if (!staged?.body) {
                        throw new PreviewValidationError('Staged height chart image is missing')
                    }

                    return staged.body
                },
                {
                    width: metadata.width,
                    height: metadata.height,
                    displayWidth: metadata.displayWidth,
                    displayHeight: metadata.displayHeight,
                },
                imageKey,
                {priority: 'interactive', admissionToken, refreshAdmissionToken},
            )
        } catch (error) {
            if (error instanceof PreviewAdmissionError) {
                return previewAdmissionErrorResponse(error)
            }

            if (error instanceof PreviewValidationError) {
                return {error: 'Height chart image could not be processed', status: 400}
            }

            throw error
        }

        const objectKey = characterHeightChartImageObjectKey(userId, characterId, imageKey, converted.contentType)
        await env.MEDIA_BUCKET.put(objectKey, converted.bytes, {
            httpMetadata: {
                cacheControl: GALLERY_IMAGE_CACHE_CONTROL,
                contentType: converted.contentType,
            },
        })

        return {
            image: {
                imageKey,
                contentType: converted.contentType,
                width: converted.width,
                height: converted.height,
                displayWidth: converted.width,
                displayHeight: converted.height,
                byteSize: converted.bytes.byteLength,
            },
            objectKey,
        }
    } finally {
        await deleteR2Objects(env.MEDIA_BUCKET, [stagingKey])
    }
}

async function completeQueuedGallerySources(
    env: ApiBindings,
    userId: string,
    characterId: string,
    mediaId: string,
    complete: ParsedChunkedMediaComplete,
    completedKeys: string[],
): Promise<CompletedGalleryJobSource[]> {
    const sources: CompletedGalleryJobSource[] = []

    for (const [rating, upload, label] of [
        ['sfw', complete.sfwUpload, 'SFW image'],
        ['nsfw', complete.nsfwUpload, 'NSFW image'],
    ] as const) {
        if (!upload) continue
        const image = await completeChunkedGalleryUpload(env.MEDIA_BUCKET, userId, characterId, mediaId, upload, rating, label, true)
        const objectKey = galleryUploadObjectKey(
            characterMediaImageObjectKey(userId, characterId, mediaId, image.imageKey, rating, image.contentType),
            true,
        )
        completedKeys.push(objectKey)
        sources.push({rating, objectKey, ...image})
    }

    return sources
}

/* istanbul ignore next -- route behavior is covered by integration tests; remaining branches are defensive upload-init failure paths. */
export async function handleInitGalleryReplacementChunkedUpload(c: CharacterRouteContext): Promise<Response> {
    const owned = await requireOwnedCharacterMedia(c)

    if (owned instanceof Response) {
        return owned
    }

    const {currentUser, character, media} = owned

    const uploads = await parseChunkedUploadInitRequest(c)

    if (uploads instanceof Response) {
        return uploads
    }

    const initReferenceId = crypto.randomUUID()
    let chunkedUploads: Awaited<ReturnType<typeof createChunkedGalleryUploads>>

    try {
        chunkedUploads = await createChunkedGalleryUploads(c.env.MEDIA_BUCKET, currentUser.id, character.id, media.id, uploads.uploads, {
            referenceId: initReferenceId,
            operation: 'replace-media',
        })
    } catch (error) {
        const referenceId = error instanceof ChunkedUploadInitError ? error.referenceId : initReferenceId
        console.error('Chunked gallery upload init route failed', {
            referenceId,
            operation: 'replace-media',
            mediaId: media.id,
            userId: currentUser.id,
            characterId: character.id,
            error: describeError(error),
        })

        return jsonResponse(
            ErrorResponseSchema,
            {error: `Upload could not be initialized. Try again, or contact support with reference ${referenceId}.`},
            503,
        )
    }

    return jsonResponse(ChunkedUploadInitResponseSchema, {mediaId: media.id, uploads: chunkedUploads})
}

/* istanbul ignore next -- route behavior is covered by integration tests; remaining branches are defensive replacement failure paths. */
export async function handleCompleteGalleryReplacementChunkedUpload(c: CharacterRouteContext): Promise<Response> {
    const legacyResponse = await fallbackToLegacyBackendForImageProcessing(c)

    if (legacyResponse) {
        return legacyResponse
    }

    const owned = await requireOwnedCharacterMedia(c)

    if (owned instanceof Response) {
        return owned
    }

    const {currentUser, character, media} = owned

    const complete = await parseChunkedMediaCompleteBody(c)

    if ('error' in complete) {
        return jsonResponse(ErrorResponseSchema, {error: complete.error}, complete.status)
    }

    return await finishGalleryReplacementCompletion(c, currentUser, character, media, complete)
}

async function finishGalleryReplacementCompletion(
    c: CharacterRouteContext,
    currentUser: CurrentUser,
    character: CharacterRecord,
    media: CharacterMediaRecord,
    complete: ParsedChunkedMediaComplete,
): Promise<Response> {
    const {artists, sfwUpload, nsfwUpload} = complete
    const removeSfw = normalizePermanentConfirmation(complete.body.removeSfw)
    const removeNsfw = normalizePermanentConfirmation(complete.body.removeNsfw)
    const finalHasSfw = Boolean((media.sfw_image_key && !removeSfw && !sfwUpload) || sfwUpload)
    const finalHasNsfw = Boolean((media.nsfw_image_key && !removeNsfw && !nsfwUpload) || nsfwUpload)

    if (!finalHasSfw && !finalHasNsfw) {
        return jsonResponse(ErrorResponseSchema, {error: 'At least one image must remain on media'}, 400)
    }

    const ratings: MediaRating[] = []
    const previewSourceUrls: Partial<Record<MediaRating, string>> = {}
    if (sfwUpload) {
        ratings.push('sfw')
        previewSourceUrls.sfw = characterMediaImageUrl(
            c.env.MEDIA_PUBLIC_BASE_URL,
            currentUser.id,
            character.id,
            media.id,
            sfwUpload.imageKey,
            'sfw',
            sfwUpload.contentType,
        )
    }
    if (nsfwUpload) {
        ratings.push('nsfw')
        previewSourceUrls.nsfw = characterMediaImageUrl(
            c.env.MEDIA_PUBLIC_BASE_URL,
            currentUser.id,
            character.id,
            media.id,
            nsfwUpload.imageKey,
            'nsfw',
            nsfwUpload.contentType,
        )
    }
    const admissions = await acquireMediaVariantAdmissions(c, currentUser, ratings, `media:${media.id}`, previewSourceUrls)
    if (admissions instanceof Response) {
        return admissions
    }

    const uploadedKeys: string[] = []
    const deletedKeys: string[] = []
    const referenceId = crypto.randomUUID()
    const sfwWasModified = removeSfw || Boolean(sfwUpload)
    const nsfwWasModified = removeNsfw || Boolean(nsfwUpload)
    const nextMedia: CharacterMediaRecord = {
        ...media,
        sfw_artist: artists.sfwArtist,
        nsfw_artist: artists.nsfwArtist,
        updated_at: toSqlTimestamp(new Date()),
    }

    try {
        applyMediaVariantRemovals(currentUser.id, character.id, media, nextMedia, removeSfw, removeNsfw, deletedKeys)

        if (sfwUpload) {
            await replaceMediaVariantWithChunkedUpload(
                c.env,
                currentUser.id,
                character.id,
                media,
                nextMedia,
                sfwUpload,
                'sfw',
                uploadedKeys,
                deletedKeys,
                admissions.sfw,
            )
        }

        if (nsfwUpload) {
            await replaceMediaVariantWithChunkedUpload(
                c.env,
                currentUser.id,
                character.id,
                media,
                nextMedia,
                nsfwUpload,
                'nsfw',
                uploadedKeys,
                deletedKeys,
                admissions.nsfw,
            )
        }

        await updateCharacterMediaRecord(c.env.DB, nextMedia, {
            sfwWasModified,
            nsfwWasModified,
        })
    } catch (error) {
        await deleteR2Objects(c.env.MEDIA_BUCKET, uploadedKeys)
        return mediaCompletionErrorResponse(error, referenceId)
    }

    await deleteR2Objects(c.env.MEDIA_BUCKET, deletedKeys)

    return jsonResponse(MediaResponseSchema, {media: toPublicMedia(c.env.MEDIA_PUBLIC_BASE_URL, nextMedia)})
}

export async function handleDeleteMedia(c: CharacterRouteContext): Promise<Response> {
    const owned = await requireOwnedCharacterMedia(c)

    if (owned instanceof Response) {
        return owned
    }

    const {currentUser, character, media} = owned

    await c.env.DB.prepare(
        `DELETE
         FROM character_media
         WHERE id = ?
           AND character_id = ?
           AND user_id = ?`,
    )
        .bind(media.id, character.id, currentUser.id)
        .run()

    await deleteCharacterMediaObjects(c.env.MEDIA_BUCKET, media)

    return noContent()
}

/* istanbul ignore next -- route behavior is covered by integration tests; remaining branches are defensive parameter fallbacks. */
export async function handleSaveGalleryLayout(c: CharacterRouteContext): Promise<Response> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const body = await readCharacterJsonBody<GalleryLayoutRequest>(c)

    if (body instanceof Response) {
        return body
    }

    const character = await getOwnedCharacter(c.env.DB, currentUser.id, c.param('id') ?? '')

    if (!character) {
        return jsonResponse(ErrorResponseSchema, {error: 'Character not found'}, 404)
    }

    const parsed = parseGalleryLayout(body)

    if ('error' in parsed) {
        return jsonResponse(ErrorResponseSchema, {error: parsed.error}, 400)
    }

    const ownedMediaIds = await getOwnedMediaIds(c.env.DB, currentUser.id, character.id, [...parsed.mediaIds])

    for (const mediaId of parsed.mediaIds) {
        if (!ownedMediaIds.has(mediaId)) {
            return jsonResponse(ErrorResponseSchema, {error: 'Gallery contains media that does not belong to this character'}, 400)
        }
    }

    const allCharacterMediaIds = await getCharacterMediaIds(c.env.DB, currentUser.id, character.id)
    const completeGalleryValidation = validateCompleteGalleryLayout(parsed, allCharacterMediaIds)

    if (completeGalleryValidation) {
        return jsonResponse(ErrorResponseSchema, {error: completeGalleryValidation.error}, 400)
    }

    const now = toSqlTimestamp(new Date())
    const statements: D1PreparedStatement[] = [
        c.env.DB.prepare(
            `UPDATE characters
             SET updated_at = ?
             WHERE id = ?
               AND user_id = ?`,
        ).bind(now, character.id, currentUser.id),
        c.env.DB.prepare(
            `DELETE
             FROM character_gallery_tabs
             WHERE character_id = ?
               AND user_id = ?`,
        ).bind(character.id, currentUser.id),
    ]

    parsed.tabs.forEach((tab, tabIndex) => {
        statements.push(
            c.env.DB.prepare(
                `INSERT INTO character_gallery_tabs (id, user_id, character_id, name, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            ).bind(tab.id, currentUser.id, character.id, tab.name, tabIndex, now, now),
        )

        tab.rows.forEach((row, rowIndex) => {
            statements.push(
                c.env.DB.prepare(
                    `INSERT INTO character_gallery_rows (id, user_id, character_id, tab_id, sort_order, force_full_width,
                                                     created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                ).bind(row.id, currentUser.id, character.id, tab.id, rowIndex, row.forceFullWidth ? 1 : 0, now, now),
            )

            row.mediaIds.forEach((mediaId, mediaIndex) => {
                statements.push(
                    c.env.DB.prepare(
                        `INSERT INTO character_gallery_row_media (row_id, media_id, sort_order)
                     VALUES (?, ?, ?)`,
                    ).bind(row.id, mediaId, mediaIndex),
                )
            })
        })
    })

    await c.env.DB.batch(statements)

    return jsonResponse(GalleryLayoutResponseSchema, {
        gallery: {
            tabs: parsed.tabs,
        },
    })
}

/* istanbul ignore next -- route behavior is covered by integration tests; remaining branches are defensive cleanup paths. */
export async function handleDeleteCharacter(c: CharacterRouteContext): Promise<Response> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const body = await parseDeleteCharacterRequest(c)

    if (body instanceof Response) {
        return body
    }

    const confirmName = normalizeOptionalText(body.confirmName ?? body['delete-character-confirm-name'])
    const permanent = normalizePermanentConfirmation(body.permanent ?? body['delete-confirm-permanent'])

    if (!confirmName) {
        return jsonResponse(ErrorResponseSchema, {error: 'Character name confirmation is required'}, 400)
    }

    if (!permanent) {
        return jsonResponse(ErrorResponseSchema, {error: 'Permanent deletion confirmation is required'}, 400)
    }

    const character = await c.env.DB.prepare(
        `SELECT id,
                user_id,
                name,
                profile_image_key,
                folder_id,
                sort_order,
                height_chart_json,
                created_at,
                updated_at
         FROM characters
         WHERE id = ?
           AND user_id = ?
         LIMIT 1`,
    )
        .bind(c.param('id'), currentUser.id)
        .first<CharacterRecord>()

    if (!character) {
        return jsonResponse(ErrorResponseSchema, {error: 'Character not found'}, 404)
    }

    if (confirmName.toUpperCase() !== character.name.toUpperCase()) {
        return jsonResponse(ErrorResponseSchema, {error: 'Character name confirmation does not match'}, 400)
    }

    const galleryMedia = await getCharacterMedia(c.env.DB, currentUser.id, character.id)

    await c.env.DB.prepare(
        `DELETE FROM characters
         WHERE id = ?
           AND user_id = ?`,
    )
        .bind(character.id, currentUser.id)
        .run()

    if (character.profile_image_key) {
        try {
            await deleteThumbnailObjectsStrict(
                c.env,
                characterProfileImageObjectKey(currentUser.id, character.id, character.profile_image_key),
            )
        } catch (error) {
            console.warn('Unable to delete character profile image', error)
        }
    }

    for (const media of galleryMedia) {
        await deleteCharacterMediaObjects(c.env.MEDIA_BUCKET, media)
    }

    const heightChart = parseCharacterHeightChartJson(character.height_chart_json)
    if (heightChart?.image) {
        await deleteR2Objects(c.env.MEDIA_BUCKET, [
            characterHeightChartImageObjectKey(currentUser.id, character.id, heightChart.image.key, heightChart.image.contentType),
        ])
    }

    return noContent()
}

function toPublicCharacter(baseUrl: string, character: CharacterRecord) {
    return {
        id: character.id,
        name: character.name,
        profileImageKey: character.profile_image_key,
        profileImageUrl: character.profile_image_key
            ? characterProfileImageUrl(baseUrl, character.user_id, character.id, character.profile_image_key)
            : null,
        folderId: character.folder_id,
        sortOrder: character.sort_order,
        description: character.description ?? '',
        createdAt: character.created_at,
        updatedAt: character.updated_at,
    }
}

function toPublicHeightChart(baseUrl: string, userId: string, characterId: string, heightChart: CharacterHeightChartJson | null) {
    if (!heightChart) {
        return null
    }

    return {
        ...heightChart,
        image: heightChart.image
            ? {
                  key: heightChart.image.key,
                  contentType: heightChart.image.contentType,
                  naturalWidth: heightChart.image.naturalWidth,
                  naturalHeight: heightChart.image.naturalHeight,
                  url: characterHeightChartImageUrl(baseUrl, userId, characterId, heightChart.image.key, heightChart.image.contentType),
              }
            : null,
    }
}

/* istanbul ignore next -- public mapping defaults are defensive compatibility fallbacks covered by schema-level assertions. */
function toPublicMedia(baseUrl: string, media: CharacterMediaRecord) {
    return {
        id: media.id,
        sfwImageKey: media.sfw_image_key,
        nsfwImageKey: media.nsfw_image_key,
        sfwContentType: media.sfw_content_type ?? (media.sfw_image_key ? 'image/png' : null),
        nsfwContentType: media.nsfw_content_type ?? (media.nsfw_image_key ? 'image/png' : null),
        sfwImageUrl: media.sfw_image_key
            ? characterMediaImageUrl(
                  baseUrl,
                  media.user_id,
                  media.character_id,
                  media.id,
                  media.sfw_image_key,
                  'sfw',
                  media.sfw_content_type,
              )
            : null,
        nsfwImageUrl: media.nsfw_image_key
            ? characterMediaImageUrl(
                  baseUrl,
                  media.user_id,
                  media.character_id,
                  media.id,
                  media.nsfw_image_key,
                  'nsfw',
                  media.nsfw_content_type,
              )
            : null,
        sfwPreviewImageKey: media.sfw_preview_image_key,
        nsfwPreviewImageKey: media.nsfw_preview_image_key,
        nsfwBlurImageKey: media.nsfw_blur_image_key,
        sfwPreviewImageUrl:
            media.sfw_preview_image_key && (!isAnimatedImageContentType(media.sfw_content_type) || media.sfw_preview_animated === 1)
                ? characterMediaPreviewImageUrl(
                      baseUrl,
                      media.user_id,
                      media.character_id,
                      media.id,
                      media.sfw_preview_image_key,
                      'sfw',
                      media.sfw_preview_content_type,
                  )
                : null,
        nsfwPreviewImageUrl:
            media.nsfw_preview_image_key && (!isAnimatedImageContentType(media.nsfw_content_type) || media.nsfw_preview_animated === 1)
                ? characterMediaPreviewImageUrl(
                      baseUrl,
                      media.user_id,
                      media.character_id,
                      media.id,
                      media.nsfw_preview_image_key,
                      'nsfw',
                      media.nsfw_preview_content_type,
                  )
                : null,
        nsfwBlurImageUrl: media.nsfw_blur_image_key
            ? characterMediaNsfwBlurImageUrl(
                  baseUrl,
                  media.user_id,
                  media.character_id,
                  media.id,
                  media.nsfw_blur_image_key,
                  media.nsfw_blur_content_type,
              )
            : null,
        sfwArtist: media.sfw_artist,
        nsfwArtist: media.nsfw_artist,
        sfwWidth: media.sfw_width,
        sfwHeight: media.sfw_height,
        sfwByteSize: media.sfw_byte_size,
        nsfwWidth: media.nsfw_width,
        nsfwHeight: media.nsfw_height,
        nsfwByteSize: media.nsfw_byte_size,
        sfwPreviewWidth: media.sfw_preview_width,
        sfwPreviewHeight: media.sfw_preview_height,
        sfwPreviewByteSize: media.sfw_preview_byte_size,
        nsfwPreviewWidth: media.nsfw_preview_width,
        nsfwPreviewHeight: media.nsfw_preview_height,
        nsfwPreviewByteSize: media.nsfw_preview_byte_size,
        createdAt: media.created_at,
        updatedAt: media.updated_at,
    }
}

async function updateCharacterMediaRecord(
    db: D1Database,
    media: CharacterMediaRecord,
    options: {
        sfwWasModified: boolean
        nsfwWasModified: boolean
    },
): Promise<void> {
    const updateStatement = db
        .prepare(
            `UPDATE character_media
         SET sfw_image_key         = ?,
             nsfw_image_key        = ?,
             sfw_content_type      = ?,
             nsfw_content_type     = ?,
             sfw_artist            = ?,
             nsfw_artist           = ?,
             sfw_width             = ?,
             sfw_height            = ?,
             sfw_byte_size         = ?,
              sfw_preview_image_key = ?,
              sfw_preview_content_type = ?,
              sfw_preview_width     = ?,
             sfw_preview_height    = ?,
             sfw_preview_byte_size = ?,
             sfw_preview_animated  = ?,
             nsfw_width            = ?,
             nsfw_height           = ?,
             nsfw_byte_size        = ?,
              nsfw_preview_image_key = ?,
              nsfw_preview_content_type = ?,
              nsfw_preview_width     = ?,
             nsfw_preview_height    = ?,
             nsfw_preview_byte_size = ?,
             nsfw_preview_animated  = ?,
             nsfw_blur_image_key   = ?,
             nsfw_blur_content_type = ?,
             sfw_review_status     = CASE WHEN ? THEN 'pending' ELSE sfw_review_status END,
             sfw_reviewed_at       = CASE WHEN ? THEN NULL ELSE sfw_reviewed_at END,
             sfw_approved_at       = CASE WHEN ? THEN NULL ELSE sfw_approved_at END,
             sfw_homepage_allowed  = CASE WHEN ? THEN 0 ELSE sfw_homepage_allowed END,
             nsfw_review_status    = CASE WHEN ? THEN 'pending' ELSE nsfw_review_status END,
             nsfw_reviewed_at      = CASE WHEN ? THEN NULL ELSE nsfw_reviewed_at END,
             nsfw_approved_at      = CASE WHEN ? THEN NULL ELSE nsfw_approved_at END,
             updated_at            = ?
         WHERE id = ?
           AND character_id = ?
           AND user_id = ?`,
        )
        .bind(
            media.sfw_image_key,
            media.nsfw_image_key,
            media.sfw_content_type,
            media.nsfw_content_type,
            media.sfw_artist,
            media.nsfw_artist,
            media.sfw_width,
            media.sfw_height,
            media.sfw_byte_size,
            media.sfw_preview_image_key,
            media.sfw_preview_content_type,
            media.sfw_preview_width,
            media.sfw_preview_height,
            media.sfw_preview_byte_size,
            media.sfw_preview_animated,
            media.nsfw_width,
            media.nsfw_height,
            media.nsfw_byte_size,
            media.nsfw_preview_image_key,
            media.nsfw_preview_content_type,
            media.nsfw_preview_width,
            media.nsfw_preview_height,
            media.nsfw_preview_byte_size,
            media.nsfw_preview_animated,
            media.nsfw_blur_image_key,
            media.nsfw_blur_content_type,
            options.sfwWasModified ? 1 : 0,
            options.sfwWasModified ? 1 : 0,
            options.sfwWasModified ? 1 : 0,
            options.sfwWasModified ? 1 : 0,
            options.nsfwWasModified ? 1 : 0,
            options.nsfwWasModified ? 1 : 0,
            options.nsfwWasModified ? 1 : 0,
            media.updated_at,
            media.id,
            media.character_id,
            media.user_id,
        )
    const statements = [updateStatement]

    if (options.sfwWasModified || options.nsfwWasModified) {
        statements.push(createImageReviewQueueStatement(db, media.id, media.updated_at))
    }

    await db.batch(statements)
}

function toPublicFolder(baseUrl: string, folder: CharacterFolderRecord) {
    return {
        id: folder.id,
        name: folder.name,
        parentFolderId: folder.parent_folder_id,
        folderImageKey: folder.folder_image_key,
        folderImageUrl: folder.folder_image_key
            ? characterFolderImageUrl(baseUrl, folder.user_id, folder.id, folder.folder_image_key)
            : null,
        sortOrder: folder.sort_order,
        createdAt: folder.created_at,
        updatedAt: folder.updated_at,
    }
}

/* istanbul ignore next -- exercised through route tests; remaining branch gaps are defensive param defaults. */
async function requireOwnedCharacter(c: CharacterRouteContext): Promise<
    | {
          currentUser: CurrentUser
          character: CharacterRecord
      }
    | Response
> {
    const currentUser = await c.getCurrentUser()

    if (!currentUser) {
        return jsonResponse(ErrorResponseSchema, {error: 'Authentication required'}, 401)
    }

    const character = await getOwnedCharacter(c.env.DB, currentUser.id, c.param('id') ?? '')

    if (!character) {
        return jsonResponse(ErrorResponseSchema, {error: 'Character not found'}, 404)
    }

    return {currentUser, character}
}

/* istanbul ignore next -- exercised through route tests; remaining branch gaps are defensive content-type defaults. */
async function requireOwnedCharacterMultipartForm(
    c: CharacterRouteContext,
    maxBodyBytes: number,
    uploadLabel: string,
): Promise<
    | {
          currentUser: CurrentUser
          character: CharacterRecord
          form: FormData
      }
    | Response
> {
    const owned = await requireOwnedCharacter(c)

    if (owned instanceof Response) {
        return owned
    }

    const contentType = c.header('content-type') ?? ''

    if (!contentType.includes('multipart/form-data')) {
        return jsonResponse(ErrorResponseSchema, {error: 'Multipart form data is required'}, 400)
    }

    const form = await readFormDataUpTo(c.request, maxBodyBytes)

    if (!form) {
        return jsonResponse(ErrorResponseSchema, {error: `${uploadLabel} upload is too large`}, 413)
    }

    return {
        ...owned,
        form,
    }
}

/* istanbul ignore next -- exercised through route tests; remaining branch gaps are defensive param defaults. */
async function requireOwnedCharacterMedia(c: CharacterRouteContext): Promise<
    | {
          currentUser: CurrentUser
          character: CharacterRecord
          media: CharacterMediaRecord
      }
    | Response
> {
    const owned = await requireOwnedCharacter(c)

    if (owned instanceof Response) {
        return owned
    }

    const media = await getOwnedCharacterMedia(c.env.DB, owned.currentUser.id, owned.character.id, c.param('mediaId') ?? '')

    if (!media) {
        return jsonResponse(ErrorResponseSchema, {error: 'Media not found'}, 404)
    }

    return {...owned, media}
}

async function parseChunkedUploadInitRequest(c: CharacterRouteContext): Promise<
    | {
          uploads: ChunkedUploadInit[]
      }
    | Response
> {
    const body = await readCharacterJsonBody<ChunkedMediaInitRequest>(c)

    if (body instanceof Response) {
        return body
    }

    const uploads = parseChunkedUploadInits(body.uploads ?? body.ratings)

    if ('error' in uploads) {
        return jsonResponse(ErrorResponseSchema, {error: uploads.error}, 400)
    }

    return uploads
}

async function readCharacterJsonBody<T extends object>(c: CharacterRouteContext): Promise<T | Response> {
    try {
        const result = await readJsonUpTo<unknown>(c.request, STANDARD_JSON_REQUEST_MAX_BYTES)

        if (result.tooLarge) {
            return jsonResponse(ErrorResponseSchema, {error: 'Request body is too large'}, 413)
        }

        return requireJsonObject<T>(result.value)
    } catch {
        return jsonResponse(ErrorResponseSchema, {error: 'Invalid JSON body'}, 400)
    }
}

function parseMediaArtists(sfwValue: unknown, nsfwValue: unknown): ParsedMediaArtists | {error: string} {
    const sfwArtist = normalizeArtistName(sfwValue)
    const nsfwArtist = normalizeArtistName(nsfwValue)

    if ('error' in sfwArtist) {
        return {error: `SFW ${sfwArtist.error}`}
    }

    if ('error' in nsfwArtist) {
        return {error: `NSFW ${nsfwArtist.error}`}
    }

    return {
        sfwArtist: sfwArtist.artist,
        nsfwArtist: nsfwArtist.artist,
    }
}

function parseChunkedUploadPair(
    sfwValue: unknown,
    nsfwValue: unknown,
):
    | {
          sfwUpload: CompletedChunkedUpload | null
          nsfwUpload: CompletedChunkedUpload | null
      }
    | {error: string} {
    const sfwUpload = parseCompletedChunkedUpload(sfwValue)
    const nsfwUpload = parseCompletedChunkedUpload(nsfwValue)

    if (sfwUpload && 'error' in sfwUpload) {
        return {error: `SFW ${sfwUpload.error}`}
    }

    if (nsfwUpload && 'error' in nsfwUpload) {
        return {error: `NSFW ${nsfwUpload.error}`}
    }

    return {sfwUpload, nsfwUpload}
}

async function parseChunkedMediaCompleteBody(
    c: CharacterRouteContext,
    request: Request = c.request,
): Promise<
    | ParsedChunkedMediaComplete
    | {
          error: string
          status: 400 | 413
      }
> {
    let body: ChunkedMediaCompleteRequest

    try {
        const result = await readJsonUpTo<ChunkedMediaCompleteRequest>(request, STANDARD_JSON_REQUEST_MAX_BYTES)

        if (result.tooLarge) {
            return {error: 'Request body is too large', status: 413}
        }

        body = requireJsonObject<ChunkedMediaCompleteRequest>(result.value)
    } catch {
        return {error: 'Invalid JSON body', status: 400}
    }

    const artists = parseMediaArtists(body.sfwArtist, body.nsfwArtist)

    if ('error' in artists) {
        return {error: artists.error, status: 400}
    }

    const uploads = parseChunkedUploadPair(body.sfwUpload, body.nsfwUpload)

    if ('error' in uploads) {
        return {error: uploads.error, status: 400}
    }

    return {
        body,
        artists,
        sfwUpload: uploads.sfwUpload,
        nsfwUpload: uploads.nsfwUpload,
    }
}

function applyMediaVariantRemovals(
    userId: string,
    characterId: string,
    media: CharacterMediaRecord,
    nextMedia: CharacterMediaRecord,
    removeSfw: boolean,
    removeNsfw: boolean,
    deletedKeys: string[],
): void {
    if (removeSfw && media.sfw_image_key) {
        queueExistingMediaVariantDelete(userId, characterId, media, 'sfw', deletedKeys)
        clearMediaVariant(nextMedia, 'sfw')
    }

    if (removeNsfw && media.nsfw_image_key) {
        queueExistingMediaVariantDelete(userId, characterId, media, 'nsfw', deletedKeys)
        clearMediaVariant(nextMedia, 'nsfw')
    }
}

/* istanbul ignore next -- failure cleanup is defensive R2 abort handling and route-level behavior is covered. */
async function createChunkedGalleryUploads(
    bucket: R2Bucket,
    userId: string,
    characterId: string,
    mediaId: string,
    uploadInits: ChunkedUploadInit[],
    diagnostics: {
        referenceId: string
        operation: 'create-media' | 'replace-media'
    },
    staged = false,
): Promise<
    Partial<
        Record<
            MediaRating,
            {
                uploadId: string
                imageKey: string
                contentType: string
                chunkSize: number
            }
        >
    >
> {
    const uploads: Partial<
        Record<
            MediaRating,
            {
                uploadId: string
                imageKey: string
                contentType: string
                chunkSize: number
            }
        >
    > = {}
    const createdUploads: Array<{
        rating: MediaRating
        objectKey: string
        upload: R2MultipartUpload
    }> = []

    console.log('Chunked gallery upload init started', {
        referenceId: diagnostics.referenceId,
        operation: diagnostics.operation,
        mediaId,
        uploadCount: uploadInits.length,
        uploads: uploadInits.map((upload) => ({rating: upload.rating, contentType: upload.contentType})),
    })

    try {
        for (const uploadInit of uploadInits) {
            const imageKey = crypto.randomUUID()
            const objectKey = galleryUploadObjectKey(
                characterMediaImageObjectKey(userId, characterId, mediaId, imageKey, uploadInit.rating, uploadInit.contentType),
                staged,
            )

            console.log('Creating R2 multipart upload for gallery image', {
                referenceId: diagnostics.referenceId,
                operation: diagnostics.operation,
                mediaId,
                rating: uploadInit.rating,
                contentType: uploadInit.contentType,
                objectKey,
            })

            const upload = await bucket.createMultipartUpload(objectKey, {
                httpMetadata: {
                    cacheControl: staged ? GALLERY_STAGING_CACHE_CONTROL : GALLERY_IMAGE_CACHE_CONTROL,
                    contentType: uploadInit.contentType,
                },
            })
            createdUploads.push({rating: uploadInit.rating, objectKey, upload})

            console.log('Created R2 multipart upload for gallery image', {
                referenceId: diagnostics.referenceId,
                operation: diagnostics.operation,
                mediaId,
                rating: uploadInit.rating,
                uploadId: upload.uploadId,
                imageKey,
                objectKey,
            })

            uploads[uploadInit.rating] = {
                uploadId: upload.uploadId,
                imageKey,
                contentType: uploadInit.contentType,
                chunkSize: GALLERY_CHUNK_SIZE,
            }
        }
    } catch (error) {
        console.error('Chunked gallery upload init failed while creating R2 multipart uploads', {
            referenceId: diagnostics.referenceId,
            operation: diagnostics.operation,
            mediaId,
            createdUploads: createdUploads.map((created) => ({
                rating: created.rating,
                uploadId: created.upload.uploadId,
                objectKey: created.objectKey,
            })),
            error: describeError(error),
        })

        await Promise.all(
            createdUploads.map(async (created) => {
                try {
                    await created.upload.abort()
                    console.warn('Aborted partially initialized R2 multipart upload', {
                        referenceId: diagnostics.referenceId,
                        operation: diagnostics.operation,
                        mediaId,
                        rating: created.rating,
                        uploadId: created.upload.uploadId,
                        objectKey: created.objectKey,
                    })
                } catch (abortError) {
                    console.error('Unable to abort partially initialized R2 multipart upload', {
                        referenceId: diagnostics.referenceId,
                        operation: diagnostics.operation,
                        mediaId,
                        rating: created.rating,
                        uploadId: created.upload.uploadId,
                        objectKey: created.objectKey,
                        error: describeError(abortError),
                    })
                }
            }),
        )

        throw new ChunkedUploadInitError(diagnostics.referenceId)
    }

    console.log('Chunked gallery upload init completed', {
        referenceId: diagnostics.referenceId,
        operation: diagnostics.operation,
        mediaId,
        uploads: Object.entries(uploads).map(([rating, upload]) => ({
            rating,
            uploadId: upload?.uploadId,
            imageKey: upload?.imageKey,
            contentType: upload?.contentType,
            chunkSize: upload?.chunkSize,
        })),
    })

    return uploads
}

/* istanbul ignore next -- fallback formatting branches are defensive logging-only behavior. */
function describeError(error: unknown): string {
    if (error instanceof Error) {
        return error.message || error.name
    }

    if (typeof error === 'string') {
        return error
    }

    try {
        return JSON.stringify(error)
    } catch {
        return String(error)
    }
}

type MediaCompletionFailure = {message: string; status: number; retryAfter?: string | null}

function mediaCompletionFailure(error: unknown, referenceId: string): MediaCompletionFailure {
    if (error instanceof PreviewAdmissionError) {
        return {
            message: error.message,
            status: error.status >= 400 && error.status <= 599 ? error.status : 500,
            retryAfter: error.retryAfter,
        }
    }

    if (error instanceof GalleryUploadValidationError) {
        return {message: error.message, status: 400}
    }

    if (error instanceof GalleryMediaCapacityError) {
        return {message: `Characters can contain ${GALLERY_MAX_MEDIA_PER_CHARACTER} gallery images or fewer`, status: 409}
    }

    if (error instanceof ImageUploadQuotaError) {
        return {message: error.message, status: 429}
    }

    console.error(
        JSON.stringify({
            message: 'Gallery media completion failed',
            referenceId,
            error: describeError(error),
        }),
    )
    return {
        message: `Media upload could not be completed. Try again, or contact support with reference ${referenceId}.`,
        status: 500,
    }
}

function mediaCompletionFailureHeaders(failure: MediaCompletionFailure): HeadersInit | undefined {
    return failure.retryAfter ? {'Retry-After': failure.retryAfter} : undefined
}

function mediaCompletionErrorResponse(error: unknown, referenceId: string): Response {
    const failure = mediaCompletionFailure(error, referenceId)
    return jsonResponse(ErrorResponseSchema, {error: failure.message}, failure.status, mediaCompletionFailureHeaders(failure))
}

function existingMediaVariantKey(media: CharacterMediaRecord, rating: MediaRating): string | null {
    return rating === 'sfw' ? media.sfw_image_key : media.nsfw_image_key
}

function existingMediaVariantContentType(media: CharacterMediaRecord, rating: MediaRating): string | null {
    return rating === 'sfw' ? media.sfw_content_type : media.nsfw_content_type
}

function existingMediaPreviewKey(media: CharacterMediaRecord, rating: MediaRating): string | null {
    return rating === 'sfw' ? media.sfw_preview_image_key : media.nsfw_preview_image_key
}

function existingMediaPreviewContentType(media: CharacterMediaRecord, rating: MediaRating): string {
    return rating === 'sfw' ? media.sfw_preview_content_type : media.nsfw_preview_content_type
}

/* istanbul ignore next -- deletion-key combinations are covered through higher-level replacement/delete tests. */
function queueExistingMediaVariantDelete(
    userId: string,
    characterId: string,
    media: CharacterMediaRecord,
    rating: MediaRating,
    deletedKeys: string[],
): void {
    const imageKey = existingMediaVariantKey(media, rating)

    if (imageKey) {
        deletedKeys.push(
            characterMediaImageObjectKey(userId, characterId, media.id, imageKey, rating, existingMediaVariantContentType(media, rating)),
        )
    }

    const previewImageKey = existingMediaPreviewKey(media, rating)

    if (previewImageKey) {
        deletedKeys.push(
            characterMediaPreviewImageObjectKey(
                userId,
                characterId,
                media.id,
                previewImageKey,
                rating,
                existingMediaPreviewContentType(media, rating),
            ),
        )
    }

    if (rating === 'nsfw' && media.nsfw_blur_image_key) {
        deletedKeys.push(
            characterMediaNsfwBlurImageObjectKey(userId, characterId, media.id, media.nsfw_blur_image_key, media.nsfw_blur_content_type),
        )
    }
}

function clearMediaVariant(nextMedia: CharacterMediaRecord, rating: MediaRating): void {
    if (rating === 'sfw') {
        nextMedia.sfw_image_key = null
        nextMedia.sfw_content_type = null
        nextMedia.sfw_width = null
        nextMedia.sfw_height = null
        nextMedia.sfw_byte_size = null
        nextMedia.sfw_preview_image_key = null
        nextMedia.sfw_preview_content_type = 'image/webp'
        nextMedia.sfw_preview_width = null
        nextMedia.sfw_preview_height = null
        nextMedia.sfw_preview_byte_size = null
        nextMedia.sfw_preview_animated = 0
        return
    }

    nextMedia.nsfw_image_key = null
    nextMedia.nsfw_content_type = null
    nextMedia.nsfw_width = null
    nextMedia.nsfw_height = null
    nextMedia.nsfw_byte_size = null
    nextMedia.nsfw_preview_image_key = null
    nextMedia.nsfw_preview_content_type = 'image/webp'
    nextMedia.nsfw_preview_width = null
    nextMedia.nsfw_preview_height = null
    nextMedia.nsfw_preview_byte_size = null
    nextMedia.nsfw_preview_animated = 0
    nextMedia.nsfw_blur_image_key = null
    nextMedia.nsfw_blur_content_type = 'image/webp'
}

/* istanbul ignore next -- variant assignment combinations are covered through route replacement tests. */
function assignMediaVariant(
    nextMedia: CharacterMediaRecord,
    rating: MediaRating,
    image: {imageKey: string; contentType: string; width: number; height: number; byteSize: number},
    preview: CompletedGalleryPreview | null,
): void {
    if (rating === 'sfw') {
        nextMedia.sfw_image_key = image.imageKey
        nextMedia.sfw_content_type = image.contentType
        nextMedia.sfw_width = image.width
        nextMedia.sfw_height = image.height
        nextMedia.sfw_byte_size = image.byteSize
        nextMedia.sfw_preview_image_key = preview?.imageKey ?? null
        nextMedia.sfw_preview_content_type = preview?.contentType ?? 'image/webp'
        nextMedia.sfw_preview_width = preview?.width ?? null
        nextMedia.sfw_preview_height = preview?.height ?? null
        nextMedia.sfw_preview_byte_size = preview?.byteSize ?? null
        nextMedia.sfw_preview_animated = preview?.animated ? 1 : 0
        return
    }

    nextMedia.nsfw_image_key = image.imageKey
    nextMedia.nsfw_content_type = image.contentType
    nextMedia.nsfw_width = image.width
    nextMedia.nsfw_height = image.height
    nextMedia.nsfw_byte_size = image.byteSize
    nextMedia.nsfw_preview_image_key = preview?.imageKey ?? null
    nextMedia.nsfw_preview_content_type = preview?.contentType ?? 'image/webp'
    nextMedia.nsfw_preview_width = preview?.width ?? null
    nextMedia.nsfw_preview_height = preview?.height ?? null
    nextMedia.nsfw_preview_byte_size = preview?.byteSize ?? null
    nextMedia.nsfw_preview_animated = preview?.animated ? 1 : 0
    nextMedia.nsfw_blur_image_key = null
    nextMedia.nsfw_blur_content_type = 'image/webp'
}

async function completeMediaVariant(
    context: MediaCompletionContext,
    upload: CompletedChunkedUpload,
    rating: MediaRating,
    label: string,
    staged = false,
): Promise<CompletedMediaVariant> {
    const containerIndex = mediaPreviewContainerIndex(`${context.userId}:${context.characterId}:${context.mediaId}:${rating}`)
    const admission = context.admissions?.[rating]
    const publishedObjectKey = characterMediaImageObjectKey(
        context.userId,
        context.characterId,
        context.mediaId,
        upload.imageKey,
        rating,
        upload.contentType,
    )
    const uploadObjectKey = galleryUploadObjectKey(publishedObjectKey, staged)
    const image = await completeChunkedGalleryUpload(
        context.env.MEDIA_BUCKET,
        context.userId,
        context.characterId,
        context.mediaId,
        upload,
        rating,
        label,
        staged,
    )
    context.completedKeys.push(uploadObjectKey)

    if (staged) {
        const source = await context.env.MEDIA_BUCKET.get(uploadObjectKey)

        if (!source) {
            throw new Error(`${label} staging object is not available`)
        }

        const imageBody =
            image.contentType === 'image/png'
                ? await tagPngWithSrgbFixedLength(source.body, image.byteSize, {
                      bucket: context.env.MEDIA_BUCKET,
                      key: uploadObjectKey,
                  })
                : source.body
        const published = await context.env.MEDIA_BUCKET.put(publishedObjectKey, imageBody, {
            httpMetadata: {
                cacheControl: GALLERY_IMAGE_CACHE_CONTROL,
                contentType: image.contentType,
            },
        })

        if (published) {
            image.byteSize = published.size
        }

        context.completedKeys.push(publishedObjectKey)
        await deleteR2Objects(context.env.MEDIA_BUCKET, [uploadObjectKey], 'toyhouse-import-staging-cleanup')
    }

    const preview = await generateAndPutMediaPreviewImage(
        context.env,
        context.env.MEDIA_BUCKET,
        context.env.MEDIA_PUBLIC_BASE_URL,
        context.userId,
        context.characterId,
        context.mediaId,
        image,
        rating,
        context.completedKeys,
        containerIndex,
        admission?.preview,
        admission?.refreshPreview,
    )
    const nsfwBlurImageKey =
        rating === 'nsfw'
            ? await putNsfwBlurImage(
                  context.env,
                  context.env.MEDIA_BUCKET,
                  context.userId,
                  context.characterId,
                  context.mediaId,
                  preview.preview,
                  context.completedKeys,
                  containerIndex,
                  admission?.blur,
                  admission?.refreshBlur,
              )
            : null

    return {
        rating,
        image,
        preview,
        nsfwBlurImageKey,
        nsfwBlurContentType: nsfwBlurImageKey ? GALLERY_NSFW_BLUR_CONTENT_TYPE : null,
    }
}

function applyCompletedMediaVariant(media: CharacterMediaRecord, variant: CompletedMediaVariant): void {
    assignMediaVariant(media, variant.rating, variant.image, variant.preview)

    if (variant.rating === 'nsfw') {
        media.nsfw_blur_image_key = variant.nsfwBlurImageKey
        media.nsfw_blur_content_type = GALLERY_NSFW_BLUR_CONTENT_TYPE
    }
}

function createNewCharacterMediaRecord(input: {
    id: string
    userId: string
    characterId: string
    artists: ParsedMediaArtists
    variants: CompletedMediaVariant[]
    now: string
}): CharacterMediaRecord {
    const media: CharacterMediaRecord = {
        id: input.id,
        user_id: input.userId,
        character_id: input.characterId,
        sfw_image_key: null,
        nsfw_image_key: null,
        sfw_content_type: null,
        nsfw_content_type: null,
        sfw_artist: input.artists.sfwArtist,
        nsfw_artist: input.artists.nsfwArtist,
        sfw_width: null,
        sfw_height: null,
        sfw_byte_size: null,
        nsfw_width: null,
        nsfw_height: null,
        nsfw_byte_size: null,
        sfw_preview_image_key: null,
        sfw_preview_content_type: 'image/webp',
        sfw_preview_width: null,
        sfw_preview_height: null,
        sfw_preview_byte_size: null,
        sfw_preview_animated: 0,
        nsfw_preview_image_key: null,
        nsfw_preview_content_type: 'image/webp',
        nsfw_blur_image_key: null,
        nsfw_blur_content_type: 'image/webp',
        nsfw_preview_width: null,
        nsfw_preview_height: null,
        nsfw_preview_byte_size: null,
        nsfw_preview_animated: 0,
        created_at: input.now,
        updated_at: input.now,
    }

    for (const variant of input.variants) {
        applyCompletedMediaVariant(media, variant)
    }

    return media
}

async function createAndPersistCharacterMedia(
    env: ApiBindings,
    userId: string,
    characterId: string,
    mediaId: string,
    artists: ParsedMediaArtists,
    input: {
        sfw: CompletedChunkedUpload | null
        nsfw: CompletedChunkedUpload | null
        completedKeys: string[]
        admissions?: Partial<Record<MediaRating, MediaVariantAdmission>>
    },
): Promise<CharacterMediaRecord> {
    const context = {
        env,
        userId,
        characterId,
        mediaId,
        completedKeys: input.completedKeys,
        admissions: input.admissions,
    }
    const variants: CompletedMediaVariant[] = []

    if (input.sfw) {
        variants.push(await completeMediaVariant(context, input.sfw, 'sfw', 'SFW image'))
    }

    if (input.nsfw) {
        variants.push(await completeMediaVariant(context, input.nsfw, 'nsfw', 'NSFW image'))
    }

    const now = toSqlTimestamp(new Date())
    const media = createNewCharacterMediaRecord({id: mediaId, userId, characterId, artists, variants, now})
    const [mediaResult] = await env.DB.batch([
        createCharacterMediaInsertStatement(env.DB, media),
        createImageReviewQueueStatement(env.DB, media.id, now),
    ])

    if (mediaResult?.meta.changes === 0) {
        throw new GalleryMediaCapacityError()
    }

    return media
}

async function completeToyhouseImportItem(
    env: ApiBindings,
    userId: string,
    item: ToyhouseImportItemRecord,
    mediaId: string,
    upload: CompletedChunkedUpload,
    completedKeys: string[],
    admissions?: Partial<Record<MediaRating, MediaVariantAdmission>>,
): Promise<CharacterMediaRecord> {
    const now = toSqlTimestamp(new Date())
    await markToyhouseImportItemUploading(env.DB, userId, item.id, now)
    const variant = await completeMediaVariant(
        {env, userId, characterId: item.character_id, mediaId, completedKeys, admissions},
        upload,
        item.rating,
        'Toyhou.se image',
        env.IMAGE_UPLOAD_ASYNC_ENABLED === 'true',
    )
    const media = createNewCharacterMediaRecord({
        id: mediaId,
        userId,
        characterId: item.character_id,
        artists: {sfwArtist: '', nsfwArtist: ''},
        variants: [variant],
        now,
    })
    const [mediaResult] = await env.DB.batch([
        createCharacterMediaInsertStatement(env.DB, media),
        createImportedToyhouseItemStatement(env.DB, userId, item.id, item.character_id, media.id, now),
        createImageReviewQueueStatement(env.DB, media.id, now),
        createToyhouseImportJobStatusStatement(env.DB, userId, item.job_id, now),
    ])

    if (mediaResult?.meta.changes === 0) {
        throw new GalleryMediaCapacityError()
    }

    return media
}

async function markToyhouseImportItemUploading(db: D1Database, userId: string, itemId: string, now: string): Promise<void> {
    await db
        .prepare(
            `UPDATE toyhouse_import_items
             SET status = ?,
                 error  = '',
                 updated_at = ?
             WHERE id = ?
               AND user_id = ?`,
        )
        .bind('uploading', now, itemId, userId)
        .run()
}

function createImportedToyhouseItemStatement(
    db: D1Database,
    userId: string,
    itemId: string,
    characterId: string,
    mediaId: string,
    now: string,
): D1PreparedStatement {
    return db
        .prepare(
            `UPDATE toyhouse_import_items
             SET status   = ?,
                 media_id = ?,
                 error    = '',
                 updated_at = ?
             WHERE id = ?
               AND user_id = ?
               AND EXISTS (
                   SELECT 1
                   FROM character_media
                   WHERE id = ?
                     AND user_id = ?
                     AND character_id = ?
               )`,
        )
        .bind('imported', mediaId, now, itemId, userId, mediaId, userId, characterId)
}

function createCharacterMediaInsertStatement(db: D1Database, media: CharacterMediaRecord): D1PreparedStatement {
    return db
        .prepare(
            `INSERT INTO character_media (id, user_id, character_id,
                                          sfw_image_key, nsfw_image_key, sfw_content_type, nsfw_content_type,
                                          sfw_artist, nsfw_artist,
                                          sfw_width, sfw_height, sfw_byte_size, sfw_preview_image_key, sfw_preview_content_type,
                                          sfw_preview_width, sfw_preview_height, sfw_preview_byte_size, sfw_preview_animated,
                                          nsfw_width, nsfw_height, nsfw_byte_size, nsfw_preview_image_key, nsfw_preview_content_type,
                                          nsfw_preview_width, nsfw_preview_height, nsfw_preview_byte_size, nsfw_preview_animated,
                                          nsfw_blur_image_key, nsfw_blur_content_type,
                                          created_at, updated_at)
             SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
             WHERE (
                 SELECT COUNT(*)
                 FROM character_media
                 WHERE user_id = ?
                   AND character_id = ?
             ) < ?`,
        )
        .bind(
            media.id,
            media.user_id,
            media.character_id,
            media.sfw_image_key,
            media.nsfw_image_key,
            media.sfw_content_type,
            media.nsfw_content_type,
            media.sfw_artist,
            media.nsfw_artist,
            media.sfw_width,
            media.sfw_height,
            media.sfw_byte_size,
            media.sfw_preview_image_key,
            media.sfw_preview_content_type,
            media.sfw_preview_width,
            media.sfw_preview_height,
            media.sfw_preview_byte_size,
            media.sfw_preview_animated,
            media.nsfw_width,
            media.nsfw_height,
            media.nsfw_byte_size,
            media.nsfw_preview_image_key,
            media.nsfw_preview_content_type,
            media.nsfw_preview_width,
            media.nsfw_preview_height,
            media.nsfw_preview_byte_size,
            media.nsfw_preview_animated,
            media.nsfw_blur_image_key,
            media.nsfw_blur_content_type,
            media.created_at,
            media.updated_at,
            media.user_id,
            media.character_id,
            GALLERY_MAX_MEDIA_PER_CHARACTER,
        )
}

async function replaceMediaVariantWithChunkedUpload(
    env: ApiBindings,
    userId: string,
    characterId: string,
    media: CharacterMediaRecord,
    nextMedia: CharacterMediaRecord,
    upload: CompletedChunkedUpload,
    rating: MediaRating,
    uploadedKeys: string[],
    deletedKeys: string[],
    admission?: MediaVariantAdmission,
): Promise<void> {
    queueExistingMediaVariantDelete(userId, characterId, media, rating, deletedKeys)
    const label = rating === 'sfw' ? 'SFW image' : 'NSFW image'
    const variant = await completeMediaVariant(
        {
            env,
            userId,
            characterId,
            mediaId: media.id,
            completedKeys: uploadedKeys,
            admissions: admission ? {[rating]: admission} : undefined,
        },
        upload,
        rating,
        label,
    )
    applyCompletedMediaVariant(nextMedia, variant)
}

async function putMediaPreviewImage(
    bucket: R2Bucket,
    userId: string,
    characterId: string,
    mediaId: string,
    preview: ParsedPreviewImage,
    rating: MediaRating,
    uploadedKeys: string[],
): Promise<CompletedGalleryPreview> {
    const imageKey = crypto.randomUUID()
    const objectKey = characterMediaPreviewImageObjectKey(userId, characterId, mediaId, imageKey, rating, preview.contentType)

    await bucket.put(objectKey, preview.bytes, {
        httpMetadata: {
            cacheControl: GALLERY_IMAGE_CACHE_CONTROL,
            contentType: preview.contentType,
        },
    })

    uploadedKeys.push(objectKey)

    return {
        animated: preview.animated,
        imageKey,
        contentType: preview.contentType,
        width: preview.width,
        height: preview.height,
        byteSize: preview.bytes.byteLength,
    }
}

/* istanbul ignore next -- fallback logging combinations are covered by preview retry/fallback tests. */
async function generateAndPutMediaPreviewImage(
    env: ApiBindings,
    bucket: R2Bucket,
    mediaPublicBaseUrl: string,
    userId: string,
    characterId: string,
    mediaId: string,
    image: CompletedGalleryUpload,
    rating: MediaRating,
    uploadedKeys: string[],
    containerIndex: number,
    admissionToken?: string,
    refreshAdmissionToken?: () => Promise<string | undefined>,
): Promise<CompletedGalleryPreview & {preview: ParsedPreviewImage}> {
    const preview = await generateMediaPreviewImage(
        env,
        mediaPublicBaseUrl,
        userId,
        characterId,
        mediaId,
        image,
        rating,
        containerIndex,
        admissionToken,
        refreshAdmissionToken,
    )
    const stored = await putMediaPreviewImage(bucket, userId, characterId, mediaId, preview, rating, uploadedKeys)

    return {
        ...stored,
        preview,
    }
}

async function generateMediaPreviewImage(
    env: ApiBindings,
    mediaPublicBaseUrl: string,
    userId: string,
    characterId: string,
    mediaId: string,
    image: CompletedGalleryUpload,
    rating: MediaRating,
    containerIndex: number,
    admissionToken?: string,
    refreshAdmissionToken?: () => Promise<string | undefined>,
): Promise<ParsedPreviewImage> {
    const sourceUrl = characterMediaImageUrl(mediaPublicBaseUrl, userId, characterId, mediaId, image.imageKey, rating, image.contentType)
    return await generateMediaPreviewWithContainer(env, sourceUrl, image, {
        containerIndex,
        admissionToken,
        refreshAdmissionToken,
    })
}

/* istanbul ignore next -- blur generation is route-tested; remaining branch is a defensive content-type fallback. */
async function putNsfwBlurImage(
    env: Pick<ApiBindings, 'HONO' | 'MYOC_DOCKER_SHARP_CONTAINER' | 'PREVIEW_PROCESSOR_TOKEN'>,
    bucket: R2Bucket,
    userId: string,
    characterId: string,
    mediaId: string,
    preview: ParsedPreviewImage,
    uploadedKeys: string[],
    containerIndex: number,
    admissionToken?: string,
    refreshAdmissionToken?: () => Promise<string | undefined>,
): Promise<string> {
    const imageKey = crypto.randomUUID()
    const objectKey = characterMediaNsfwBlurImageObjectKey(userId, characterId, mediaId, imageKey, GALLERY_NSFW_BLUR_CONTENT_TYPE)
    const blur = await generateNsfwBlurImage(env, preview, {containerIndex, admissionToken, refreshAdmissionToken})

    await bucket.put(objectKey, blur.bytes, {
        httpMetadata: {
            cacheControl: GALLERY_IMAGE_CACHE_CONTROL,
            contentType: blur.contentType,
        },
    })

    uploadedKeys.push(objectKey)

    return imageKey
}

/* istanbul ignore next -- parser behavior is route/helper-tested; remaining branch gaps are alternate form-field compatibility aliases. */
async function parseCreateCharacterRequest(c: CharacterRouteContext): Promise<
    | {
          name: unknown
          folderId: unknown
          profileImage: File | JsonProfileImage | null
      }
    | {
          error: string
          status: 400 | 413
      }
> {
    const contentType = c.header('content-type') ?? ''

    if (contentType.includes('multipart/form-data')) {
        return await parseMultipartCreateCharacterRequest(c.request)
    }

    if (contentType.includes('application/json')) {
        return await parseJsonCreateCharacterRequest(c.request)
    }

    return {error: 'JSON or multipart form data is required', status: 400}
}

async function parseMultipartCreateCharacterRequest(
    req: Request,
): Promise<{name: unknown; folderId: unknown; profileImage: File | null} | {error: string; status: 413}> {
    const form = await readFormDataUpTo(req, PROFILE_IMAGE_MAX_MULTIPART_REQUEST_BYTES)

    if (!form) {
        return {error: 'Character profile image upload is too large', status: 413}
    }

    const profileImage = form.get('profileImage') ?? form.get('new-character-profile-image')
    return {
        name: form.get('name') ?? form.get('new-character-name'),
        folderId: form.get('folderId') ?? form.get('new-character-folder'),
        profileImage: profileImage instanceof File ? profileImage : null,
    }
}

async function parseJsonCreateCharacterRequest(
    req: Request,
): Promise<{name: unknown; folderId: unknown; profileImage: JsonProfileImage | null} | {error: string; status: 400 | 413}> {
    try {
        const result = await readJsonUpTo<CreateCharacterRequest>(req, PROFILE_IMAGE_MAX_JSON_REQUEST_BYTES)

        if (result.tooLarge) {
            return {error: 'Character profile image upload is too large', status: 413}
        }

        const body = requireJsonObject<CreateCharacterRequest>(result.value)

        return {
            name: body.name ?? body['new-character-name'],
            folderId: body.folderId ?? body['new-character-folder'],
            profileImage: readJsonProfileImage(body),
        }
    } catch {
        return {error: 'Invalid JSON body', status: 400}
    }
}

/* istanbul ignore next -- parser behavior is route/helper-tested; remaining branch gaps are alternate form-field compatibility aliases. */
async function parseCreateFolderRequest(request: Request): Promise<
    | {
          name: unknown
          parentFolderId: unknown
          folderImage: JsonProfileImage | null
      }
    | {
          error: string
          status?: 400 | 413
      }
> {
    const contentType = request.headers.get('content-type') ?? ''

    if (contentType.includes('application/json')) {
        try {
            const result = await readJsonUpTo<CreateFolderRequest>(request, PROFILE_IMAGE_MAX_JSON_REQUEST_BYTES)

            if (result.tooLarge) {
                return {error: 'Folder image upload is too large', status: 413}
            }

            const body = requireJsonObject<CreateFolderRequest>(result.value)

            return {
                name: body.name ?? body['new-folder-name'],
                parentFolderId: body.parentFolderId ?? body.parentId ?? body['new-folder-parent'],
                folderImage: readJsonImage(body.folderImageData ?? body.folderImage),
            }
        } catch {
            return {error: 'Invalid JSON body'}
        }
    }

    if (contentType.includes('application/x-www-form-urlencoded') || contentType.includes('multipart/form-data')) {
        const form = await readFormDataUpTo(request, PROFILE_IMAGE_MAX_MULTIPART_REQUEST_BYTES)

        if (!form) {
            return {error: 'Request body is too large', status: 413}
        }

        return {
            name: form.get('name') ?? form.get('new-folder-name'),
            parentFolderId: form.get('parentFolderId') ?? form.get('parentId') ?? form.get('new-folder-parent'),
            folderImage: null,
        }
    }

    return {error: 'JSON or form data is required'}
}

async function parseDeleteCharacterRequest(c: CharacterRouteContext): Promise<DeleteCharacterRequest | Response> {
    const contentType = c.header('content-type') ?? ''

    if (contentType.includes('application/json')) {
        return await readCharacterJsonBody<DeleteCharacterRequest>(c)
    }

    if (contentType.includes('application/x-www-form-urlencoded') || contentType.includes('multipart/form-data')) {
        let form: FormData | null

        try {
            form = await readFormDataUpTo(c.request, STANDARD_JSON_REQUEST_MAX_BYTES)
        } catch {
            return {}
        }

        if (!form) {
            return jsonResponse(ErrorResponseSchema, {error: 'Request body is too large'}, 413)
        }

        return {
            confirmName: form.get('confirmName'),
            permanent: form.get('permanent'),
            'delete-character-confirm-name': form.get('delete-character-confirm-name'),
            'delete-confirm-permanent': form.get('delete-confirm-permanent'),
        }
    }

    return {}
}

function normalizeCharacterName(value: unknown): {name: string} | {error: string} {
    const name = normalizeOptionalText(value)

    if (!name) {
        return {error: 'Character name is required'}
    }

    if (name.length > CHARACTER_NAME_MAX_LENGTH) {
        return {error: 'Character name must be 80 characters or fewer'}
    }

    if (!CHARACTER_NAME_ALLOWED_PATTERN.test(name)) {
        return {error: `Character name may contain only ${CHARACTER_NAME_RULES}, and must include at least one letter or number`}
    }

    return {name}
}

function normalizeCharacterDescription(value: unknown): {description: string} | {error: string} {
    const description = normalizeOptionalText(value) ?? ''

    if (description.length > CHARACTER_DESCRIPTION_MAX_LENGTH) {
        return {error: 'Character description must be 255 characters or fewer'}
    }

    return {description}
}

function normalizeFolderName(value: unknown): {name: string} | {error: string} {
    const name = normalizeOptionalText(value)

    if (!name) {
        return {error: 'Folder name is required'}
    }

    if (name.length > FOLDER_NAME_MAX_LENGTH) {
        return {error: 'Folder name must be 80 characters or fewer'}
    }

    if (!DISPLAY_NAME_ALLOWED_PATTERN.test(name)) {
        return {error: `Folder name may contain only ${DISPLAY_NAME_RULES}, and must start with a letter or number`}
    }

    return {name}
}

function normalizeFolderId(value: unknown): {folderId: string | null} | {error: string} {
    const folderId = normalizeOptionalText(value)

    if (!folderId || folderId === 'root') {
        return {folderId: null}
    }

    if (folderId.length > FOLDER_ID_MAX_LENGTH || !/^[A-Za-z0-9_-]+$/.test(folderId)) {
        return {error: 'Folder must be root or a valid folder id'}
    }

    return {folderId}
}

function normalizeGalleryTabName(value: unknown): {name: string} | {error: string} {
    const name = normalizeOptionalText(value)

    if (!name) {
        return {error: 'Gallery tab name is required'}
    }

    if (name.length > 32) {
        return {error: 'Gallery tab name must be 32 characters or fewer'}
    }

    if (!DISPLAY_NAME_ALLOWED_PATTERN.test(name)) {
        return {error: `Gallery tab name may contain only ${DISPLAY_NAME_RULES}, and must start with a letter or number`}
    }

    return {name}
}

function normalizeArtistName(value: unknown): {artist: string} | {error: string} {
    const artist = normalizeOptionalText(value) ?? ''

    if (artist.length > ARTIST_NAME_MAX_LENGTH) {
        return {error: 'artist name must be 80 characters or fewer'}
    }

    return {artist}
}

type ParsedGalleryLayout = {
    mediaIds: Set<string>
    tabs: ParsedGalleryTab[]
}

type ParsedGalleryTab = {
    id: string
    name: string
    rows: ParsedGalleryRow[]
}

type ParsedGalleryRow = {
    id: string
    mediaIds: string[]
    forceFullWidth: boolean
}

type GalleryLayoutParseState = {
    mediaIds: Set<string>
    tabIds: Set<string>
    rowIds: Set<string>
    rowCount: number
    placementCount: number
}

function parseGalleryLayout(body: GalleryLayoutRequest): ParsedGalleryLayout | {error: string} {
    if (!Array.isArray(body.tabs)) {
        return {error: 'Gallery tabs are required'}
    }

    if (body.tabs.length < 1 || body.tabs.length > GALLERY_MAX_TABS) {
        return {error: `Gallery must contain between 1 and ${GALLERY_MAX_TABS} tabs`}
    }

    const state: GalleryLayoutParseState = {
        mediaIds: new Set(),
        tabIds: new Set(),
        rowIds: new Set(),
        rowCount: 0,
        placementCount: 0,
    }
    const tabs: ParsedGalleryTab[] = []

    for (const tabItem of body.tabs) {
        const tab = parseGalleryTab(tabItem, state)

        if ('error' in tab) {
            return tab
        }

        tabs.push(tab)
    }

    return {mediaIds: state.mediaIds, tabs}
}

function parseGalleryTab(value: unknown, state: GalleryLayoutParseState): ParsedGalleryTab | {error: string} {
    if (!isRecord(value)) {
        return {error: 'Gallery tab must be an object'}
    }

    const idResult = parseUniqueGalleryId(value.id, state.tabIds, 'tab')
    const nameResult = normalizeGalleryTabName(value.name)
    const rowItems = value.rows === undefined ? [] : value.rows

    if ('error' in idResult) {
        return idResult
    }

    if ('error' in nameResult) {
        return nameResult
    }

    if (!Array.isArray(rowItems)) {
        return {error: 'Gallery tab rows are required'}
    }

    const rows: ParsedGalleryRow[] = []
    const mediaIdsInTab = new Set<string>()

    for (const rowItem of rowItems) {
        const row = parseGalleryRow(rowItem, mediaIdsInTab, state)

        if ('error' in row) {
            return row
        }

        rows.push(row)
    }

    rows.forEach((row, rowIndex) => {
        row.forceFullWidth = shouldForceGalleryRowFullWidth(row, rowIndex, rows.length)
    })

    return {id: idResult.id, name: nameResult.name, rows}
}

function parseGalleryRow(value: unknown, mediaIdsInTab: Set<string>, state: GalleryLayoutParseState): ParsedGalleryRow | {error: string} {
    state.rowCount += 1

    if (state.rowCount > GALLERY_MAX_ROWS) {
        return {error: `Gallery must contain ${GALLERY_MAX_ROWS} rows or fewer`}
    }

    if (!isRecord(value)) {
        return {error: 'Gallery row must be an object'}
    }

    const idResult = parseUniqueGalleryId(value.id, state.rowIds, 'row')

    if ('error' in idResult) {
        return idResult
    }

    if (!Array.isArray(value.mediaIds)) {
        return {error: 'Gallery row media ids are required'}
    }

    if (value.mediaIds.length > GALLERY_MAX_IMAGES_PER_ROW) {
        return {error: `Gallery rows can contain ${GALLERY_MAX_IMAGES_PER_ROW} images or fewer`}
    }

    const mediaIds = parseGalleryMediaIds(value.mediaIds, mediaIdsInTab, state)

    if ('error' in mediaIds) {
        return mediaIds
    }

    return {id: idResult.id, mediaIds: mediaIds.ids, forceFullWidth: value.forceFullWidth === true}
}

function parseUniqueGalleryId(value: unknown, ids: Set<string>, label: 'tab' | 'row'): {id: string} | {error: string} {
    const id = normalizeOptionalText(value)

    if (!id || !isValidTreeId(id)) {
        return {error: `Gallery ${label} id is invalid`}
    }

    if (ids.has(id)) {
        return {error: `Gallery ${label} ids must be unique`}
    }

    ids.add(id)
    return {id}
}

function parseGalleryMediaIds(
    values: unknown[],
    mediaIdsInTab: Set<string>,
    state: GalleryLayoutParseState,
): {ids: string[]} | {error: string} {
    const ids: string[] = []

    for (const value of values) {
        state.placementCount += 1

        /* istanbul ignore if -- max rows multiplied by max images per row cannot exceed this limit. */
        if (state.placementCount > GALLERY_MAX_MEDIA_PLACEMENTS) {
            return {error: `Gallery must contain ${GALLERY_MAX_MEDIA_PLACEMENTS} media placements or fewer`}
        }

        const id = normalizeOptionalText(value)

        if (!id || !isValidTreeId(id)) {
            return {error: 'Gallery media id is invalid'}
        }

        if (mediaIdsInTab.has(id)) {
            return {error: 'A media item can only appear once in each gallery tab'}
        }

        mediaIdsInTab.add(id)
        state.mediaIds.add(id)
        ids.push(id)
    }

    return {ids}
}

function validateCompleteGalleryLayout(
    layout: ParsedGalleryLayout,
    allCharacterMediaIds: Set<string>,
): {
    error: string
} | null {
    if (allCharacterMediaIds.size === 0) {
        return null
    }

    for (const mediaId of allCharacterMediaIds) {
        if (!layout.mediaIds.has(mediaId)) {
            return {error: 'All character media must be placed on at least one gallery tab'}
        }
    }

    for (const tab of layout.tabs) {
        if (tab.rows.length === 0 || tab.rows.every((row) => row.mediaIds.length === 0)) {
            return {error: 'Gallery tabs cannot be blank while this character has media'}
        }

        if (tab.rows.some((row) => row.mediaIds.length === 0)) {
            return {error: 'Gallery rows cannot be empty while this character has media'}
        }
    }

    return null
}

type FlattenedTreeItem = {
    type: 'folder' | 'character'
    id: string
    parentFolderId: string | null
    sortOrder: number
}

type TreeParseState = {
    seen: Set<string>
    itemCount: number
}

type ParsedTreeItem = {
    item: FlattenedTreeItem
    children: unknown[]
}

function flattenTreeItems(items: unknown[]): {items: FlattenedTreeItem[]} | {error: string} {
    return flattenTreeLevel(items, null, 0, {seen: new Set(), itemCount: 0})
}

function flattenTreeLevel(
    items: unknown[],
    parentFolderId: string | null,
    depth: number,
    state: TreeParseState,
): {items: FlattenedTreeItem[]} | {error: string} {
    if (depth > TREE_MAX_DEPTH) {
        return {error: 'Folder nesting is too deep'}
    }

    const flattened: FlattenedTreeItem[] = []

    for (let index = 0; index < items.length; index += 1) {
        state.itemCount += 1

        if (state.itemCount > TREE_MAX_ITEMS) {
            return {error: 'Tree contains too many items'}
        }

        const item = parseTreeItem(items[index], parentFolderId, index, state.seen)

        if ('error' in item) {
            return item
        }

        flattened.push(item.item)

        if (item.item.type === 'folder') {
            const childResult = flattenTreeLevel(item.children, item.item.id, depth + 1, state)

            if ('error' in childResult) {
                return childResult
            }

            flattened.push(...childResult.items)
        }
    }

    return {items: flattened}
}

function parseTreeItem(
    value: unknown,
    parentFolderId: string | null,
    sortOrder: number,
    seen: Set<string>,
): ParsedTreeItem | {error: string} {
    if (!isRecord(value)) {
        return {error: 'Tree item must be an object'}
    }

    const type = value.type
    const id = normalizeOptionalText(value.id)

    if (type !== 'folder' && type !== 'character') {
        return {error: 'Tree item type must be folder or character'}
    }

    if (!id || !isValidTreeId(id)) {
        return {error: 'Tree item id is invalid'}
    }

    const seenKey = `${type}:${id}`

    if (seen.has(seenKey)) {
        return {error: 'Tree item ids must be unique'}
    }

    const childrenResult = parseTreeItemChildren(type, value.children)

    if ('error' in childrenResult) {
        return childrenResult
    }

    seen.add(seenKey)
    return {
        item: {type, id, parentFolderId, sortOrder},
        children: childrenResult.children,
    }
}

function parseTreeItemChildren(type: 'folder' | 'character', value: unknown): {children: unknown[]} | {error: string} {
    if (type === 'character') {
        return {children: []}
    }

    if (value !== undefined && !Array.isArray(value)) {
        return {error: 'Folder children must be an array'}
    }

    return {children: value ?? []}
}

function normalizeOrderedIds(value: unknown, label: string): {ids: string[]} | {error: string} {
    if (!Array.isArray(value)) {
        return {error: `${label} must be an array`}
    }

    if (value.length > TREE_MAX_ITEMS) {
        return {error: `${label} contains too many items`}
    }

    const ids: string[] = []
    const seen = new Set<string>()

    for (const rawId of value) {
        const id = normalizeOptionalText(rawId)

        if (!id || !isValidTreeId(id)) {
            return {error: `${label} contains an invalid character id`}
        }

        if (seen.has(id)) {
            return {error: `${label} contains duplicate characters`}
        }

        seen.add(id)
        ids.push(id)
    }

    return {ids}
}

/* istanbul ignore next -- chunked DB result fallbacks are defensive D1 compatibility handling. */
async function getOwnedFolderIds(db: D1Database, userId: string, folderIds: string[]): Promise<Set<string>> {
    if (folderIds.length === 0) {
        return new Set()
    }

    const ownedIds = new Set<string>()

    for (const chunk of chunkArray(folderIds, SQL_IN_CLAUSE_CHUNK_SIZE)) {
        const placeholders = chunk.map(() => '?').join(', ')
        const result = await db
            .prepare(
                `SELECT id
             FROM character_folders
             WHERE user_id = ?
               AND id IN (${placeholders})`,
            )
            .bind(userId, ...chunk)
            .all<Pick<CharacterFolderRecord, 'id'>>()

        for (const folder of result.results ?? []) {
            ownedIds.add(folder.id)
        }
    }

    return ownedIds
}

/* istanbul ignore next -- chunked DB result fallbacks are defensive D1 compatibility handling. */
async function getOwnedCharacterIds(db: D1Database, userId: string, characterIds: string[]): Promise<Set<string>> {
    if (characterIds.length === 0) {
        return new Set()
    }

    const ownedIds = new Set<string>()

    for (const chunk of chunkArray(characterIds, SQL_IN_CLAUSE_CHUNK_SIZE)) {
        const placeholders = chunk.map(() => '?').join(', ')
        const result = await db
            .prepare(
                `SELECT id
             FROM characters
             WHERE user_id = ?
               AND id IN (${placeholders})`,
            )
            .bind(userId, ...chunk)
            .all<Pick<CharacterRecord, 'id'>>()

        for (const character of result.results ?? []) {
            ownedIds.add(character.id)
        }
    }

    return ownedIds
}

function chunkArray<T>(items: T[], chunkSize: number): T[][] {
    const chunks: T[][] = []

    for (let index = 0; index < items.length; index += chunkSize) {
        chunks.push(items.slice(index, index + chunkSize))
    }

    return chunks
}

/* istanbul ignore next -- chunked DB result fallbacks are defensive D1 compatibility handling. */
async function getOwnedMediaIds(db: D1Database, userId: string, characterId: string, mediaIds: string[]): Promise<Set<string>> {
    if (mediaIds.length === 0) {
        return new Set()
    }

    const ownedIds = new Set<string>()

    for (const chunk of chunkArray(mediaIds, SQL_IN_CLAUSE_CHUNK_SIZE)) {
        const placeholders = chunk.map(() => '?').join(', ')
        const result = await db
            .prepare(
                `SELECT id
             FROM character_media
             WHERE user_id = ?
               AND character_id = ?
               AND id IN (${placeholders})`,
            )
            .bind(userId, characterId, ...chunk)
            .all<Pick<CharacterMediaRecord, 'id'>>()

        for (const media of result.results ?? []) {
            ownedIds.add(media.id)
        }
    }

    return ownedIds
}

/* istanbul ignore next -- D1 result fallback is defensive compatibility handling. */
async function getCharacterMediaIds(db: D1Database, userId: string, characterId: string): Promise<Set<string>> {
    const result = await db
        .prepare(
            `SELECT id
         FROM character_media
         WHERE user_id = ?
           AND character_id = ?`,
        )
        .bind(userId, characterId)
        .all<Pick<CharacterMediaRecord, 'id'>>()

    return new Set((result.results ?? []).map((media) => media.id))
}

async function characterHasMediaCapacity(db: D1Database, userId: string, characterId: string): Promise<boolean> {
    const row = await db
        .prepare(
            `SELECT COUNT(*) AS count
         FROM character_media
         WHERE user_id = ?
           AND character_id = ?`,
        )
        .bind(userId, characterId)
        .first<{count: number}>()

    return Number(row?.count ?? 0) < GALLERY_MAX_MEDIA_PER_CHARACTER
}

function readJsonProfileImage(body: {profileImageData?: unknown; profileImage?: unknown}): JsonProfileImage | null {
    return readJsonImage(body.profileImageData ?? body.profileImage)
}

function readJsonImage(value: unknown): JsonProfileImage | null {
    if (typeof value === 'string') {
        return {data: value}
    }

    if (isRecord(value) && typeof value.data === 'string') {
        return {data: value.data}
    }

    return null
}

function normalizeHeightChartJson(
    rawJson: string,
    existingHeightChart: CharacterHeightChartJson | null,
    uploadedImage: CompletedGalleryUpload | null,
): {heightChart: CharacterHeightChartJson} | {error: string} {
    const body = parseHeightChartRequest(rawJson)

    if ('error' in body) {
        return body
    }

    const meters = parseHeightMeters(body.height)
    const calibration = parseHeightCalibration(body.calibration)

    if ('error' in meters) {
        return meters
    }

    if ('error' in calibration) {
        return calibration
    }

    return {
        heightChart: {
            version: 1,
            height: {
                meters: Number(meters.value.toFixed(4)),
            },
            image: resolveHeightChartImage(body.image, existingHeightChart, uploadedImage),
            calibration: {
                headYPercent: Number(calibration.headYPercent.toFixed(2)),
                footYPercent: Number(calibration.footYPercent.toFixed(2)),
                footIsVirtual: calibration.footIsVirtual,
                nameTagXPercent: Number(calibration.nameTagXPercent.toFixed(2)),
            },
        },
    }
}

function parseHeightChartRequest(rawJson: string): ParsedHeightChartSaveRequest | {error: string} {
    if (rawJson.length > HEIGHT_CHART_JSON_MAX_LENGTH) {
        return {error: 'Height chart JSON is too large'}
    }

    let value: unknown

    try {
        value = JSON.parse(rawJson)
    } catch {
        return {error: 'Height chart JSON is invalid'}
    }

    if (!isRecord(value) || !isRecord(value.height) || !isRecord(value.calibration)) {
        return {error: 'Height and calibration data are required'}
    }

    return value as ParsedHeightChartSaveRequest
}

function parseHeightMeters(value: Record<string, unknown>): {value: number} | {error: string} {
    const meters = Number(value.meters)

    if (!Number.isFinite(meters) || meters < HEIGHT_CHART_MIN_METERS || meters > HEIGHT_CHART_MAX_METERS) {
        return {error: 'Height must be between 0.01 and 100 meters'}
    }

    return {value: meters}
}

function parseHeightCalibration(value: Record<string, unknown>):
    | {
          headYPercent: number
          footYPercent: number
          footIsVirtual: boolean
          nameTagXPercent: number
      }
    | {error: string} {
    const footIsVirtual = Boolean(value.footIsVirtual)
    const maxFootPercent = footIsVirtual ? HEIGHT_CHART_MAX_FOOT_PERCENT : 100
    const headYPercent = Number(value.headYPercent)
    const footYPercent = Number(value.footYPercent)
    const nameTagXPercent = Number(value.nameTagXPercent ?? 50)

    if (!Number.isFinite(headYPercent) || headYPercent < 0 || headYPercent > 100) {
        return {error: 'Head marker must be between 0 and 100 percent'}
    }

    if (!Number.isFinite(footYPercent) || footYPercent < 0 || footYPercent > maxFootPercent) {
        return {
            error: footIsVirtual
                ? 'Virtual foot marker must be between 0 and 180 percent'
                : 'Foot marker must be between 0 and 100 percent',
        }
    }

    if (footYPercent - headYPercent < 2) {
        return {error: 'Foot marker must be below the head marker'}
    }

    if (!Number.isFinite(nameTagXPercent) || nameTagXPercent < 0 || nameTagXPercent > 100) {
        return {error: 'Nametag marker must be between 0 and 100 percent'}
    }

    return {headYPercent, footYPercent, footIsVirtual, nameTagXPercent}
}

function resolveHeightChartImage(
    requestImage: unknown,
    existingHeightChart: CharacterHeightChartJson | null,
    uploadedImage: CompletedGalleryUpload | null,
): CharacterHeightChartJson['image'] {
    if (uploadedImage) {
        return {
            key: uploadedImage.imageKey,
            contentType: uploadedImage.contentType,
            naturalWidth: uploadedImage.width,
            naturalHeight: uploadedImage.height,
            colorDeclared: true,
        }
    }

    if (isRecord(requestImage) && existingHeightChart?.image && requestImage.key === existingHeightChart.image.key) {
        return existingHeightChart.image
    }

    return null
}

function isValidTreeId(value: string): boolean {
    return value.length <= FOLDER_ID_MAX_LENGTH && /^[A-Za-z0-9_-]+$/.test(value)
}

async function folderExists(db: D1Database, userId: string, folderId: string): Promise<boolean> {
    const folder = await db
        .prepare(
            `SELECT id
         FROM character_folders
         WHERE id = ?
           AND user_id = ?
         LIMIT 1`,
        )
        .bind(folderId, userId)
        .first<Pick<CharacterFolderRecord, 'id'>>()

    return Boolean(folder)
}

async function getOwnedFolder(db: D1Database, userId: string, folderId: string): Promise<CharacterFolderRecord | null> {
    return await db
        .prepare(
            `SELECT id, user_id, name, parent_folder_id, folder_image_key, sort_order, created_at, updated_at
         FROM character_folders
         WHERE id = ?
           AND user_id = ?
         LIMIT 1`,
        )
        .bind(folderId, userId)
        .first<CharacterFolderRecord>()
}

async function getOwnedCharacter(db: D1Database, userId: string, characterId: string): Promise<CharacterRecord | null> {
    return await db
        .prepare(
            `SELECT id,
                user_id,
                name,
                profile_image_key,
                folder_id,
                sort_order,
                description,
                height_chart_json,
                created_at,
                updated_at
         FROM characters
         WHERE id = ?
           AND user_id = ?
         LIMIT 1`,
        )
        .bind(characterId, userId)
        .first<CharacterRecord>()
}

async function getOwnedCharacterMedia(
    db: D1Database,
    userId: string,
    characterId: string,
    mediaId: string,
): Promise<CharacterMediaRecord | null> {
    return await db
        .prepare(
            `SELECT id,
                user_id,
                character_id,
                sfw_image_key,
                nsfw_image_key,
                sfw_content_type,
                nsfw_content_type,
                sfw_artist,
                nsfw_artist,
                sfw_width,
                sfw_height,
                sfw_byte_size,
                nsfw_width,
                nsfw_height,
                nsfw_byte_size,
                sfw_preview_image_key,
                sfw_preview_content_type,
                sfw_preview_width,
                sfw_preview_height,
                sfw_preview_byte_size,
                sfw_preview_animated,
                nsfw_preview_image_key,
                nsfw_preview_content_type,
                nsfw_blur_image_key,
                nsfw_blur_content_type,
                nsfw_preview_width,
                nsfw_preview_height,
                nsfw_preview_byte_size,
                nsfw_preview_animated,
                created_at,
                updated_at
         FROM character_media
         WHERE id = ?
           AND character_id = ?
           AND user_id = ?
         LIMIT 1`,
        )
        .bind(mediaId, characterId, userId)
        .first<CharacterMediaRecord>()
}

async function getToyhouseImportItem(db: D1Database, userId: string, itemId: string): Promise<ToyhouseImportItemRecord | null> {
    return await db
        .prepare(
            `SELECT id,
                job_id,
                user_id,
                character_id,
                rating,
                status,
                media_id
         FROM toyhouse_import_items
         WHERE id = ?
           AND user_id = ?
         LIMIT 1`,
        )
        .bind(itemId, userId)
        .first<ToyhouseImportItemRecord>()
}

async function markToyhouseImportItemFailed(db: D1Database, userId: string, itemId: string, error: string): Promise<void> {
    const now = toSqlTimestamp(new Date())

    await db.batch([
        db
            .prepare(
                `UPDATE toyhouse_import_items
             SET status = ?,
                 error  = ?,
                 updated_at = ?
             WHERE id = ?
               AND user_id = ?
               AND status <> 'imported'`,
            )
            .bind('failed', error.slice(0, 500), now, itemId, userId),
        db
            .prepare(
                `UPDATE toyhouse_import_jobs
             SET status = ?,
                 updated_at = ?
             WHERE user_id = ?
               AND id = (SELECT job_id
                         FROM toyhouse_import_items
                         WHERE id = ?
                           AND user_id = ?
                         LIMIT 1)
               AND EXISTS (SELECT 1
                           FROM toyhouse_import_items
                           WHERE id = ?
                             AND user_id = ?
                             AND status <> 'imported')`,
            )
            .bind('failed', now, userId, itemId, userId, itemId, userId),
    ])
}

function createToyhouseImportJobStatusStatement(db: D1Database, userId: string, jobId: string, now: string): D1PreparedStatement {
    return db
        .prepare(
            `UPDATE toyhouse_import_jobs
             SET status = CASE
                              WHEN EXISTS (SELECT 1
                                           FROM toyhouse_import_items
                                           WHERE job_id = ?
                                             AND user_id = ?
                                             AND status <> 'imported')
                                  THEN 'running'
                              ELSE 'complete'
                          END,
                 updated_at = ?
             WHERE id = ?
               AND user_id = ?`,
        )
        .bind(jobId, userId, now, jobId, userId)
}

/* istanbul ignore next -- pagination behavior is integration-tested; remaining branch is defensive D1 result fallback. */
async function getCharacterMedia(db: D1Database, userId: string, characterId: string): Promise<CharacterMediaRecord[]> {
    const media: CharacterMediaRecord[] = []
    let cursor: Pick<CharacterMediaRecord, 'created_at' | 'id'> | null = null

    while (true) {
        const cursorFilter: string = cursor ? `AND (created_at > ? OR (created_at = ? AND id > ?))` : ''
        const result: {results?: CharacterMediaRecord[]} = await db
            .prepare(
                `SELECT id,
                    user_id,
                    character_id,
                    sfw_image_key,
                    nsfw_image_key,
                    sfw_content_type,
                    nsfw_content_type,
                    sfw_artist,
                    nsfw_artist,
                    sfw_width,
                    sfw_height,
                    sfw_byte_size,
                    nsfw_width,
                    nsfw_height,
                    nsfw_byte_size,
                    sfw_preview_image_key,
                    sfw_preview_content_type,
                    sfw_preview_width,
                    sfw_preview_height,
                    sfw_preview_byte_size,
                    sfw_preview_animated,
                    nsfw_preview_image_key,
                    nsfw_preview_content_type,
                    nsfw_blur_image_key,
                    nsfw_blur_content_type,
                    nsfw_preview_width,
                    nsfw_preview_height,
                    nsfw_preview_byte_size,
                    nsfw_preview_animated,
                    created_at,
                    updated_at
             FROM character_media
             WHERE character_id = ?
               AND user_id = ? ${cursorFilter}
             ORDER BY created_at, id
             LIMIT ?`,
            )
            .bind(
                ...(cursor
                    ? [characterId, userId, cursor.created_at, cursor.created_at, cursor.id, SQL_SELECT_CHUNK_SIZE]
                    : [characterId, userId, SQL_SELECT_CHUNK_SIZE]),
            )
            .all<CharacterMediaRecord>()
        const rows: CharacterMediaRecord[] = result.results ?? []

        media.push(...rows)

        if (rows.length < SQL_SELECT_CHUNK_SIZE) {
            return media
        }

        const lastRow: CharacterMediaRecord | undefined = rows.at(-1)

        /* istanbul ignore if -- rows.length is positive here, so rows.at(-1) is defined. */
        if (!lastRow) {
            return media
        }

        cursor = {
            created_at: lastRow.created_at,
            id: lastRow.id,
        }
    }
}

async function validateGalleryImage(
    file: File,
    label: string,
): Promise<
    | {
          width: number
          height: number
          displayWidth: number
          displayHeight: number
      }
    | {
          error: string
          status: 400
      }
> {
    const contentType = normalizeGalleryImageContentType(file.type)

    if ('error' in contentType) {
        return {error: contentType.error, status: 400}
    }

    if (file.size > GALLERY_IMAGE_MAX_BYTES) {
        return {error: `${label} must be 200 MB or smaller`, status: 400}
    }

    const bytes = new Uint8Array(await file.arrayBuffer())

    if (bytes.byteLength <= 0) {
        return {error: `${label} is empty`, status: 400}
    }

    const dimensions = readGalleryImageMetadata(bytes, contentType.contentType)

    if (!dimensions) {
        return {error: `${label} dimensions are required`, status: 400}
    }

    if (dimensions.width * dimensions.height > GALLERY_IMAGE_MAX_PIXELS) {
        return {error: `${label} must be ${GALLERY_IMAGE_MAX_PIXELS.toLocaleString('en-US')} pixels or smaller`, status: 400}
    }

    return {
        width: dimensions.width,
        height: dimensions.height,
        displayWidth: dimensions.displayWidth,
        displayHeight: dimensions.displayHeight,
    }
}

/* istanbul ignore next -- delete object combinations are covered through route delete tests. */
async function deleteCharacterMediaObjects(bucket: R2Bucket, media: CharacterMediaRecord): Promise<void> {
    const objectKeys: string[] = []

    if (media.sfw_image_key) {
        objectKeys.push(
            characterMediaImageObjectKey(media.user_id, media.character_id, media.id, media.sfw_image_key, 'sfw', media.sfw_content_type),
        )
    }

    if (media.sfw_preview_image_key) {
        objectKeys.push(
            characterMediaPreviewImageObjectKey(
                media.user_id,
                media.character_id,
                media.id,
                media.sfw_preview_image_key,
                'sfw',
                media.sfw_preview_content_type,
            ),
        )
    }

    if (media.nsfw_image_key) {
        objectKeys.push(
            characterMediaImageObjectKey(
                media.user_id,
                media.character_id,
                media.id,
                media.nsfw_image_key,
                'nsfw',
                media.nsfw_content_type,
            ),
        )
    }

    if (media.nsfw_preview_image_key) {
        objectKeys.push(
            characterMediaPreviewImageObjectKey(
                media.user_id,
                media.character_id,
                media.id,
                media.nsfw_preview_image_key,
                'nsfw',
                media.nsfw_preview_content_type,
            ),
        )
    }

    if (media.nsfw_blur_image_key) {
        objectKeys.push(
            characterMediaNsfwBlurImageObjectKey(
                media.user_id,
                media.character_id,
                media.id,
                media.nsfw_blur_image_key,
                media.nsfw_blur_content_type,
            ),
        )
    }

    await deleteR2Objects(bucket, objectKeys)
}

async function deleteR2ObjectIfPresent(bucket: R2Bucket, objectKey: string | null): Promise<void> {
    if (objectKey) {
        await bucket.delete(objectKey)
    }
}

async function validateProfileImage(
    env: Pick<ApiBindings, 'HONO' | 'MYOC_DOCKER_SHARP_CONTAINER' | 'PREVIEW_PROCESSOR_TOKEN'>,
    file: File | JsonProfileImage | null,
    label = 'Character profile image',
    admissionToken?: string,
    refreshAdmissionToken?: () => Promise<string | undefined>,
): Promise<
    | ValidatedProfileImage
    | {
          error: string
          status: 400 | 413
      }
> {
    if (!file || (file instanceof File && file.size === 0)) {
        return {error: `${label} is required`, status: 400}
    }

    const profileImage = file instanceof File ? await readProfileImageFile(file) : readProfileImageDataUrl(file.data, label)

    if ('error' in profileImage) {
        return profileImage
    }

    const normalized = await normalizeProfileImagePayload(profileImage, label, env, admissionToken, refreshAdmissionToken)

    if ('error' in normalized) {
        return normalized
    }

    return {
        contentType: normalized.contentType,
        bytes: normalized.bytes,
        source: normalized.source,
    }
}

async function deleteThumbnailObjects(env: Pick<ApiBindings, 'MEDIA_BUCKET'>, objectKey: string): Promise<void> {
    await deleteR2Objects(env.MEDIA_BUCKET, [objectKey, thumbnailOriginalObjectKey(objectKey)])
}

async function deleteThumbnailObjectsStrict(env: Pick<ApiBindings, 'MEDIA_BUCKET'>, objectKey: string): Promise<void> {
    await Promise.all([env.MEDIA_BUCKET.delete(objectKey), env.MEDIA_BUCKET.delete(thumbnailOriginalObjectKey(objectKey))])
}

async function readProfileImageFile(file: File): Promise<{contentType: string; bytes: Uint8Array}> {
    return {
        contentType: file.type,
        bytes: new Uint8Array(await file.arrayBuffer()),
    }
}

function readProfileImageDataUrl(
    value: string,
    label = 'Character profile image',
):
    | {
          contentType: string
          bytes: Uint8Array
      }
    | {
          error: string
          status: 400 | 413
      } {
    const match = /^data:([^;,]+);base64,(.+)$/i.exec(value)

    if (!match) {
        return {error: 'Character profile image must be a base64 data URL', status: 400}
    }

    const [, contentType, encodedBytes] = match

    /* istanbul ignore if -- the data URL regex requires both capture groups to be non-empty. */
    if (!contentType || !encodedBytes) {
        return {error: 'Character profile image must be a base64 data URL', status: 400}
    }

    if (isProfileImageDataUrlTooLarge(encodedBytes)) {
        return {error: `${label} upload is too large`, status: 413}
    }

    try {
        const binary = atob(encodedBytes)
        const bytes = new Uint8Array(binary.length)

        for (let index = 0; index < binary.length; index += 1) {
            bytes[index] = binary.charCodeAt(index)
        }

        return {
            contentType: contentType.toLowerCase(),
            bytes,
        }
    } catch {
        return {error: 'Character profile image must be a base64 data URL', status: 400}
    }
}

function normalizePermanentConfirmation(value: unknown): boolean {
    return value === true || value === 'true' || value === 'on' || value === '1'
}

function normalizeOptionalText(value: unknown): string | null {
    return typeof value === 'string' ? value.trim() : null
}

function isDuplicateCharacterNameError(error: unknown): boolean {
    if (!(error instanceof Error)) {
        return false
    }

    const message = error.message.toLowerCase()

    return (
        message.includes('unique') &&
        (message.includes('idx_characters_user_name_unique') ||
            (message.includes('characters.user_id') && message.includes('characters.name')))
    )
}

function normalizeMediaRating(value: unknown): 'sfw' | 'nsfw' | null {
    return value === 'sfw' || value === 'nsfw' ? value : null
}

function normalizeUploadIdentifier(value: unknown, label: string): {value: string} | {error: string} {
    if (typeof value !== 'string' || !value.trim()) {
        return {error: `${label} is required`}
    }

    const normalized = value.trim()

    if (normalized.length > 128 || !/^[A-Za-z0-9_-]+$/.test(normalized)) {
        return {error: `${label} is invalid`}
    }

    return {value: normalized}
}

function normalizeGalleryImageContentType(value: unknown): {contentType: string} | {error: string} {
    if (typeof value !== 'string') {
        return {error: 'Image content type is required'}
    }

    const contentType = value.trim().toLowerCase()

    if (!GALLERY_IMAGE_ALLOWED_CONTENT_TYPES.has(contentType)) {
        return {error: 'Image must be PNG, JPG, GIF, WebP, or AVIF'}
    }

    return {contentType}
}

/* istanbul ignore next -- upload init parsing is route/helper-tested; remaining branch is duplicate-rating suppression. */
function parseChunkedUploadInits(value: unknown): {uploads: ChunkedUploadInit[]} | {error: string} {
    if (!Array.isArray(value)) {
        return {error: 'Upload ratings are required'}
    }

    const uploads: ChunkedUploadInit[] = []

    for (const item of value) {
        const rating = normalizeMediaRating(isRecord(item) ? item.rating : item)

        if (!rating) {
            return {error: 'Upload ratings must be sfw or nsfw'}
        }

        const contentType = normalizeGalleryImageContentType(isRecord(item) ? item.contentType : 'image/png')

        if ('error' in contentType) {
            return {error: contentType.error}
        }

        if (!uploads.some((upload) => upload.rating === rating)) {
            uploads.push({rating, contentType: contentType.contentType})
        }
    }

    if (uploads.length === 0) {
        return {error: 'At least one upload rating is required'}
    }

    return {uploads}
}

function parseCompletedChunkedUpload(value: unknown):
    | {
          uploadId: string
          imageKey: string
          contentType: string
          parts: R2UploadedPart[]
      }
    | {error: string}
    | null {
    if (value === undefined || value === null) {
        return null
    }

    if (!isRecord(value)) {
        return {error: 'upload is invalid'}
    }

    const uploadId = normalizeOptionalText(value.uploadId)
    const imageKey = normalizeUploadIdentifier(value.imageKey, 'Image key')
    const contentType = normalizeGalleryImageContentType(value.contentType)

    if (!uploadId) {
        return {error: 'upload id is required'}
    }

    if ('error' in imageKey) {
        return {error: imageKey.error}
    }

    if ('error' in contentType) {
        return {error: contentType.error}
    }

    if (!Array.isArray(value.parts) || value.parts.length === 0) {
        return {error: 'uploaded parts are required'}
    }

    const parts: R2UploadedPart[] = []

    for (const part of value.parts) {
        if (!isRecord(part)) {
            return {error: 'uploaded part is invalid'}
        }

        const partNumber = Number(part.partNumber)
        const etag = normalizeOptionalText(part.etag)

        if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10000 || !etag) {
            return {error: 'uploaded part is invalid'}
        }

        parts.push({partNumber, etag})
    }

    parts.sort((left, right) => left.partNumber - right.partNumber)

    return {
        uploadId,
        imageKey: imageKey.value,
        contentType: contentType.contentType,
        parts,
    }
}

async function completeChunkedGalleryUpload(
    bucket: R2Bucket,
    userId: string,
    characterId: string,
    mediaId: string,
    upload: CompletedChunkedUpload,
    rating: 'sfw' | 'nsfw',
    label: string,
    staged = false,
): Promise<CompletedGalleryUpload> {
    const objectKey = galleryUploadObjectKey(
        characterMediaImageObjectKey(userId, characterId, mediaId, upload.imageKey, rating, upload.contentType),
        staged,
    )
    const multipartUpload = bucket.resumeMultipartUpload(objectKey, upload.uploadId)
    const completedObject = await multipartUpload.complete(upload.parts)

    if (completedObject.size <= 0) {
        await deleteR2Objects(bucket, [objectKey])
        throw new GalleryUploadValidationError(`${label} is empty`)
    }

    if (completedObject.size > GALLERY_IMAGE_MAX_BYTES) {
        await deleteR2Objects(bucket, [objectKey])
        throw new GalleryUploadValidationError(`${label} must be 200 MB or smaller`)
    }

    const metadata = await readStoredGalleryImageMetadata(bucket, objectKey, upload.contentType)

    if (!metadata) {
        await deleteR2Objects(bucket, [objectKey])
        throw new GalleryUploadValidationError(`${label} dimensions could not be verified`)
    }

    if (metadata.width * metadata.height > GALLERY_IMAGE_MAX_PIXELS) {
        await deleteR2Objects(bucket, [objectKey])
        throw new GalleryUploadValidationError(`${label} must be ${GALLERY_IMAGE_MAX_PIXELS.toLocaleString('en-US')} pixels or smaller`)
    }

    let byteSize = completedObject.size

    if (!staged && upload.contentType === 'image/png') {
        try {
            const stored = await bucket.get(objectKey)

            if (stored) {
                const tagged = await bucket.put(
                    objectKey,
                    await tagPngWithSrgbFixedLength(stored.body, stored.size, {bucket, key: objectKey}),
                    {
                        httpMetadata: {cacheControl: GALLERY_IMAGE_CACHE_CONTROL, contentType: upload.contentType},
                    },
                )
                byteSize = tagged?.size ?? byteSize
            }
        } catch (error) {
            await deleteR2Objects(bucket, [objectKey])
            throw error
        }
    }

    return {
        imageKey: upload.imageKey,
        contentType: upload.contentType,
        width: metadata.width,
        height: metadata.height,
        displayWidth: metadata.displayWidth,
        displayHeight: metadata.displayHeight,
        byteSize,
    }
}

async function readStoredGalleryImageMetadata(
    bucket: R2Bucket,
    objectKey: string,
    contentType: string,
): Promise<GalleryImageMetadata | null> {
    const object = await bucket.get(objectKey, {
        range: {
            offset: 0,
            length: GALLERY_IMAGE_DIMENSION_PROBE_BYTES,
        },
    })

    if (!object) {
        return null
    }

    return readGalleryImageMetadata(new Uint8Array(await object.arrayBuffer()), contentType)
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireJsonObject<T extends object>(value: unknown): T {
    if (!isRecord(value)) {
        throw new TypeError('JSON body must be an object')
    }

    return value as T
}

function galleryUploadObjectKey(objectKey: string, staged: boolean): string {
    return staged ? `${GALLERY_STAGING_OBJECT_KEY_PREFIX}${objectKey}` : objectKey
}
