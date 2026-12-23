import {
    createProfileCropCanvas,
    createProfileCropper,
    initializeProfileCropper,
    isProfileCropperAvailable,
} from '../studio/profileCropper.mjs'

/** @typedef {import('../studio/profileCropper.mjs').CropperInstance} CropperInstance */

/**
 * @typedef {{id: string, userId: string, name: string, profileImageKey: string, description: string}} SettingsCharacter
 */
/**
 * @typedef {{
 *     id: string,
 *     nsfwArtist: string,
 *     nsfwBlurContentType: string,
 *     nsfwBlurImageKey: string | null,
 *     nsfwContentType: string | null,
 *     nsfwHeight: number | null,
 *     nsfwImageKey: string | null,
 *     nsfwImageUrl: string | null,
 *     nsfwPreviewAnimated: boolean,
 *     nsfwPreviewContentType: string,
 *     nsfwPreviewHeight: number | null,
 *     nsfwPreviewImageKey: string | null,
 *     nsfwPreviewImageUrl: string | null,
 *     nsfwPreviewWidth: number | null,
 *     nsfwWidth: number | null,
 *     sfwArtist: string,
 *     sfwContentType: string | null,
 *     sfwHeight: number | null,
 *     sfwImageKey: string | null,
 *     sfwImageUrl: string | null,
 *     sfwPreviewAnimated: boolean,
 *     sfwPreviewContentType: string,
 *     sfwPreviewHeight: number | null,
 *     sfwPreviewImageKey: string | null,
 *     sfwPreviewImageUrl: string | null,
 *     sfwPreviewWidth: number | null,
 *     sfwWidth: number | null,
 * }} SettingsMedia
 */
/**
 * @typedef {{id: string, mediaIds: Array<string>, forceFullWidth: boolean}} GalleryRow
 */
/**
 * @typedef {{id: string, name: string, rows: Array<GalleryRow>}} GalleryLayout
 */
/**
 * @typedef {{id: string, name: string, rows: Array<{forceFullWidth: boolean, id: string, mediaIds: Array<string>}>}} GalleryTabInput
 */
/**
 * @typedef {{file: File, contentType: string}} PreflightedImage
 */
/**
 * @typedef {{chunkSize?: number, imageKey: string, uploadId: string}} ChunkedUploadSession
 */
/**
 * @typedef {(state: {detail?: string, percent: number, status: string}) => void} UploadProgress
 */
/**
 * @typedef {Error & {retryable?: boolean, status?: number, uploadDiagnostics?: Record<string, unknown>}} RetryableError
 */
/**
 * @typedef {{connection?: NetworkInformationLike, mozConnection?: NetworkInformationLike, webkitConnection?: NetworkInformationLike}} NavigatorLike
 */
/**
 * @typedef {{downlink?: number, effectiveType?: string, rtt?: number, saveData?: boolean, type?: string}} NetworkInformationLike
 */
/**
 * @typedef {{track: (result: any, options: {csrfToken: string, label: string, onFailed: (error: Error) => void, onReady: (result: any) => void}) => void}} UploadCenterApi
 */
/**
 * @typedef {{pointerId: number, startX: number, startY: number, source: HTMLElement, type: string, mediaId: string, rowIndex: number | null} | null} DragCandidate
 */
/**
 * @typedef {{type: string, mediaId: string, rowIndex: number | null, ghost: HTMLElement, marker: HTMLElement, drop: {rowIndex: number, insertIndex: number} | null} | null} DragState
 */

/**
 * @param {EventTarget | null} target
 * @param {string} selector
 * @returns {HTMLElement | null}
 */
function closestElement(target, selector) {
    return target instanceof Element ? /** @type {HTMLElement | null} */ (target.closest(selector)) : null
}

/**
 * @param {EventTarget | null} target
 * @param {string} selector
 */
function matchesSelector(target, selector) {
    return target instanceof Element && target.matches(selector)
}

/**
 * The media version tuple the server's expectedMediaRevision compares against.
 * @param {SettingsMedia} media
 */
function mediaRevisionJson(media) {
    return JSON.stringify([media.sfwImageKey, media.nsfwImageKey, media.sfwArtist, media.nsfwArtist])
}

/**
 * @typedef {{characterId: string, media: SettingsMedia, basedOn: string | null}} LateGalleryMediaEntry
 */

/**
 * @typedef {{characterId: string,
    key: string,
    url: string,
    basedOn: string | null,
    retry?: boolean,
    attempts?: number,
    announce?: boolean}} LateProfileImageEntry
 */

/**
 * @typedef {{queue: Array<LateGalleryMediaEntry>, superseded: Array<{mediaId: string, revision: string}>, profiles: Array<LateProfileImageEntry>, flush: (() => void) | null, onDeleted: ((mediaId: string) => void) | null, deleted: Set<string>}} LateGalleryMediaBridge
 */

/**
 * Window-level bridge that hands gallery media whose upload finished after its
 * controller was disposed to the controller that owns the page next. The
 * server requires every media item in a saved gallery layout, so a replacement
 * controller must learn about media its own snapshot missed.
 *
 * It also remembers media ids whose deletion any controller confirmed, so a
 * late result for removed media stays rejected across controller handoffs:
 * the late result can outlive the controller that made the deletion. A
 * confirmed deletion additionally notifies the controller that owns the page,
 * which may hold the deleted media in a draft built from an older server pass.
 *
 * It also keeps the revisions that committed saves on this page replaced
 * (a media version tuple can recur when credits return to a previous value,
 * so the tuple alone cannot order a late response against a local save), and
 * portraits whose processing finished after their controller was disposed.
 *
 * @returns {LateGalleryMediaBridge}
 */
function lateMediaBridge() {
    const w = /** @type {Window & {myocLateGalleryMedia?: LateGalleryMediaBridge}} */ (window)
    if (!w.myocLateGalleryMedia) {
        w.myocLateGalleryMedia = {queue: [], superseded: [], profiles: [], flush: null, onDeleted: null, deleted: new Set()}
    }
    return w.myocLateGalleryMedia
}

/**
 * Mounts the character settings island over the server-rendered markup.
 * Returns a dispose function that removes every listener this module added.
 *
 * @param {{
 *     character: SettingsCharacter,
 *     characterProfileBaseUrl: string,
 *     csrfToken: string,
 *     galleryChunkSize: number,
 *     galleryTabs: Array<GalleryTabInput>,
 *     maxGalleryImagesPerRow: number,
 *     media: Array<SettingsMedia>,
 * }} initialData
 * @returns {() => void}
 */
export function initCharacterSettings(initialData) {
    const character = initialData.character
    const characterProfileBaseUrl = initialData.characterProfileBaseUrl
    const csrfToken = initialData.csrfToken
    const maxGalleryImagesPerRow = initialData.maxGalleryImagesPerRow
    const galleryChunkSize = initialData.galleryChunkSize
    /** @type {Map<string, SettingsMedia>} */
    const mediaLibrary = new Map(initialData.media.map((item) => [item.id, item]))
    /** @type {Map<string, GalleryLayout>} */
    const tagLayouts = new Map(
        initialData.galleryTabs.map(
            (tab) => /** @type {[string, GalleryLayout]} */ ([/** @type {string} */ (tab.id), normalizeInitialGalleryLayout(tab)]),
        ),
    )
    let activeTagId = initialData.galleryTabs[0]?.id ?? 'default'
    /** @type {string | null} */
    let pendingDeleteMediaId = null
    /** @type {DragCandidate} */
    let dragCandidate = null
    /** @type {DragState} */
    let dragState = null

    /**
     * The UploadCenter island registers this global while it is mounted.
     *
     * @returns {UploadCenterApi | undefined}
     */
    function uploadCenter() {
        return /** @type {Window & {myocUploadCenter?: UploadCenterApi}} */ (window).myocUploadCenter
    }

    const mediaPool = /** @type {HTMLDivElement} */ (document.getElementById('all-media-pool'))
    const mediaCount = /** @type {HTMLElement} */ (document.getElementById('all-media-count'))
    const galleryTagTabs = /** @type {HTMLDivElement} */ (document.getElementById('gallery-tag-tabs'))
    const galleryRows = /** @type {HTMLDivElement} */ (document.getElementById('gallery-rows'))
    const activeGalleryTagTitle = /** @type {HTMLElement} */ (document.getElementById('active-gallery-tag-title'))
    const activeGalleryTagMeta = /** @type {HTMLElement} */ (document.getElementById('active-gallery-tag-meta'))
    const moveActiveTabLeftButton = /** @type {HTMLButtonElement} */ (document.getElementById('move-active-gallery-tab-left'))
    const moveActiveTabRightButton = /** @type {HTMLButtonElement} */ (document.getElementById('move-active-gallery-tab-right'))
    const renameActiveGalleryTabButton = /** @type {HTMLButtonElement} */ (document.getElementById('rename-active-gallery-tab'))
    const deleteActiveGalleryTabButton = /** @type {HTMLButtonElement} */ (document.getElementById('delete-active-gallery-tab'))
    const saveCharacterSettingsButton = /** @type {HTMLButtonElement} */ (document.getElementById('save-character-settings'))
    const saveCharacterSettingsWarning = /** @type {HTMLElement} */ (document.getElementById('save-character-settings-warning'))
    const settingsToastRegion = /** @type {HTMLElement} */ (document.querySelector('[data-character-settings-toast-region]'))
    const characterSettingsForm = /** @type {HTMLFormElement} */ (document.getElementById('character-settings-form'))
    const characterTitle = /** @type {HTMLElement} */ (document.querySelector('[data-character-title]'))
    const characterViewLink = /** @type {HTMLAnchorElement} */ (document.querySelector('[data-character-view-link]'))
    const characterProfileImageInput = /** @type {HTMLInputElement} */ (document.getElementById('character-profile-photo'))
    const characterProfileImagePreview = /** @type {HTMLImageElement} */ (document.querySelector('[data-character-profile-image-preview]'))
    const characterProfileCropper = /** @type {HTMLElement} */ (document.querySelector('[data-character-profile-cropper]'))
    const characterProfileCropImage = /** @type {HTMLImageElement} */ (document.querySelector('[data-character-profile-crop-image]'))
    const uploadMediaButton = /** @type {HTMLButtonElement} */ (document.getElementById('upload-media-button'))
    const bulkUploadButton = /** @type {HTMLButtonElement} */ (document.getElementById('bulk-upload-images'))
    const uploadImageModal = /** @type {HTMLDialogElement} */ (document.getElementById('upload-image-modal'))
    const uploadImageForm = /** @type {HTMLFormElement} */ (document.getElementById('upload-image-form'))
    const uploadImageSfwFileInput = /** @type {HTMLInputElement} */ (document.getElementById('gallery-image-sfw-file'))
    const uploadImageNsfwFileInput = /** @type {HTMLInputElement} */ (document.getElementById('gallery-image-nsfw-file'))
    const uploadImageSfwArtistInput = /** @type {HTMLInputElement} */ (document.getElementById('gallery-image-sfw-artist'))
    const uploadImageNsfwArtistInput = /** @type {HTMLInputElement} */ (document.getElementById('gallery-image-nsfw-artist'))
    const uploadSfwPreview = /** @type {HTMLElement} */ (document.querySelector('[data-upload-sfw-preview]'))
    const uploadNsfwPreview = /** @type {HTMLElement} */ (document.querySelector('[data-upload-nsfw-preview]'))
    const bulkUploadModal = /** @type {HTMLDialogElement} */ (document.getElementById('bulk-upload-modal'))
    const bulkUploadForm = /** @type {HTMLFormElement} */ (document.getElementById('bulk-upload-form'))
    const bulkUploadFileInput = /** @type {HTMLInputElement} */ (document.getElementById('bulk-gallery-image-files'))
    const bulkUploadList = /** @type {HTMLDivElement} */ (document.getElementById('bulk-upload-list'))
    const bulkUploadProgressModal = /** @type {HTMLDialogElement} */ (document.getElementById('bulk-upload-progress-modal'))
    const bulkUploadProgressSummary = /** @type {HTMLElement} */ (document.getElementById('bulk-upload-progress-summary'))
    const bulkUploadProgressBar = /** @type {HTMLProgressElement} */ (document.getElementById('bulk-upload-progress-bar'))
    const bulkUploadProgressDetail = /** @type {HTMLElement} */ (document.getElementById('bulk-upload-progress-detail'))
    const bulkUploadProgressCloseButton = /** @type {HTMLButtonElement} */ (document.getElementById('bulk-upload-progress-close'))
    const galleryTagModal = /** @type {HTMLDialogElement} */ (document.getElementById('gallery-tag-modal'))
    const galleryTagForm = /** @type {HTMLFormElement} */ (document.getElementById('gallery-tag-form'))
    const galleryTagNameInput = /** @type {HTMLInputElement} */ (document.getElementById('gallery-tag-name'))
    const renameGalleryTagModal = /** @type {HTMLDialogElement} */ (document.getElementById('rename-gallery-tag-modal'))
    const renameGalleryTagForm = /** @type {HTMLFormElement} */ (document.getElementById('rename-gallery-tag-form'))
    const renameGalleryTagNameInput = /** @type {HTMLInputElement} */ (document.getElementById('rename-gallery-tag-name'))
    const deleteMediaModal = /** @type {HTMLDialogElement} */ (document.getElementById('delete-media-modal'))
    const deleteGalleryTagModal = /** @type {HTMLDialogElement} */ (document.getElementById('delete-gallery-tag-modal'))
    const editImageArtistModal = /** @type {HTMLDialogElement} */ (document.getElementById('edit-image-artist-modal'))
    const editImageArtistForm = /** @type {HTMLFormElement} */ (document.getElementById('edit-image-artist-form'))
    const editImageSfwFileInput = /** @type {HTMLInputElement} */ (document.getElementById('edit-gallery-image-sfw-file'))
    const editImageNsfwFileInput = /** @type {HTMLInputElement} */ (document.getElementById('edit-gallery-image-nsfw-file'))
    const editImageSfwArtistInput = /** @type {HTMLInputElement} */ (document.getElementById('edit-gallery-image-sfw-artist'))
    const editImageNsfwArtistInput = /** @type {HTMLInputElement} */ (document.getElementById('edit-gallery-image-nsfw-artist'))
    const editSfwPreview = /** @type {HTMLElement} */ (document.querySelector('[data-edit-sfw-preview]'))
    const editNsfwPreview = /** @type {HTMLElement} */ (document.querySelector('[data-edit-nsfw-preview]'))
    const deleteCharacterButton = /** @type {HTMLButtonElement} */ (document.getElementById('delete-character-button'))
    const deleteCharacterModal = /** @type {HTMLDialogElement} */ (document.getElementById('delete-character-modal'))
    const deleteCharacterForm = /** @type {HTMLFormElement} */ (document.getElementById('delete-character-form'))
    const deleteCharacterConfirmNameInput = /** @type {HTMLInputElement} */ (document.getElementById('delete-character-confirm-name'))
    const deleteConfirmPermanentInput = /** @type {HTMLInputElement} */ (document.getElementById('delete-confirm-permanent'))
    const deleteConfirmFinalInput = /** @type {HTMLInputElement} */ (document.getElementById('delete-confirm-final'))
    const confirmDeleteCharacterButton = /** @type {HTMLButtonElement} */ (document.getElementById('confirm-delete-character'))

    /** @type {string | null} */
    let pendingDeleteTagId = null
    /** @type {string} */
    let pendingRenameTagId = ''
    /** @type {Array<File>} */
    let bulkUploadFiles = []
    /** @type {string} */
    let editTargetMediaId = ''
    /** @type {string | null} */
    let editDialogRevision = null
    let editRemoveSfw = false
    let editRemoveNsfw = false
    /** @type {CropperInstance | null} */
    let characterProfileCropperInstance = null
    /** @type {string | null} */
    let characterProfileObjectUrl = null

    /**
     * @param {string} name
     */
    function displayGalleryTabName(name) {
        return name === 'default' ? 'Default' : name
    }

    function createId() {
        return crypto.randomUUID()
    }

    /**
     * @returns {GalleryRow}
     */
    function createEmptyGalleryRow() {
        return {id: createId(), mediaIds: [], forceFullWidth: false}
    }

    /**
     * @param {GalleryRow} row
     * @param {number} rowIndex
     * @param {number} rowCount
     */
    function shouldForceRowFullWidth(row, rowIndex, rowCount) {
        return row.mediaIds.length === 1 && (rowIndex < rowCount - 1 || row.forceFullWidth === true)
    }

    /**
     * @param {GalleryRow} row
     * @param {number} rowIndex
     * @param {number} rowCount
     * @returns {GalleryRow}
     */
    function normalizeRowForceFullWidth(row, rowIndex, rowCount) {
        row.forceFullWidth = shouldForceRowFullWidth(row, rowIndex, rowCount)
        return row
    }

    /**
     * @param {GalleryLayout} layout
     */
    function normalizeLayoutForceFullWidth(layout) {
        layout.rows.forEach((row, rowIndex) => normalizeRowForceFullWidth(row, rowIndex, layout.rows.length))
    }

    /**
     * @param {GalleryTabInput} tab
     * @returns {GalleryLayout}
     */
    function normalizeInitialGalleryLayout(tab) {
        const rows = tab.rows.map((row) => ({
            id: row.id,
            mediaIds: row.mediaIds.slice(),
            forceFullWidth: row.forceFullWidth === true,
        }))

        const layout = {
            id: tab.id,
            name: tab.name || 'default',
            rows: rows.length > 0 ? rows : [createEmptyGalleryRow()],
        }
        normalizeLayoutForceFullWidth(layout)
        return layout
    }

    let disposed = false

    /** @type {Array<[EventTarget, string, EventListener, AddEventListenerOptions | undefined]>} */
    const ownedListeners = []

    /**
     * @param {EventTarget} target
     * @param {string} type
     * @param {EventListener} handler
     * @param {AddEventListenerOptions} [options]
     */
    function bind(target, type, handler, options) {
        target.addEventListener(type, handler, options)
        ownedListeners.push([target, type, handler, options])
    }

    /**
     * @param {string} message
     * @param {boolean} isSuccess
     */
    function showAlert(message, isSuccess) {
        const toast = document.createElement('div')
        toast.className = 'character-settings-toast-message alert shadow-lg ' + (isSuccess ? 'alert-success' : 'alert-error')
        toast.setAttribute('role', 'status')
        toast.textContent = message
        settingsToastRegion.appendChild(toast)
        window.setTimeout(() => toast.remove(), 3600)
    }

    function clearAlert() {
        settingsToastRegion.querySelectorAll('.character-settings-toast-message').forEach((toast) => toast.remove())
    }

    /**
     * @param {string} url
     * @param {RequestInit & {requestLabel?: string, timeoutMs?: number}} options
     * @returns {Promise<any>}
     */
    async function apiFetch(url, options) {
        const requestLabel = options.requestLabel ? options.requestLabel : ''
        const timeoutMs = typeof options.timeoutMs === 'number' ? options.timeoutMs : 0
        const fetchOptions = {...options}
        delete fetchOptions.requestLabel
        delete fetchOptions.timeoutMs
        // The deadline covers the whole request, response body included: a
        // connection that stalls after the headers arrived must not hang a
        // caller that later checks are serialized behind.
        const controller = new AbortController()
        /** @type {() => void} */
        let clearDeadline = () => {}
        if (timeoutMs > 0) {
            const timer = window.setTimeout(() => controller.abort(), timeoutMs)
            clearDeadline = () => window.clearTimeout(timer)
        }
        try {
            let response
            try {
                response = await fetch(url, {
                    ...fetchOptions,
                    signal: controller.signal,
                    headers: {
                        ...(fetchOptions.headers ? fetchOptions.headers : {}),
                        'x-csrf-token': csrfToken,
                    },
                })
            } catch (error) {
                const message = /** @type {Error} */ (error).message || 'Network request failed'
                const wrappedError = /** @type {RetryableError} */ (
                    new Error(requestLabel ? requestLabel + ' failed: ' + message : message)
                )
                wrappedError.retryable = true
                throw wrappedError
            }
            if (!response.ok) {
                let message = 'Request failed'
                try {
                    const body = await response.json()
                    message = body.error || message
                } catch {}
                const error = /** @type {RetryableError} */ (new Error(requestLabel ? requestLabel + ' failed: ' + message : message))
                error.retryable = response.status === 429 || response.status >= 500
                error.status = response.status
                throw error
            }
            if (response.status === 204) {
                return null
            }
            return await response.json()
        } finally {
            clearDeadline()
        }
    }

    /**
     * @param {number} ms
     */
    function sleep(ms) {
        return new Promise((resolve) => window.setTimeout(resolve, ms))
    }

    /**
     * @param {(attempt: number) => Promise<unknown>} task
     * @param {(error: unknown, attempt: number) => void} onRetry
     */
    async function withRetry(task, onRetry) {
        let lastError = null
        for (let attempt = 1; attempt <= chunkUploadMaxAttempts; attempt += 1) {
            try {
                return await task(attempt)
            } catch (error) {
                lastError = error
                if (/** @type {RetryableError} */ (error).retryable === false) break
                if (attempt >= chunkUploadMaxAttempts) break
                onRetry(error, attempt)
                await sleep(/** @type {number} */ ([1500, 5000, 10000][attempt - 1]))
            }
        }
        throw /** @type {unknown} */ (lastError)
    }

    /**
     * @returns {Record<string, unknown>}
     */
    function getUploadNetworkDiagnostics() {
        const nav =
            /** @type {{connection?: NetworkInformationLike, mozConnection?: NetworkInformationLike, webkitConnection?: NetworkInformationLike}} */ (
                navigator
            )
        const connection = nav.connection || nav.mozConnection || nav.webkitConnection || null
        return {
            online: navigator.onLine,
            connectionType: connection && connection.type ? connection.type : null,
            effectiveType: connection && connection.effectiveType ? connection.effectiveType : null,
            downlinkMbps: connection && typeof connection.downlink === 'number' ? connection.downlink : null,
            rttMs: connection && typeof connection.rtt === 'number' ? connection.rtt : null,
            saveData: connection && typeof connection.saveData === 'boolean' ? connection.saveData : null,
            userAgent: navigator.userAgent,
        }
    }

    /**
     * @param {string} label
     * @param {unknown} reason
     * @param {string} eventType
     * @param {Record<string, unknown>} [details]
     */
    function createUploadNetworkError(label, reason, eventType, details) {
        const diagnostics = getUploadNetworkDiagnostics()
        const reasonMessage = /** @type {Error} */ (reason).message
        const error = /** @type {RetryableError} */ (new Error(label + ' failed: ' + reasonMessage))
        error.retryable = true
        error.uploadDiagnostics = {
            ...diagnostics,
            eventType,
            errorName: /** @type {Error} */ (reason).name,
            errorMessage: reasonMessage,
            ...details,
        }
        console.warn('Chunk upload network failure', error.uploadDiagnostics)
        return error
    }

    /**
     * @param {string} url
     * @param {Blob} chunk
     * @param {string} label
     * @param {(loaded: number, total: number) => void} [onProgress]
     * @returns {Promise<any>}
     */
    function uploadChunkWithXhr(url, chunk, label, onProgress) {
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest()
            xhr.open('PUT', url, true)
            xhr.withCredentials = true
            xhr.timeout = 120000
            xhr.setRequestHeader('x-csrf-token', csrfToken)
            xhr.setRequestHeader('content-type', chunk.type)
            xhr.upload.onprogress = (event) => {
                if (event.lengthComputable && onProgress) onProgress(event.loaded, event.total)
            }
            xhr.onload = () => {
                let body = null
                try {
                    body = xhr.responseText ? JSON.parse(xhr.responseText) : null
                } catch {}
                if (xhr.status >= 200 && xhr.status < 300) {
                    resolve(body)
                    return
                }
                const error = /** @type {RetryableError} */ (
                    new Error(body && body.error ? body.error : 'Request failed with status ' + xhr.status)
                )
                error.retryable = xhr.status === 429 || xhr.status >= 500
                reject(error)
            }
            xhr.onerror = (event) =>
                reject(createUploadNetworkError(label, new Error('Network request failed'), event.type, {size: chunk.size}))
            xhr.onabort = (event) =>
                reject(createUploadNetworkError(label, new Error('Upload request was aborted'), event.type, {size: chunk.size}))
            xhr.ontimeout = (event) =>
                reject(createUploadNetworkError(label, new Error('Upload request timed out'), event.type, {size: chunk.size}))
            xhr.send(chunk)
        })
    }

    /**
     * @param {HTMLButtonElement} button
     * @param {boolean} isLoading
     * @param {string} text
     */
    function setLoading(button, isLoading, text) {
        button.disabled = isLoading
        button.classList.toggle('loading', isLoading)
        if (!button.dataset.idleText) button.dataset.idleText = button.textContent
        button.textContent = isLoading ? text : button.dataset.idleText
    }

    /**
     * @param {number} bytes
     */
    function formatFileSize(bytes) {
        const units = ['B', 'KB', 'MB']
        let value = bytes
        let unitIndex = 0
        while (value >= 1024 && unitIndex < units.length - 1) {
            value /= 1024
            unitIndex += 1
        }
        return (unitIndex === 0 ? value : value.toFixed(1)) + ' ' + units[unitIndex]
    }

    /**
     * @param {string} summary
     * @param {number} percent
     * @param {string} detail
     * @param {boolean} isError
     * @param {boolean} canClose
     */
    function setBulkUploadProgress(summary, percent, detail, isError, canClose) {
        const safePercent = Math.max(0, Math.min(100, Math.round(percent || 0)))
        bulkUploadProgressSummary.textContent = summary
        bulkUploadProgressBar.value = safePercent
        bulkUploadProgressBar.className =
            'progress w-full ' + (isError ? 'progress-error' : safePercent >= 100 ? 'progress-success' : 'progress-primary')
        bulkUploadProgressDetail.textContent = detail
        bulkUploadProgressCloseButton.hidden = !canClose
    }

    /**
     * @param {Array<File>} files
     */
    function openBulkUploadProgress(files) {
        setBulkUploadProgress('Uploading 0 of ' + files.length + ' images', 0, 'Preparing bulk upload', false, false)
        if (!bulkUploadProgressModal.open) bulkUploadProgressModal.showModal()
    }

    /**
     * @param {File} file
     * @param {unknown} error
     */
    function formatBulkUploadErrorDetail(file, error) {
        return file.name ? file.name + ' — ' + /** @type {Error} */ (error).message : /** @type {Error} */ (error).message
    }

    /**
     * @param {File | null | undefined} file
     */
    async function loadCharacterProfileForCropping(file) {
        if (!file || !file.type.startsWith('image/')) throw new Error('Choose an image file.')
        if (!isProfileCropperAvailable()) throw new Error('Profile image editor could not load. Refresh and try again.')
        characterProfileObjectUrl = URL.createObjectURL(file)
        characterProfileCropImage.src = characterProfileObjectUrl
        characterProfileCropper.classList.remove('hidden')
        characterProfileCropperInstance = createProfileCropper(characterProfileCropImage)
        await initializeProfileCropper(characterProfileCropperInstance)
    }

    /**
     * @returns {Promise<File>}
     */
    async function createCroppedCharacterProfileFile() {
        if (!characterProfileCropperInstance) throw new Error('Choose a profile image first.')
        const canvas = await createProfileCropCanvas(characterProfileCropperInstance)
        return new Promise((resolve, reject) => {
            canvas.toBlob((blob) => {
                if (!blob) {
                    reject(new Error('Could not prepare profile image.'))
                    return
                }
                resolve(new File([blob], 'character-profile.png', {type: 'image/png'}))
            }, 'image/png')
        })
    }

    function resetCharacterProfileCropper() {
        if (characterProfileCropperInstance) {
            characterProfileCropperInstance.destroy()
            characterProfileCropperInstance = null
        }
        if (characterProfileObjectUrl) {
            URL.revokeObjectURL(characterProfileObjectUrl)
            characterProfileObjectUrl = null
        }
        characterProfileCropImage.removeAttribute('src')
        characterProfileCropper.classList.add('hidden')
    }

    /**
     * @param {string} name
     */
    function normalizeTagName(name) {
        return name.trim().replace(/\s+/g, ' ').slice(0, 32)
    }

    /**
     * @returns {GalleryLayout}
     */
    function getActiveLayout() {
        const layout = /** @type {GalleryLayout} */ (tagLayouts.get(activeTagId))
        ensureLayoutRows(layout)
        return layout
    }

    /**
     * @param {GalleryLayout} layout
     */
    function ensureLayoutRows(layout) {
        normalizeLayoutForceFullWidth(layout)
    }

    /**
     * @param {string} tagId
     */
    function getUsedMediaIds(tagId) {
        const layout = /** @type {GalleryLayout} */ (tagLayouts.get(tagId))
        return new Set(layout.rows.flatMap((row) => row.mediaIds))
    }

    function getActiveUsedMediaIds() {
        return getUsedMediaIds(activeTagId)
    }

    /**
     * @returns {Map<string, number>}
     */
    function getMediaUsageCounts() {
        const counts = new Map()
        mediaLibrary.forEach((_, mediaId) => counts.set(mediaId, 0))
        tagLayouts.forEach((layout) => {
            ensureLayoutRows(layout)
            const usedInTab = new Set(layout.rows.flatMap((row) => row.mediaIds))
            usedInTab.forEach((mediaId) => counts.set(mediaId, (counts.get(mediaId) || 0) + 1))
        })
        return counts
    }

    /**
     * @param {number} tabCount
     */
    function mediaUsageText(tabCount) {
        if (tabCount === 0) return 'not used'
        return 'Used on ' + tabCount + ' ' + (tabCount === 1 ? 'tab' : 'tabs')
    }

    /**
     * @returns {number}
     */
    function getOverflowRowCount() {
        let count = 0
        tagLayouts.forEach((layout) => {
            ensureLayoutRows(layout)
            layout.rows.forEach((row) => {
                if (row.mediaIds.length > maxGalleryImagesPerRow) count += 1
            })
        })
        return count
    }

    /**
     * @returns {Array<string>}
     */
    function getGalleryValidationErrors() {
        const errors = []
        const overflowRows = getOverflowRowCount()
        if (overflowRows > 0) {
            errors.push('Rows can contain at most ' + maxGalleryImagesPerRow + ' images.')
        }

        if (mediaLibrary.size === 0) {
            return errors
        }

        const usageCounts = getMediaUsageCounts()
        const unusedCount = Array.from(usageCounts.values()).filter((count) => count === 0).length
        if (unusedCount > 0) {
            errors.push('Place all media on at least one gallery tab before saving.')
        }

        let blankTabs = 0
        let emptyRows = 0
        tagLayouts.forEach((layout) => {
            ensureLayoutRows(layout)
            if (layout.rows.length === 0 || layout.rows.every((row) => row.mediaIds.length === 0)) {
                blankTabs += 1
            }
            emptyRows += layout.rows.filter((row) => row.mediaIds.length === 0).length
        })

        if (blankTabs > 0) {
            errors.push('Every tab needs at least one image before saving.')
        }

        if (emptyRows > 0) {
            errors.push('Remove empty rows before saving.')
        }

        return errors
    }

    /**
     * @param {SettingsMedia} media
     */
    function mediaDisplayUrl(media) {
        return media.nsfwPreviewImageUrl || media.nsfwImageUrl || media.sfwPreviewImageUrl || media.sfwImageUrl || ''
    }

    /**
     * @param {SettingsMedia} media
     */
    function mediaDisplayDimensions(media) {
        const candidates = [
            [media.nsfwPreviewImageUrl, media.nsfwPreviewWidth, media.nsfwPreviewHeight],
            [media.nsfwImageUrl, media.nsfwWidth, media.nsfwHeight],
            [media.sfwPreviewImageUrl, media.sfwPreviewWidth, media.sfwPreviewHeight],
            [media.sfwImageUrl, media.sfwWidth, media.sfwHeight],
        ]
        const match = candidates.find(([url, width, height]) => url && Number(width) > 0 && Number(height) > 0)
        // Falls back to 1x1 when no rating has stored dimensions.
        return {
            width: Number(match ? match[1] : 1),
            height: Number(match ? match[2] : 1),
        }
    }

    /**
     * @param {SettingsMedia} media
     */
    function mediaSfwDisplayUrl(media) {
        return media.sfwPreviewImageUrl || media.sfwImageUrl || ''
    }

    /**
     * @param {SettingsMedia} media
     */
    function mediaNsfwDisplayUrl(media) {
        return media.nsfwPreviewImageUrl || media.nsfwImageUrl || ''
    }

    /**
     * @param {SettingsMedia} media
     */
    function mediaAlt(media) {
        return media.nsfwArtist || media.sfwArtist || 'Character media'
    }

    /**
     * @param {SettingsMedia} media
     */
    function createImageRatingBadge(media) {
        const badge = document.createElement('span')
        badge.className = 'absolute bottom-1 left-1 rounded px-1.5 py-0.5 text-[0.65rem] font-bold leading-none shadow-md '
        if (media.nsfwImageUrl) {
            badge.className += media.sfwImageUrl ? 'bg-purple-600 text-white' : 'bg-error text-error-content'
            badge.textContent = media.sfwImageUrl ? '18+ with SFW' : '18+'
        } else {
            badge.className += 'bg-success text-success-content'
            badge.textContent = 'SFW'
        }
        return badge
    }

    /**
     * @param {SettingsMedia} media
     * @param {boolean} usedInActiveTab
     * @param {number} tabUsageCount
     */
    function createPoolMediaThumb(media, usedInActiveTab, tabUsageCount) {
        const item = document.createElement('div')
        item.className = 'media-pool-item group w-[calc((100%_-_1.5rem)/3)] sm:w-24'
        item.dataset.mediaId = media.id
        item.dataset.galleryDraggable = usedInActiveTab ? 'false' : 'true'
        item.dataset.gallerySource = 'pool'
        item.tabIndex = 0
        item.title = usedInActiveTab ? 'Already used in the active tab' : 'Drag into the active gallery tab'
        item.setAttribute('aria-disabled', usedInActiveTab ? 'true' : 'false')

        const thumb = document.createElement('div')
        thumb.className = 'relative aspect-square overflow-hidden rounded bg-base-300'

        const image = document.createElement('img')
        image.className = 'h-full w-full object-cover'
        image.alt = mediaAlt(media)
        image.dataset.mediaThumbImage = ''
        image.decoding = 'async'
        image.loading = 'lazy'
        image.src = mediaDisplayUrl(media)

        const editButton = document.createElement('button')
        editButton.ariaLabel = 'Edit image settings'
        editButton.className =
            'btn btn-neutral btn-sm btn-circle absolute left-1 top-1 z-10 min-h-8 h-8 w-8 opacity-95 sm:btn-xs sm:min-h-6 sm:h-6 sm:w-6'
        editButton.dataset.editImageArtist = ''
        editButton.type = 'button'
        editButton.innerHTML =
            '<svg aria-hidden="true" class="h-4 w-4 sm:h-3 sm:w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path d="M16.862 3.487a2.1 2.1 0 0 1 2.97 2.97L8.76 17.53 4.5 18.75l1.22-4.26L16.862 3.487z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"/></svg>'

        const removeButton = document.createElement('button')
        removeButton.ariaLabel = 'Delete media'
        removeButton.className =
            'btn btn-error btn-sm btn-circle absolute right-1 top-1 z-10 min-h-8 h-8 w-8 opacity-95 sm:btn-xs sm:min-h-6 sm:h-6 sm:w-6'
        removeButton.dataset.removeImage = ''
        removeButton.type = 'button'
        removeButton.textContent = 'x'

        thumb.appendChild(image)
        thumb.appendChild(editButton)
        thumb.appendChild(removeButton)
        thumb.appendChild(createImageRatingBadge(media))
        const usage = document.createElement('div')
        usage.className =
            'mt-1 rounded px-1.5 py-1 text-center text-[0.65rem] font-bold leading-tight ' +
            (tabUsageCount > 0 ? 'bg-success text-success-content' : 'bg-warning text-warning-content')
        usage.textContent = mediaUsageText(tabUsageCount)
        item.appendChild(thumb)
        item.appendChild(usage)
        return item
    }

    /**
     * @param {SettingsMedia} media
     * @param {number} rowIndex
     */
    function createRowMediaThumb(media, rowIndex) {
        const item = document.createElement('div')
        const dimensions = mediaDisplayDimensions(media)
        item.className = 'gallery-row-media group'
        item.dataset.mediaId = media.id
        item.dataset.galleryDraggable = 'true'
        item.dataset.gallerySource = 'row'
        item.dataset.rowIndex = String(rowIndex)
        item.style.setProperty('--media-width', String(dimensions.width))
        item.style.setProperty('--media-height', String(dimensions.height))
        item.style.setProperty('--media-aspect', String(dimensions.width / dimensions.height))
        item.tabIndex = 0
        item.title = 'Drag to move image'

        const image = document.createElement('img')
        image.className = 'gallery-row-image'
        image.alt = mediaAlt(media)
        image.decoding = 'async'
        image.loading = 'lazy'
        image.src = mediaDisplayUrl(media)

        const removeButton = document.createElement('button')
        removeButton.ariaLabel = 'Remove image from row'
        removeButton.className =
            'btn btn-error btn-xs btn-circle gallery-row-remove-image opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100'
        removeButton.dataset.removeRowImage = ''
        removeButton.type = 'button'
        removeButton.textContent = 'x'

        item.appendChild(image)
        item.appendChild(removeButton)
        item.appendChild(createImageRatingBadge(media))
        return item
    }

    function renderMediaPool() {
        const usedInActiveTab = getActiveUsedMediaIds()
        const usageCounts = getMediaUsageCounts()
        mediaPool.replaceChildren()
        mediaLibrary.forEach((media) => {
            mediaPool.appendChild(
                createPoolMediaThumb(media, usedInActiveTab.has(media.id), /** @type {number} */ (usageCounts.get(media.id))),
            )
        })
        mediaCount.textContent = mediaLibrary.size + ' media'
    }

    /**
     * @param {Array<[string, GalleryLayout]>} entries
     */
    function replaceTagLayouts(entries) {
        tagLayouts.clear()
        entries.forEach(([id, layout]) => tagLayouts.set(id, layout))
    }

    /**
     * @param {string} tagId
     * @param {number} direction
     */
    function moveGalleryTag(tagId, direction) {
        const entries = Array.from(tagLayouts.entries())
        const fromIndex = entries.findIndex(([id]) => id === tagId)
        const toIndex = fromIndex + direction
        if (toIndex < 0 || toIndex >= entries.length) return false
        const entry = /** @type {[string, GalleryLayout]} */ (entries.splice(fromIndex, 1)[0])
        entries.splice(toIndex, 0, entry)
        replaceTagLayouts(entries)
        return true
    }

    function renderTabs() {
        galleryTagTabs.replaceChildren()
        tagLayouts.forEach((layout, tagId) => {
            const tab = document.createElement('button')
            tab.className = 'gallery-layout-tab tab' + (tagId === activeTagId ? ' tab-active' : '')
            tab.dataset.tagId = tagId
            tab.role = 'tab'
            tab.type = 'button'
            tab.textContent = displayGalleryTabName(layout.name)
            galleryTagTabs.appendChild(tab)
        })
        const addTab = document.createElement('button')
        addTab.ariaLabel = 'Add gallery tab'
        addTab.className = 'gallery-layout-tab gallery-layout-tab-add tab'
        addTab.dataset.addGalleryTag = ''
        addTab.role = 'tab'
        addTab.type = 'button'
        addTab.textContent = '+'
        galleryTagTabs.appendChild(addTab)
    }

    function updateActiveTabControls() {
        const tabIds = Array.from(tagLayouts.keys())
        const activeIndex = tabIds.indexOf(activeTagId)
        const hasMultipleTabs = tabIds.length > 1
        moveActiveTabLeftButton.disabled = activeIndex <= 0
        moveActiveTabRightButton.disabled = activeIndex >= tabIds.length - 1
        renameActiveGalleryTabButton.hidden = false
        deleteActiveGalleryTabButton.hidden = false
        deleteActiveGalleryTabButton.disabled = !hasMultipleTabs
        deleteActiveGalleryTabButton.title = hasMultipleTabs ? 'Delete tab' : 'Each character needs at least one gallery tab'
    }

    /**
     * @param {number} rowIndex
     * @param {number} direction
     */
    function moveActiveGalleryRow(rowIndex, direction) {
        const layout = getActiveLayout()
        const rows = layout.rows
        const targetIndex = rowIndex + direction
        if (targetIndex < 0 || targetIndex >= rows.length) return false
        const row = /** @type {GalleryRow} */ (rows.splice(rowIndex, 1)[0])
        rows.splice(targetIndex, 0, row)
        normalizeLayoutForceFullWidth(layout)
        return true
    }

    /**
     * @param {number} rowIndex
     */
    function insertActiveGalleryRow(rowIndex) {
        const layout = getActiveLayout()
        const rows = layout.rows
        rows.splice(Math.max(0, Math.min(rowIndex, rows.length)), 0, createEmptyGalleryRow())
        normalizeLayoutForceFullWidth(layout)
    }

    /**
     * @param {number} rowIndex
     */
    function removeActiveGalleryRow(rowIndex) {
        const layout = getActiveLayout()
        const rows = layout.rows
        if (rows.length <= 1) return false
        rows.splice(rowIndex, 1)
        normalizeLayoutForceFullWidth(layout)
        return true
    }

    /**
     * @param {number} rowIndex
     * @param {string} mediaId
     */
    function removeFromActiveRow(rowIndex, mediaId) {
        const layout = getActiveLayout()
        const row = /** @type {GalleryRow} */ (layout.rows[rowIndex])
        row.mediaIds = row.mediaIds.filter((id) => id !== mediaId)
        normalizeLayoutForceFullWidth(layout)
        return true
    }

    /**
     * @param {string} label
     * @param {string} text
     * @param {string} className
     * @param {Record<string, string | number>} dataset
     */
    function createRowControlButton(label, text, className, dataset) {
        const button = document.createElement('button')
        button.ariaLabel = label
        button.className = className
        button.type = 'button'
        button.textContent = text
        Object.entries(dataset).forEach(([key, value]) => {
            button.dataset[key] = String(value)
        })
        return button
    }

    function renderRows() {
        const layout = getActiveLayout()
        normalizeLayoutForceFullWidth(layout)
        galleryRows.replaceChildren()
        layout.rows.forEach((rowData, rowIndex) => {
            const shell = document.createElement('div')
            shell.className = 'gallery-row-editor'
            shell.dataset.galleryRow = String(rowIndex)

            const preview = document.createElement('div')
            preview.className = 'gallery-row-preview justified-row' + (rowData.forceFullWidth ? ' row-force-full-width' : '')
            preview.dataset.dropzone = ''
            preview.dataset.rowIndex = String(rowIndex)

            if (rowData.mediaIds.length === 0) {
                const empty = document.createElement('div')
                empty.className = 'gallery-row-empty'
                empty.textContent = 'Drop images here'
                preview.appendChild(empty)
            } else {
                rowData.mediaIds.forEach((mediaId) => {
                    const media = mediaLibrary.get(mediaId)
                    if (media) preview.appendChild(createRowMediaThumb(media, rowIndex))
                })
            }

            const controls = document.createElement('div')
            controls.className = 'gallery-row-controls'
            const count = document.createElement('span')
            count.className = 'badge badge-dash ' + (rowData.mediaIds.length > maxGalleryImagesPerRow ? 'badge-error' : 'badge-info')
            count.textContent = rowData.mediaIds.length + '/' + maxGalleryImagesPerRow
            const forceFullWidthLabel = document.createElement('label')
            forceFullWidthLabel.className =
                'gallery-row-force-full-width label cursor-pointer justify-start gap-2 rounded border border-base-300 bg-base-100 px-2 py-1 text-xs font-semibold'
            const forceFullWidthInput = document.createElement('input')
            forceFullWidthInput.className = 'checkbox checkbox-sm'
            forceFullWidthInput.checked = rowData.forceFullWidth === true
            forceFullWidthInput.dataset.toggleForceFullWidth = ''
            forceFullWidthInput.type = 'checkbox'
            const forceFullWidthText = document.createElement('span')
            forceFullWidthText.className = 'label-text text-xs'
            forceFullWidthText.textContent = 'Force full width'
            forceFullWidthLabel.appendChild(forceFullWidthInput)
            forceFullWidthLabel.appendChild(forceFullWidthText)
            const moveUpButton = createRowControlButton('Move row up', 'Move Up', 'btn btn-sm btn-secondary', {moveRow: -1})
            moveUpButton.disabled = rowIndex === 0
            const moveDownButton = createRowControlButton('Move row down', 'Move Down', 'btn btn-sm btn-secondary', {moveRow: 1})
            moveDownButton.disabled = rowIndex === layout.rows.length - 1
            const addAboveButton = createRowControlButton('Add row above', '+ Above', 'btn btn-sm btn-secondary', {insertRow: rowIndex})
            const addBelowButton = createRowControlButton('Add row below', '+ Below', 'btn btn-sm btn-secondary', {insertRow: rowIndex + 1})
            const deleteButton = createRowControlButton('Delete row', 'Delete', 'btn btn-sm btn-error', {deleteRow: rowIndex})
            deleteButton.disabled = layout.rows.length === 1
            controls.appendChild(count)
            if (rowData.mediaIds.length === 1 && rowIndex === layout.rows.length - 1) controls.appendChild(forceFullWidthLabel)
            controls.appendChild(moveUpButton)
            controls.appendChild(moveDownButton)
            controls.appendChild(addAboveButton)
            controls.appendChild(addBelowButton)
            controls.appendChild(deleteButton)

            shell.appendChild(preview)
            shell.appendChild(controls)
            galleryRows.appendChild(shell)
        })
    }

    /**
     * @returns {void}
     */
    function renderActiveGalleryTabPanel() {
        const layout = getActiveLayout()
        activeGalleryTagTitle.textContent = displayGalleryTabName(layout.name)
        activeGalleryTagMeta.textContent =
            layout.rows.length + (layout.rows.length === 1 ? ' row' : ' rows') + ' / ' + getActiveUsedMediaIds().size + ' images'
        updateActiveTabControls()
    }

    function renderGallery() {
        const validationErrors = getGalleryValidationErrors()
        renderTabs()
        renderRows()
        renderActiveGalleryTabPanel()
        renderMediaPool()
        saveCharacterSettingsButton.disabled = tagLayouts.size === 0 || validationErrors.length > 0
        saveCharacterSettingsWarning.hidden = validationErrors.length === 0
        saveCharacterSettingsWarning.textContent = validationErrors.join(' ')
    }

    /**
     * @param {HTMLElement} preview
     * @param {string} src
     * @param {string} emptyText
     */
    function renderImagePreview(preview, src, emptyText) {
        if (!src) {
            preview.className =
                'mb-3 flex aspect-video items-center justify-center overflow-hidden rounded bg-base-300 text-xs text-base-content/60'
            preview.textContent = emptyText
            return
        }
        preview.className = 'mb-3 aspect-video overflow-hidden rounded bg-base-300'
        preview.replaceChildren()
        const image = document.createElement('img')
        image.alt = emptyText
        image.className = 'h-full w-full object-cover'
        image.loading = 'lazy'
        image.src = src
        preview.appendChild(image)
    }

    /**
     * @param {HTMLInputElement} input
     * @param {HTMLElement} preview
     * @param {string} emptyText
     */
    function renderFilePreview(input, preview, emptyText) {
        const file = input.files?.[0]
        renderImagePreview(preview, file && file.type.startsWith('image/') ? URL.createObjectURL(file) : '', emptyText)
    }

    const allowedGalleryImageTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']
    const galleryImageMaxBytes = 200 * 1024 * 1024
    const galleryImageMaxPixels = 200000000
    const chunkUploadMaxAttempts = 3

    /**
     * @param {File} file
     * @returns {Promise<PreflightedImage>}
     */
    async function prepareOriginalImageFile(file) {
        if (!file.type.startsWith('image/')) {
            throw new Error('Choose an image file. PNG, JPG, WebP, GIF, and AVIF are accepted.')
        }
        if (!allowedGalleryImageTypes.includes(file.type)) {
            throw new Error('Choose a PNG, JPG, WebP, GIF, or AVIF image.')
        }
        if (file.size > galleryImageMaxBytes) {
            throw new Error('Gallery images must be 200 MB or smaller.')
        }
        const image = {
            file,
            contentType: file.type,
        }
        let bitmap
        try {
            bitmap = await createImageBitmap(file, {colorSpaceConversion: 'default'})
        } catch (error) {
            console.warn('Image preflight decode failed; continuing with server-side validation.', {
                error,
                size: file.size,
                type: file.type,
            })
            return image
        }
        try {
            if (bitmap.width * bitmap.height > galleryImageMaxPixels) {
                throw new Error('Gallery images must be 200,000,000 pixels or smaller.')
            }
            bitmap.close()
            return image
        } catch (error) {
            bitmap.close()
            throw error
        }
    }

    /**
     * @param {{nsfwArtist?: string, nsfwFile?: File | null, sfwArtist?: string, sfwFile?: File | null}} input
     * @param {UploadProgress} [progress]
     * @returns {Promise<any>}
     */
    async function uploadMedia({sfwFile, nsfwFile, sfwArtist, nsfwArtist}, progress) {
        if (progress) progress({status: 'Preparing', percent: 5, detail: 'Checking image file'})
        const [sfwImage, nsfwImage] = await Promise.all([
            sfwFile ? prepareOriginalImageFile(sfwFile) : null,
            nsfwFile ? prepareOriginalImageFile(nsfwFile) : null,
        ])
        const uploads = []
        if (sfwImage) uploads.push({rating: 'sfw', contentType: sfwImage.contentType})
        if (nsfwImage) uploads.push({rating: 'nsfw', contentType: nsfwImage.contentType})
        if (uploads.length === 0) throw new Error('At least one image is required.')

        if (progress) progress({status: 'Starting', percent: 10, detail: 'Starting upload'})
        const initResult = await apiFetch('/api/characters/' + encodeURIComponent(character.id) + '/media/chunked/init', {
            method: 'POST',
            headers: {'content-type': 'application/json'},
            requestLabel: 'Starting upload session',
            body: JSON.stringify({uploads}),
        })
        /** @type {Record<string, unknown>} */
        const completeBody = {
            mediaId: initResult.mediaId,
            sfwArtist: sfwArtist || '',
            nsfwArtist: nsfwArtist || '',
        }
        try {
            if (sfwImage) {
                completeBody.sfwUpload = await uploadChunkedImage(initResult.mediaId, 'sfw', sfwImage, initResult.uploads.sfw, progress)
            }
            if (nsfwImage) {
                completeBody.nsfwUpload = await uploadChunkedImage(initResult.mediaId, 'nsfw', nsfwImage, initResult.uploads.nsfw, progress)
            }
        } catch (error) {
            await abortChunkedUploads(initResult.mediaId, [
                {rating: 'sfw', image: sfwImage, upload: initResult.uploads.sfw},
                {rating: 'nsfw', image: nsfwImage, upload: initResult.uploads.nsfw},
            ])
            throw error
        }

        if (disposed && !uploadCenter()) {
            // The page and its Upload Center navigated away. The final request
            // would accept a background job no monitor can follow, so release
            // the staged uploads instead of orphaning accepted work.
            await abortChunkedUploads(initResult.mediaId, [
                {rating: 'sfw', image: sfwImage, upload: initResult.uploads.sfw},
                {rating: 'nsfw', image: nsfwImage, upload: initResult.uploads.nsfw},
            ])
            throw new Error('The page changed before the upload could finish.')
        }

        if (progress) progress({status: 'Finalizing', percent: 95, detail: 'Finishing upload'})
        const result = await apiFetch('/api/characters/' + encodeURIComponent(character.id) + '/media/chunked/complete', {
            method: 'POST',
            headers: {'content-type': 'application/json', 'idempotency-key': crypto.randomUUID()},
            requestLabel: 'Finalizing upload',
            body: JSON.stringify(completeBody),
        })
        if (result.job) {
            if (progress) progress({status: 'Processing', percent: 95, detail: 'Processing image'})
            return await new Promise((resolve, reject) => {
                uploadCenter()?.track(result, {
                    label: 'Gallery image',
                    csrfToken,
                    onReady(jobResult) {
                        if (!jobResult.media) {
                            reject(new Error('The completed upload did not include media.'))
                            return
                        }
                        addUploadedMedia(jobResult.media, progress)
                        resolve(jobResult.media)
                    },
                    onFailed(error) {
                        reject(new Error(error.message || 'Gallery image could not be processed.'))
                    },
                })
            })
        }
        addUploadedMedia(result.media, progress)
        return result.media
    }

    /**
     * @param {SettingsMedia} media
     * @param {UploadProgress} [progress]
     */
    function addUploadedMedia(media, progress) {
        mediaLibrary.set(media.id, media)
        if (disposed) {
            // The upload was accepted; queue the media for the controller that owns
            // the page next, and tell it now if one is already mounted.
            const bridge = lateMediaBridge()
            bridge.queue.push({characterId: character.id, media, basedOn: null})
            if (bridge.flush) bridge.flush()
            return
        }
        const layout = getActiveLayout()
        let targetRow = /** @type {GalleryRow} */ (layout.rows[layout.rows.length - 1])
        if (targetRow.mediaIds.length >= maxGalleryImagesPerRow) {
            targetRow = createEmptyGalleryRow()
            layout.rows.push(targetRow)
        }
        targetRow.mediaIds.push(media.id)
        normalizeLayoutForceFullWidth(layout)
        renderGallery()
        if (progress) progress({status: 'Done', percent: 100, detail: 'Upload complete'})
    }

    /**
     * Take over gallery media that a disposed controller published while this
     * controller owns the page. Entries for other characters stay queued.
     */
    function flushLateGalleryMedia() {
        const bridge = lateMediaBridge()
        // A portrait whose job turned ready after this controller's predecessor
        // was disposed: the Upload Center reported completion, so the live
        // editor's preview must show the committed image, not the old one.
        bridge.profiles = bridge.profiles.filter((profile) => {
            if (profile.characterId !== character.id) return true
            // A ready notification carries that job's completion-time portrait,
            // and the jobs Worker commits the processed key without a key
            // check, so even a notification whose captured key matches this
            // page can describe a portrait the server has since replaced. The
            // server decides every handoff.
            reconcileSupersededPortrait(profile, false)
            return false
        })
        /** @type {Array<LateGalleryMediaEntry>} */
        const mine = []
        bridge.queue = bridge.queue.filter((entry) => {
            if (entry.characterId === character.id) {
                mine.push(entry)
                return false
            }
            return true
        })
        let updatedExisting = false
        for (const entry of mine) {
            if (bridge.deleted.has(entry.media.id)) continue
            if (mediaLibrary.has(entry.media.id)) {
                // A replacement committed while the previous controller owned the
                // page: adopt the committed record only when this controller still
                // holds the exact revision that session replaced. A job result
                // carries its completion-time media, so a record this page holds
                // from a newer save or a newer server pass must not be rolled back
                // to an older snapshot; skipping it keeps the next edit's revision
                // check pointed at current server state.
                const current = /** @type {SettingsMedia} */ (mediaLibrary.get(entry.media.id))
                // A credits round-trip can recreate a revision tuple that an
                // older delayed response claims to have replaced. If this page
                // already committed a save that replaced the revision the entry
                // carries, that save's compare-and-set required the entry's
                // commit to be current server state, so the entry is an
                // ancestor of the local save and adopting it would roll the
                // page back. Skip it; the page already holds newer state.
                const entryRevision = mediaRevisionJson(entry.media)
                if (entry.basedOn === null) continue
                if (
                    mediaRevisionJson(current) === entry.basedOn &&
                    !bridge.superseded.some((s) => s.mediaId === entry.media.id && s.revision === entryRevision)
                ) {
                    mediaLibrary.set(entry.media.id, entry.media)
                    updatedExisting = true
                    continue
                }
                // Either the local history says a save here replaced this
                // record's revision — but a credits round-trip recreates
                // tuples, so the delayed commit might be a newer commit that
                // recreates an older transition — or this record does not
                // match the revision the entry replaced at all, which can
                // mean this page is behind, mounted from a server pass that
                // predates the commits in between. The server's current
                // revision is the only witness; ask it.
                reconcileSupersededMedia(entry)
                continue
            }
            addUploadedMedia(entry.media)
        }
        if (updatedExisting) renderGallery()
    }

    // Deadline for one server freshness check: checks are serialized, so a
    // stalled request would otherwise block every check behind it forever.
    const freshnessCheckTimeoutMs = 10000

    // A live notification whose check gets no usable server answer while the
    // page has moved on cannot be judged: its job may be the newest commit or
    // a superseded one, and the Upload Center delivers readiness only once.
    // Such a notification is re-checked a bounded number of times instead of
    // being dropped; a confirmed answer decides it either way.
    const portraitCheckRetryDelayMs = 5000
    const portraitCheckMaxRetries = 2

    /** Chain of portrait freshness checks, run one at a time. */
    let portraitCheckChain = Promise.resolve()

    /**
     * Reconcile a portrait notification against the server's current
     * portrait. Notifications arrive in poll order, not commit order — the
     * Upload Center polls jobs concurrently — so checks run one at a time:
     * each check compares the server against what the previous check left on
     * the page, and a later commit's confirmation lands after, not across,
     * an earlier one's. Live notifications take the same path: two jobs can
     * report readiness out of commit order, and only the job the server
     * still reports may move the page.
     *
     * @param {LateProfileImageEntry} profile
     * @param {boolean} live Whether the notification arrived on this
     *   controller's own upload monitor, so a missing server answer falls
     *   back to applying the Upload Center's confirmed result directly.
     */
    function reconcileSupersededPortrait(profile, live) {
        portraitCheckChain = portraitCheckChain.then(() => runPortraitFreshnessCheck(profile, live))
    }

    /**
     * Re-queue a live-originated portrait notification whose server check
     * could not decide it. The re-check runs through the bridge like a
     * handed-over notification, so it serializes behind whatever the chain
     * is doing now and survives a controller handoff.
     *
     * @param {LateProfileImageEntry} profile
     */
    function schedulePortraitCheckRetry(profile) {
        profile.attempts = (profile.attempts || 0) + 1
        profile.retry = true
        window.setTimeout(() => {
            const bridge = lateMediaBridge()
            bridge.profiles.push(profile)
            if (bridge.flush) bridge.flush()
        }, portraitCheckRetryDelayMs)
    }

    /**
     * @param {LateProfileImageEntry} profile
     * @param {boolean} live
     */
    async function runPortraitFreshnessCheck(profile, live) {
        // The whole step is contained: it runs on a serialized chain, and a
        // rejection would strand every check queued behind it, whose
        // notifications were already taken from the bridge.
        try {
            /** @type {{key: string | null} | null} */
            let result = null
            try {
                result = await apiFetch('/api/characters/' + encodeURIComponent(character.id) + '/portrait', {
                    requestLabel: 'Checking portrait version',
                    timeoutMs: freshnessCheckTimeoutMs,
                })
            } catch {
                result = null
            }
            if (disposed) {
                // A live notification keeps its retry eligibility across the
                // handoff: the successor processes it with live cleared, so
                // without the flag its own failed check would drop a commit
                // that the Upload Center did report.
                if (live) profile.retry = true
                // The page revalidated while this check was in flight: pass the
                // notification on so the new controller runs its own freshness
                // check against its own snapshot, instead of losing the commit.
                const bridge = lateMediaBridge()
                bridge.profiles.push(profile)
                if (bridge.flush) bridge.flush()
                return
            }
            // An answer without a usable key — a failed or timed-out request,
            // or a reply from an API owner that predates this route — does
            // not describe the server. Nothing else writes the page portrait
            // while this step runs: writes come only from chain steps, which
            // run one at a time, so no separate local-movement guard is
            // needed here.
            if (result === null || (result.key !== null && typeof result.key !== 'string')) {
                // The user is waiting on this upload and the Upload Center's
                // own polling confirmed the job: without a usable server
                // answer the live path still shows the committed image, as it
                // did before the witness route — but only while the page
                // still holds the portrait this job replaced. A page that
                // moved on leaves the notification undecided: its job may be
                // the newest commit or a superseded one, so it is kept for a
                // bounded number of delayed re-checks rather than dropped or
                // blindly applied.
                if (live && character.profileImageKey === profile.basedOn) {
                    character.profileImageKey = profile.key
                    characterProfileImagePreview.src = profile.url + '?v=' + Date.now()
                    showAlert('Profile image updated.', true)
                } else if ((live || profile.retry) && (profile.attempts || 0) < portraitCheckMaxRetries) {
                    // The retry runs through the bridge with live cleared; keep
                    // the user's alert intent so a confirmed retry still reports
                    // the update. The flag is read only on a server-confirmed
                    // apply, never by the unverified fallback.
                    profile.announce = profile.announce === true || live
                    schedulePortraitCheckRetry(profile)
                }
                return
            }
            if (result.key === profile.key) {
                character.profileImageKey = profile.key
                characterProfileImagePreview.src = profile.url + '?v=' + Date.now()
                if (live || profile.announce === true) showAlert('Profile image updated.', true)
            }
        } catch {
            // Containment only; the chain must never reject.
        }
    }

    /** Per-media chains of freshness checks, run one at a time per media id. */
    const mediaCheckChains = new Map()

    /**
     * Reconcile a late replacement result the local record cannot place:
     * adopt it only when the server still holds exactly the revision that
     * result produced, which proves it is the newest commit. Any other server
     * state — or any local movement while the check was in flight — leaves
     * the page's record alone, and the next revision-bound edit fails closed
     * against the server.
     *
     * Late entries for one media id can queue overlapping checks against the
     * same record, and responses can land out of commit order, so checks run
     * one at a time per media id and each check captures the record the
     * previous check left behind.
     *
     * @param {LateGalleryMediaEntry} entry
     */
    function reconcileSupersededMedia(entry) {
        const mediaId = entry.media.id
        const chain = (mediaCheckChains.get(mediaId) ?? Promise.resolve()).then(() => runMediaFreshnessCheck(entry))
        mediaCheckChains.set(mediaId, chain)
        void chain.then(() => {
            if (mediaCheckChains.get(mediaId) === chain) mediaCheckChains.delete(mediaId)
        })
    }

    /**
     * @param {LateGalleryMediaEntry} entry
     */
    async function runMediaFreshnessCheck(entry) {
        const live = mediaLibrary.get(entry.media.id)
        try {
            const result = await apiFetch(
                '/api/characters/' + encodeURIComponent(character.id) + '/media/' + encodeURIComponent(entry.media.id) + '/revision',
                {requestLabel: 'Checking media version', timeoutMs: freshnessCheckTimeoutMs},
            )
            if (disposed) {
                // The page revalidated while this check was in flight: pass
                // the entry to the new controller so it can run its own
                // freshness check against its own snapshot.
                const bridge = lateMediaBridge()
                bridge.queue.push(entry)
                if (bridge.flush) bridge.flush()
                return
            }
            // Object identity: a newer save, adoption, or deletion replaced
            // the record this check started against, so local state moved on;
            // a missing record means the media was deleted while the check
            // was in flight.
            const now = mediaLibrary.get(entry.media.id)
            if (!now || now !== live) return
            if (result.revision === mediaRevisionJson(entry.media)) {
                mediaLibrary.set(entry.media.id, entry.media)
                renderGallery()
            }
        } catch {
            // A failed re-check keeps the page's record; it is at worst stale,
            // and the next revision-bound edit conflicts instead of overwriting.
        }
    }

    /**
     * Drop media that a confirmed deletion invalidated in this controller's
     * draft. A deletion confirmed while this controller owns the page arrives
     * through the bridge; a draft built from a server pass that predates an
     * earlier confirmation is cleaned up when this controller mounts.
     */
    function reconcileDeletedGalleryMedia() {
        let removed = false
        for (const mediaId of [...lateMediaBridge().deleted]) {
            if (mediaLibrary.has(mediaId)) {
                mediaLibrary.delete(mediaId)
                removeMediaFromLayouts(mediaId)
                removed = true
            }
        }
        if (removed) renderGallery()
    }

    /**
     * @param {string} mediaId
     * @param {string} rating
     * @param {PreflightedImage} image
     * @param {ChunkedUploadSession | undefined} upload
     * @param {UploadProgress} [progress]
     * @returns {Promise<any>}
     */
    async function uploadChunkedImage(mediaId, rating, image, upload, progress) {
        if (!upload) throw new Error('Upload could not be initialized.')
        const file = image.file
        const chunkSize = upload.chunkSize || galleryChunkSize
        const parts = []
        let partNumber = 1
        const totalBytes = Math.max(file.size, 1)

        for (let offset = 0; offset < file.size; offset += chunkSize) {
            const chunk = file.slice(offset, Math.min(offset + chunkSize, file.size), image.contentType)
            const label = 'Uploading ' + rating.toUpperCase() + ' chunk ' + partNumber
            const part = await withRetry(
                async () =>
                    await uploadChunkWithXhr(
                        '/api/characters/' +
                            encodeURIComponent(character.id) +
                            '/media/chunked/' +
                            encodeURIComponent(mediaId) +
                            '/' +
                            encodeURIComponent(rating) +
                            '/' +
                            encodeURIComponent(upload.uploadId) +
                            '/' +
                            encodeURIComponent(String(partNumber)) +
                            '?imageKey=' +
                            encodeURIComponent(upload.imageKey) +
                            '&contentType=' +
                            encodeURIComponent(image.contentType),
                        chunk,
                        label,
                        (loaded, total) => {
                            if (!progress || !total) return
                            progress({
                                status: 'Uploading',
                                percent: 10 + ((offset + loaded) / totalBytes) * 80,
                                detail: label + ' ' + Math.round((loaded / total) * 100) + '%',
                            })
                        },
                    ),
                (error, attempt) => {
                    if (!progress) return
                    const message = /** @type {Error} */ (error).message
                    progress({
                        status: 'Uploading',
                        percent: 10 + (offset / totalBytes) * 80,
                        detail: label + ' failed, retrying ' + attempt + ' of ' + (chunkUploadMaxAttempts - 1) + ': ' + message,
                    })
                },
            )
            parts.push(part)
            const uploadedBytes = Math.min(offset + chunk.size, file.size)
            if (progress) {
                progress({
                    status: 'Uploading',
                    percent: 10 + (uploadedBytes / totalBytes) * 80,
                    detail: 'Uploaded ' + formatFileSize(uploadedBytes) + ' of ' + formatFileSize(file.size),
                })
            }
            partNumber += 1
        }

        return {
            uploadId: upload.uploadId,
            imageKey: upload.imageKey,
            contentType: image.contentType,
            parts,
        }
    }

    /**
     * @param {string} mediaId
     * @param {Array<{image: PreflightedImage | null, rating: string, upload: ChunkedUploadSession | undefined}>} uploads
     */
    async function abortChunkedUploads(mediaId, uploads) {
        await Promise.all(
            uploads.map(async ({rating, image, upload}) => {
                if (!image || !upload) return
                try {
                    await apiFetch(
                        '/api/characters/' +
                            encodeURIComponent(character.id) +
                            '/media/chunked/' +
                            encodeURIComponent(mediaId) +
                            '/' +
                            encodeURIComponent(rating) +
                            '/' +
                            encodeURIComponent(upload.uploadId) +
                            '?imageKey=' +
                            encodeURIComponent(upload.imageKey) +
                            '&contentType=' +
                            encodeURIComponent(image.contentType),
                        {
                            method: 'DELETE',
                            requestLabel: 'Canceling ' + rating.toUpperCase() + ' upload',
                        },
                    )
                } catch (error) {
                    console.warn('Unable to abort chunked gallery upload after failure.', {
                        error,
                        imageKey: upload.imageKey,
                        mediaId,
                        rating,
                    })
                }
            }),
        )
    }

    /**
     * @param {string} mediaId
     */
    function openEditMediaModal(mediaId) {
        const media = mediaLibrary.get(mediaId)
        if (!media) return
        editTargetMediaId = mediaId
        // Bind the draft to the version the dialog displays: if the library
        // record changes while the dialog is open, submission must conflict
        // instead of overwriting newer state with values the user never saw.
        editDialogRevision = mediaRevisionJson(media)
        editImageSfwArtistInput.value = media.sfwArtist || ''
        editImageNsfwArtistInput.value = media.nsfwArtist || ''
        editRemoveSfw = false
        editRemoveNsfw = false
        renderImagePreview(editSfwPreview, mediaSfwDisplayUrl(media), 'No SFW image uploaded')
        renderImagePreview(editNsfwPreview, mediaNsfwDisplayUrl(media), 'No NSFW image uploaded')
        editImageArtistModal.showModal()
    }

    /**
     * @param {string} mediaId
     */
    function removeMediaFromLayouts(mediaId) {
        tagLayouts.forEach((layout) => {
            ensureLayoutRows(layout)
            layout.rows.forEach((row) => {
                row.mediaIds = row.mediaIds.filter((id) => id !== mediaId)
            })
            normalizeLayoutForceFullWidth(layout)
        })
    }

    bind(galleryRows, 'click', (event) => {
        const mediaItem = closestElement(event.target, '[data-media-id]')
        const rowShell = closestElement(event.target, '[data-gallery-row]')
        const removeImageButton = closestElement(event.target, '[data-remove-row-image]')
        const moveRowButton = closestElement(event.target, '[data-move-row]')
        const insertRowButton = closestElement(event.target, '[data-insert-row]')
        const deleteRowButton = closestElement(event.target, '[data-delete-row]')

        if (removeImageButton && mediaItem && rowShell) {
            removeFromActiveRow(Number(rowShell.dataset.galleryRow), /** @type {string} */ (mediaItem.dataset.mediaId))
            renderGallery()
            return
        }

        if (moveRowButton && rowShell) {
            if (moveActiveGalleryRow(Number(rowShell.dataset.galleryRow), Number(moveRowButton.dataset.moveRow))) renderGallery()
            return
        }

        if (insertRowButton) {
            insertActiveGalleryRow(Number(insertRowButton.dataset.insertRow))
            renderGallery()
            return
        }

        if (deleteRowButton && rowShell) {
            if (removeActiveGalleryRow(Number(rowShell.dataset.galleryRow))) renderGallery()
        }
    })

    bind(galleryRows, 'change', (event) => {
        const forceFullWidthInput = closestElement(event.target, '[data-toggle-force-full-width]')
        if (!forceFullWidthInput) return
        const rowShell = /** @type {HTMLElement | null} */ (forceFullWidthInput.closest('[data-gallery-row]'))
        if (!rowShell) return
        const layout = getActiveLayout()
        const rowIndex = Number(rowShell.dataset.galleryRow)
        const row = layout.rows[rowIndex]
        if (!row) return
        row.forceFullWidth = /** @type {HTMLInputElement} */ (forceFullWidthInput).checked === true && row.mediaIds.length === 1
        normalizeLayoutForceFullWidth(layout)
        renderGallery()
    })

    bind(mediaPool, 'click', (event) => {
        const removeButton = closestElement(event.target, '[data-remove-image]')
        const editButton = closestElement(event.target, '[data-edit-image-artist]')
        const mediaItem = closestElement(event.target, '[data-media-id]')
        if (!mediaItem) return
        if (removeButton) {
            pendingDeleteMediaId = /** @type {string} */ (mediaItem.dataset.mediaId)
            deleteMediaModal.showModal()
            return
        }
        if (editButton) {
            openEditMediaModal(/** @type {string} */ (mediaItem.dataset.mediaId))
        }
    })

    /**
     * @param {EventTarget | null} target
     */
    function getDragItem(target) {
        const item = closestElement(target, '[data-gallery-draggable]')
        return item && item.dataset.galleryDraggable === 'true' ? item : null
    }

    /**
     * @param {HTMLElement} source
     * @param {number} x
     * @param {number} y
     */
    function createDragGhost(source, x, y) {
        const rect = source.getBoundingClientRect()
        const ghost = document.createElement('div')
        ghost.className = 'gallery-drag-ghost'
        ghost.style.width = rect.width + 'px'
        ghost.style.height = rect.height + 'px'
        ghost.style.transform = 'translate3d(' + (x - rect.width / 2) + 'px,' + (y - rect.height / 2) + 'px,0)'
        const ghostImage = /** @type {Element} */ (source.querySelector('img'))
        ghost.appendChild(ghostImage.cloneNode())
        document.body.appendChild(ghost)
        return ghost
    }

    /**
     * @param {NonNullable<DragState>} state
     * @param {number} x
     * @param {number} y
     */
    function moveDragGhost(state, x, y) {
        state.ghost.style.transform =
            'translate3d(' + (x - state.ghost.offsetWidth / 2) + 'px,' + (y - state.ghost.offsetHeight / 2) + 'px,0)'
    }

    /**
     * @param {number} y
     */
    function scrollDuringGalleryDrag(y) {
        const edgeSize = 72
        const maxStep = 18
        let step = 0
        if (y < edgeSize) {
            step = -Math.ceil(((edgeSize - y) / edgeSize) * maxStep)
        } else if (y > window.innerHeight - edgeSize) {
            step = Math.ceil(((y - (window.innerHeight - edgeSize)) / edgeSize) * maxStep)
        }
        if (step) window.scrollBy(0, step)
    }

    /**
     * @param {HTMLElement} dropzone
     */
    function rowMediaElements(dropzone) {
        return Array.from(dropzone.querySelectorAll('.gallery-row-media:not(.gallery-drag-source)'))
    }

    /**
     * @param {HTMLElement} dropzone
     * @param {number} x
     */
    function getDropIndexForPoint(dropzone, x) {
        const images = rowMediaElements(dropzone)
        if (images.length === 0) return 0
        for (let index = 0; index < images.length; index += 1) {
            const rect = /** @type {Element} */ (images[index]).getBoundingClientRect()
            if (x < rect.left + rect.width / 2) return index
        }
        return images.length
    }

    /**
     * @param {NonNullable<DragState>} state
     * @param {number} x
     * @param {number} y
     */
    function updateDropMarker(state, x, y) {
        const dropzone = closestElement(document.elementFromPoint(x, y), '[data-dropzone]')
        document.querySelectorAll('.gallery-row-preview.drop-active').forEach((zone) => zone.classList.remove('drop-active'))
        if (!dropzone) {
            state.drop = null
            state.marker.remove()
            return
        }
        const rowIndex = Number(dropzone.dataset.rowIndex)
        const insertIndex = getDropIndexForPoint(dropzone, x)
        state.drop = {rowIndex, insertIndex}
        dropzone.classList.add('drop-active')
        const images = rowMediaElements(dropzone)
        const beforeImage = images[insertIndex]
        if (beforeImage) {
            dropzone.insertBefore(state.marker, beforeImage)
        } else if (images.length === 0 && dropzone.firstChild) {
            dropzone.insertBefore(state.marker, dropzone.firstChild)
        } else {
            dropzone.appendChild(state.marker)
        }
    }

    /**
     * @param {NonNullable<DragCandidate>} candidate
     * @param {PointerEvent} event
     */
    function startGalleryDrag(candidate, event) {
        dragState = {
            type: candidate.type,
            mediaId: candidate.mediaId,
            rowIndex: candidate.rowIndex,
            ghost: createDragGhost(candidate.source, event.clientX, event.clientY),
            marker: document.createElement('div'),
            drop: null,
        }
        dragState.marker.className = 'gallery-drop-marker'
        candidate.source.classList.add('gallery-drag-source')
        document.body.classList.add('gallery-is-dragging')
        moveDragGhost(dragState, event.clientX, event.clientY)
        updateDropMarker(dragState, event.clientX, event.clientY)
    }

    function cleanupGalleryDrag() {
        document.body.classList.remove('gallery-is-dragging')
        document.querySelectorAll('.gallery-drag-source').forEach((item) => item.classList.remove('gallery-drag-source'))
        document.querySelectorAll('.gallery-row-preview.drop-active').forEach((zone) => zone.classList.remove('drop-active'))
        if (dragState) {
            dragState.ghost.remove()
            dragState.marker.remove()
        }
        dragState = null
        dragCandidate = null
    }

    /**
     * @param {NonNullable<DragState>} state
     * @returns {boolean}
     */
    function moveMediaToDrop(state) {
        if (!state.drop) return false
        const layout = getActiveLayout()
        const targetRow = layout.rows[state.drop.rowIndex]
        const mediaId = state.mediaId
        if (!targetRow || !mediaLibrary.has(mediaId)) return false

        const sourceRow = state.type === 'row' ? layout.rows[/** @type {number} */ (state.rowIndex)] : null
        const isSameRowMove = sourceRow === targetRow
        if (!isSameRowMove && targetRow.mediaIds.length >= maxGalleryImagesPerRow) {
            showAlert('Rows can contain at most ' + maxGalleryImagesPerRow + ' images.', false)
            return false
        }
        if (sourceRow) {
            sourceRow.mediaIds = sourceRow.mediaIds.filter((id) => id !== mediaId)
        }
        const insertIndex = Math.max(0, Math.min(state.drop.insertIndex, targetRow.mediaIds.length))
        targetRow.mediaIds.splice(insertIndex, 0, mediaId)
        normalizeLayoutForceFullWidth(layout)
        return true
    }

    /**
     * @param {PointerEvent} event
     */
    function beginGalleryDragCandidate(event) {
        if (event.button !== undefined && event.button !== 0) return
        if (
            closestElement(
                event.target,
                '[data-edit-image-artist],[data-remove-image],[data-remove-row-image],button,a,input,textarea,select',
            )
        )
            return
        const item = getDragItem(event.target)
        if (!item) return
        event.preventDefault()
        const row = /** @type {HTMLElement | null} */ (item.closest('[data-gallery-row]'))
        dragCandidate = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            source: item,
            type: /** @type {string} */ (item.dataset.gallerySource),
            mediaId: /** @type {string} */ (item.dataset.mediaId),
            rowIndex: row ? Number(row.dataset.galleryRow) : null,
        }
        item.setPointerCapture?.(event.pointerId)
    }

    /**
     * @param {PointerEvent} event
     */
    function handleGalleryPointerMove(event) {
        if (!dragCandidate || event.pointerId !== dragCandidate.pointerId) return
        const distance = Math.hypot(event.clientX - dragCandidate.startX, event.clientY - dragCandidate.startY)
        if (!dragState && distance >= 6) startGalleryDrag(dragCandidate, event)
        if (!dragState) return
        event.preventDefault()
        moveDragGhost(dragState, event.clientX, event.clientY)
        scrollDuringGalleryDrag(event.clientY)
        updateDropMarker(dragState, event.clientX, event.clientY)
    }

    /**
     * @param {PointerEvent} event
     */
    function handleGalleryPointerEnd(event) {
        if (!dragCandidate || event.pointerId !== dragCandidate.pointerId) return
        if (dragState && moveMediaToDrop(dragState)) {
            cleanupGalleryDrag()
            renderGallery()
            return
        }
        cleanupGalleryDrag()
    }

    /**
     * @param {Event} event
     */
    function preventNativeGalleryDrag(event) {
        if (closestElement(event.target, '[data-gallery-draggable]')) event.preventDefault()
    }

    bind(galleryRows, 'dragstart', /** @type {EventListener} */ (preventNativeGalleryDrag))
    bind(mediaPool, 'dragstart', /** @type {EventListener} */ (preventNativeGalleryDrag))
    bind(galleryRows, 'pointerdown', /** @type {EventListener} */ (beginGalleryDragCandidate))
    bind(mediaPool, 'pointerdown', /** @type {EventListener} */ (beginGalleryDragCandidate))
    bind(window, 'pointermove', /** @type {EventListener} */ (handleGalleryPointerMove), {passive: false})
    bind(window, 'pointerup', /** @type {EventListener} */ (handleGalleryPointerEnd))
    bind(window, 'pointercancel', /** @type {EventListener} */ (handleGalleryPointerEnd))

    bind(galleryTagTabs, 'click', (event) => {
        const addTab = closestElement(event.target, '[data-add-gallery-tag]')
        const tab = closestElement(event.target, '[data-tag-id]')
        if (addTab) {
            galleryTagModal.showModal()
            galleryTagNameInput.focus()
            return
        }
        if (tab) {
            activeTagId = /** @type {string} */ (tab.dataset.tagId)
            renderGallery()
        }
    })

    bind(moveActiveTabLeftButton, 'click', () => {
        if (moveGalleryTag(activeTagId, -1)) renderGallery()
    })

    bind(moveActiveTabRightButton, 'click', () => {
        if (moveGalleryTag(activeTagId, 1)) renderGallery()
    })

    bind(renameActiveGalleryTabButton, 'click', () => {
        pendingRenameTagId = activeTagId
        renameGalleryTagNameInput.value = getActiveLayout().name
        renameGalleryTagModal.showModal()
        renameGalleryTagNameInput.focus()
    })

    bind(deleteActiveGalleryTabButton, 'click', () => {
        if (tagLayouts.size <= 1) return
        pendingDeleteTagId = activeTagId
        deleteGalleryTagModal.showModal()
    })

    bind(galleryTagForm, 'submit', (event) => {
        event.preventDefault()
        const name = normalizeTagName(galleryTagNameInput.value)
        if (!name) return
        const id = createId()
        tagLayouts.set(id, {id, name, rows: [createEmptyGalleryRow()]})
        activeTagId = id
        galleryTagModal.close()
        renderGallery()
    })

    bind(renameGalleryTagForm, 'submit', (event) => {
        event.preventDefault()
        const layout = tagLayouts.get(pendingRenameTagId)
        const name = normalizeTagName(renameGalleryTagNameInput.value)
        if (layout && name) layout.name = name
        renameGalleryTagModal.close()
        renderGallery()
    })

    bind(deleteGalleryTagModal, 'click', (event) => {
        if (matchesSelector(event.target, '[data-cancel-delete-gallery-tag]')) {
            deleteGalleryTagModal.close()
            return
        }
        if (matchesSelector(event.target, '[data-confirm-delete-gallery-tag]') && pendingDeleteTagId) {
            tagLayouts.delete(pendingDeleteTagId)
            activeTagId = /** @type {string} */ (Array.from(tagLayouts.keys())[0])
            deleteGalleryTagModal.close()
            renderGallery()
        }
    })

    bind(deleteMediaModal, 'click', async (event) => {
        if (matchesSelector(event.target, '[data-cancel-delete-media]')) {
            deleteMediaModal.close()
            return
        }
        if (matchesSelector(event.target, '[data-confirm-delete-media]') && pendingDeleteMediaId) {
            // The dialog can target another item (or none) while the request is in
            // flight; the local cleanup must match the item that was deleted.
            const mediaId = pendingDeleteMediaId
            try {
                await apiFetch('/api/characters/' + encodeURIComponent(character.id) + '/media/' + encodeURIComponent(mediaId), {
                    method: 'DELETE',
                })
                // The server deleted the media even if a revalidation replaced
                // this controller mid-request; record the marker on the shared
                // bridge before the disposed check so the confirmation is never
                // lost, then notify the controller that owns the page — it may
                // hold the deleted media in a draft from an older server pass.
                const bridge = lateMediaBridge()
                bridge.deleted.add(mediaId)
                if (bridge.onDeleted) bridge.onDeleted(mediaId)
                if (disposed) return
                mediaLibrary.delete(mediaId)
                removeMediaFromLayouts(mediaId)
                if (pendingDeleteMediaId === mediaId) {
                    deleteMediaModal.close()
                }
                renderGallery()
            } catch (error) {
                if (disposed) return
                showAlert(/** @type {Error} */ (error).message, false)
            }
        }
    })

    bind(uploadMediaButton, 'click', () => uploadImageModal.showModal())
    bind(bulkUploadButton, 'click', () => bulkUploadModal.showModal())
    bind(uploadImageSfwFileInput, 'change', () => renderFilePreview(uploadImageSfwFileInput, uploadSfwPreview, 'No SFW image selected'))
    bind(uploadImageNsfwFileInput, 'change', () => renderFilePreview(uploadImageNsfwFileInput, uploadNsfwPreview, 'No NSFW image selected'))

    bind(uploadImageForm, 'submit', async (event) => {
        event.preventDefault()
        const submitButton = /** @type {HTMLButtonElement} */ (uploadImageForm.querySelector('button[type="submit"]'))
        try {
            setLoading(submitButton, true, 'Uploading...')
            await uploadMedia({
                sfwFile: uploadImageSfwFileInput.files?.[0],
                nsfwFile: uploadImageNsfwFileInput.files?.[0],
                sfwArtist: uploadImageSfwArtistInput.value,
                nsfwArtist: uploadImageNsfwArtistInput.value,
            })
            if (disposed) return
            uploadImageModal.close()
            showAlert('Image uploaded. Save changes to persist gallery placement.', true)
        } catch (error) {
            if (disposed) return
            showAlert(/** @type {Error} */ (error).message, false)
        } finally {
            if (!disposed) setLoading(submitButton, false, 'Uploading...')
        }
    })

    bind(bulkUploadFileInput, 'change', () => {
        bulkUploadFiles = Array.from(bulkUploadFileInput.files || []).filter((file) => file.type.startsWith('image/'))
        bulkUploadList.replaceChildren()
        bulkUploadFiles.forEach((file, index) => {
            const item = document.createElement('div')
            item.className = 'grid gap-3 rounded border border-base-300 bg-base-200 p-3 sm:grid-cols-[4rem_1fr] sm:items-center'
            const preview = document.createElement('img')
            preview.alt = file.name
            preview.className = 'h-16 w-16 rounded object-cover'
            preview.loading = 'lazy'
            preview.src = URL.createObjectURL(file)
            const input = document.createElement('input')
            input.className = 'input input-bordered w-full'
            input.dataset.bulkArtistInput = String(index)
            input.placeholder = 'Artist name'
            input.maxLength = 80
            const nsfwLabel = document.createElement('label')
            nsfwLabel.className = 'label cursor-pointer justify-start gap-3'
            const nsfwInput = document.createElement('input')
            nsfwInput.className = 'checkbox checkbox-error'
            nsfwInput.dataset.bulkNsfwInput = String(index)
            nsfwInput.type = 'checkbox'
            const nsfwText = document.createElement('span')
            nsfwText.className = 'label-text'
            nsfwText.textContent = 'Mark as NSFW'
            const controls = document.createElement('div')
            controls.className = 'space-y-2'
            nsfwLabel.appendChild(nsfwInput)
            nsfwLabel.appendChild(nsfwText)
            controls.appendChild(input)
            controls.appendChild(nsfwLabel)
            item.appendChild(preview)
            item.appendChild(controls)
            bulkUploadList.appendChild(item)
        })
    })

    bind(bulkUploadForm, 'submit', async (event) => {
        event.preventDefault()
        const submitButton = /** @type {HTMLButtonElement} */ (bulkUploadForm.querySelector('button[type="submit"]'))
        let activeIndex = -1
        try {
            if (bulkUploadFiles.length === 0) throw new Error('Choose at least one image file.')
            setLoading(submitButton, true, 'Uploading...')
            openBulkUploadProgress(bulkUploadFiles)
            for (let index = 0; index < bulkUploadFiles.length; index += 1) {
                if (disposed) return
                activeIndex = index
                const artistInput = /** @type {HTMLInputElement | null} */ (
                    bulkUploadList.querySelector('[data-bulk-artist-input="' + index + '"]')
                )
                const nsfwInput = /** @type {HTMLInputElement | null} */ (
                    bulkUploadList.querySelector('[data-bulk-nsfw-input="' + index + '"]')
                )
                const isNsfw = Boolean(nsfwInput && nsfwInput.checked)
                setBulkUploadProgress(
                    'Uploading ' + (index + 1) + ' of ' + bulkUploadFiles.length + ' images',
                    (index / bulkUploadFiles.length) * 100,
                    /** @type {File} */ (bulkUploadFiles[index]).name,
                    false,
                    false,
                )
                await uploadMedia(
                    {
                        sfwFile: isNsfw ? null : /** @type {File} */ (bulkUploadFiles[index]),
                        nsfwFile: isNsfw ? /** @type {File} */ (bulkUploadFiles[index]) : null,
                        sfwArtist: isNsfw ? '' : artistInput ? artistInput.value : '',
                        nsfwArtist: isNsfw ? (artistInput ? artistInput.value : '') : '',
                    },
                    (state) => {
                        if (disposed) return
                        const imageProgress = Math.max(0, Math.min(100, state.percent))
                        const totalProgress = ((index + imageProgress / 100) / bulkUploadFiles.length) * 100
                        setBulkUploadProgress(
                            state.status + ' image ' + (index + 1) + ' of ' + bulkUploadFiles.length,
                            totalProgress,
                            /** @type {File} */ (bulkUploadFiles[index]).name + ' - ' + state.detail,
                            false,
                            false,
                        )
                    },
                )
            }
            if (disposed) return
            setBulkUploadProgress('Uploaded ' + bulkUploadFiles.length + ' images', 100, 'Bulk upload complete', false, true)
            bulkUploadModal.close()
            showAlert('Bulk upload complete. Save changes to persist gallery placement.', true)
        } catch (error) {
            if (disposed) return
            const uploadFailureMessage = /** @type {Error} */ (error).message
            if (activeIndex >= 0) {
                const activeFile = /** @type {File} */ (bulkUploadFiles[activeIndex])
                setBulkUploadProgress(
                    'Bulk upload stopped at image ' + (activeIndex + 1) + ' of ' + bulkUploadFiles.length,
                    ((activeIndex + 1) / Math.max(bulkUploadFiles.length, 1)) * 100,
                    formatBulkUploadErrorDetail(activeFile, error),
                    true,
                    true,
                )
            }
            showAlert(uploadFailureMessage, false)
        } finally {
            if (!disposed) setLoading(submitButton, false, 'Uploading...')
        }
    })

    bind(editImageSfwFileInput, 'change', () => renderFilePreview(editImageSfwFileInput, editSfwPreview, 'No SFW image uploaded'))
    bind(editImageNsfwFileInput, 'change', () => renderFilePreview(editImageNsfwFileInput, editNsfwPreview, 'No NSFW image uploaded'))

    bind(bulkUploadProgressCloseButton, 'click', () => {
        bulkUploadProgressModal.close()
    })

    bind(editImageArtistForm, 'submit', async (event) => {
        event.preventDefault()
        const submitButton = /** @type {HTMLButtonElement} */ (editImageArtistForm.querySelector('button[type="submit"]'))
        // A same-character revalidation closes and resets the reused dialog while a
        // request is in flight; the accepted replacement keeps the submitted values.
        // The edit dialog's close handler clears editTargetMediaId, so the media id
        // is captured here too.
        const targetMediaId = editTargetMediaId
        const submitRevision = editDialogRevision
        const sfwArtist = editImageSfwArtistInput.value
        const nsfwArtist = editImageNsfwArtistInput.value
        const removeSfw = editRemoveSfw
        const removeNsfw = editRemoveNsfw
        try {
            setLoading(submitButton, true, 'Saving...')
            const [sfwImage, nsfwImage] = await Promise.all([
                editImageSfwFileInput.files?.[0] ? prepareOriginalImageFile(editImageSfwFileInput.files?.[0]) : null,
                editImageNsfwFileInput.files?.[0] ? prepareOriginalImageFile(editImageNsfwFileInput.files?.[0]) : null,
            ])
            const uploads = []
            if (sfwImage) uploads.push({rating: 'sfw', contentType: sfwImage.contentType})
            if (nsfwImage) uploads.push({rating: 'nsfw', contentType: nsfwImage.contentType})
            const hasUploads = uploads.length > 0
            const initResult = hasUploads
                ? await apiFetch(
                      '/api/characters/' +
                          encodeURIComponent(character.id) +
                          '/media/' +
                          encodeURIComponent(targetMediaId) +
                          '/chunked/init',
                      {
                          method: 'POST',
                          headers: {'content-type': 'application/json'},
                          requestLabel: 'Starting replacement upload session',
                          body: JSON.stringify({uploads}),
                      },
                  )
                : null
            /** @type {Record<string, unknown>} */
            const completeBody = {sfwArtist, nsfwArtist, removeSfw, removeNsfw}
            if (submitRevision !== null) {
                // Bind the operation to the media version the dialog displayed, not
                // the live record: the variant keys change on every newer replacement
                // or removal and the artist credits on every newer credits save, so
                // the server rejects a superseded session even when a save lands
                // within the same wall-clock second, and an init started after
                // disposal cannot legitimize the stale operation.
                completeBody.expectedMediaRevision = submitRevision
            }
            try {
                if (initResult && sfwImage) {
                    completeBody.sfwUpload = await uploadChunkedImage(targetMediaId, 'sfw', sfwImage, initResult.uploads.sfw)
                }
                if (initResult && nsfwImage) {
                    completeBody.nsfwUpload = await uploadChunkedImage(targetMediaId, 'nsfw', nsfwImage, initResult.uploads.nsfw)
                }
            } catch (error) {
                await abortChunkedUploads(targetMediaId, [
                    {rating: 'sfw', image: sfwImage, upload: initResult.uploads.sfw},
                    {rating: 'nsfw', image: nsfwImage, upload: initResult.uploads.nsfw},
                ])
                throw error
            }
            let result
            try {
                result = await apiFetch(
                    '/api/characters/' +
                        encodeURIComponent(character.id) +
                        '/media/' +
                        encodeURIComponent(targetMediaId) +
                        '/chunked/complete',
                    {
                        method: 'POST',
                        headers: {'content-type': 'application/json'},
                        requestLabel: 'Finalizing replacement upload',
                        body: JSON.stringify(completeBody),
                    },
                )
            } catch (error) {
                // A superseded session is rejected before the server consumes it;
                // release the staged parts instead of leaving them to bucket cleanup.
                if (initResult && /** @type {RetryableError} */ (error).status === 409) {
                    await abortChunkedUploads(targetMediaId, [
                        {rating: 'sfw', image: sfwImage, upload: initResult.uploads.sfw},
                        {rating: 'nsfw', image: nsfwImage, upload: initResult.uploads.nsfw},
                    ])
                }
                throw error
            }
            if (submitRevision !== null && mediaRevisionJson(result.media) !== submitRevision) {
                // Remember what this commit replaced so a delayed response
                // carrying that revision is never adopted over it; see
                // flushLateGalleryMedia.
                lateMediaBridge().superseded.push({mediaId: targetMediaId, revision: submitRevision})
            }
            if (disposed) {
                // The replacement was committed; hand the new record to the
                // controller that owns the page next. Dropping it would leave a
                // stale media revision there and a false conflict on its next edit.
                const bridge = lateMediaBridge()
                bridge.queue.push({
                    characterId: character.id,
                    media: result.media,
                    basedOn: submitRevision,
                })
                if (bridge.flush) bridge.flush()
                return
            }
            mediaLibrary.set(result.media.id, result.media)
            editImageArtistModal.close()
            renderGallery()
        } catch (error) {
            if (disposed) return
            showAlert(/** @type {Error} */ (error).message, false)
        } finally {
            if (!disposed) setLoading(submitButton, false, 'Saving...')
        }
    })

    bind(editImageArtistModal, 'click', (event) => {
        const media = mediaLibrary.get(editTargetMediaId)
        if (!media) return
        if (matchesSelector(event.target, '[data-remove-edit-sfw]')) {
            editRemoveSfw = !editRemoveSfw
            renderImagePreview(editSfwPreview, editRemoveSfw ? '' : mediaSfwDisplayUrl(media), 'SFW image will be removed')
        }
        if (matchesSelector(event.target, '[data-remove-edit-nsfw]')) {
            editRemoveNsfw = !editRemoveNsfw
            renderImagePreview(editNsfwPreview, editRemoveNsfw ? '' : mediaNsfwDisplayUrl(media), 'NSFW image will be removed')
        }
    })

    document.querySelectorAll('dialog').forEach((dialog) => {
        bind(dialog, 'click', (event) => {
            if (
                matchesSelector(
                    event.target,
                    '[data-close-upload-modal],[data-close-bulk-upload-modal],[data-close-gallery-tag-modal],[data-close-rename-gallery-tag-modal],[data-close-edit-artist-modal],[data-close-delete-modal]',
                )
            ) {
                dialog.close()
            }
        })
    })

    bind(characterProfileImageInput, 'change', async () => {
        resetCharacterProfileCropper()
        const file = characterProfileImageInput.files && characterProfileImageInput.files?.[0]
        if (!file) return
        try {
            await loadCharacterProfileForCropping(file)
        } catch (error) {
            if (disposed) return
            resetCharacterProfileCropper()
            showAlert(/** @type {Error} */ (error).message, false)
            characterProfileImageInput.value = ''
        }
    })

    bind(characterSettingsForm, 'submit', async (event) => {
        event.preventDefault()
        clearAlert()
        const validationErrors = getGalleryValidationErrors()
        if (validationErrors.length > 0) {
            renderGallery()
            showAlert(/** @type {string} */ (validationErrors[0]), false)
            return
        }
        try {
            setLoading(saveCharacterSettingsButton, true, 'Saving...')
            // Bind the payload to this editor's fields before any await: after
            // client-side navigation the document ids can belong to another character.
            const name = /** @type {HTMLInputElement} */ (document.getElementById('character-name')).value
            const description = /** @type {HTMLTextAreaElement} */ (document.getElementById('character-description')).value
            if (characterProfileImageInput.files?.[0]) {
                const croppedProfileImage = await createCroppedCharacterProfileFile()
                if (disposed && !uploadCenter()) {
                    // Navigation removed the editor and its Upload Center while the
                    // crop was exporting. Posting now would enqueue a portrait job
                    // no monitor can follow, and the save below is skipped anyway.
                    return
                }
                const profileImageFormData = new FormData()
                profileImageFormData.set('kind', 'character-profile')
                profileImageFormData.set('targetId', character.id)
                profileImageFormData.set('source', croppedProfileImage)
                const profileImageResult = await apiFetch('/api/image-uploads', {
                    method: 'POST',
                    headers: {'idempotency-key': crypto.randomUUID()},
                    body: profileImageFormData,
                })
                // The key this job replaces; its completion overwrites the
                // server's current portrait with this job's key.
                const portraitKeyBefore = character.profileImageKey
                uploadCenter()?.track(profileImageResult, {
                    label: character.name + ' profile image',
                    csrfToken,
                    onReady(result) {
                        if (disposed) {
                            // The page revalidated but its Upload Center stayed
                            // mounted: hand the committed portrait to the
                            // controller that owns the page now, so its preview
                            // shows the image the center reports finished.
                            if (result.url) {
                                const bridge = lateMediaBridge()
                                bridge.profiles.push({
                                    characterId: character.id,
                                    key: result.key,
                                    url: result.url,
                                    basedOn: portraitKeyBefore,
                                })
                                if (bridge.flush) bridge.flush()
                            }
                            return
                        }
                        if (!result.url) return
                        // Notification order is not commit order — the Upload
                        // Center polls jobs concurrently — so a live
                        // notification takes the same serialized server check
                        // as a handed-over one: only the job the server still
                        // reports may move the page. Without a usable server
                        // answer the check applies this result directly.
                        reconcileSupersededPortrait(
                            {characterId: character.id, key: result.key, url: result.url, basedOn: portraitKeyBefore},
                            true,
                        )
                    },
                    onFailed(error) {
                        if (disposed) return
                        showAlert(error.message || 'Profile image could not be processed.', false)
                    },
                })
                if (disposed) return
                characterProfileImageInput.value = ''
                resetCharacterProfileCropper()
            }
            const updatedCharacter = await apiFetch('/api/characters/' + encodeURIComponent(character.id), {
                method: 'PATCH',
                headers: {'content-type': 'application/json'},
                body: JSON.stringify({name, description}),
            })
            if (disposed) return
            character.name = updatedCharacter.character.name
            character.description = updatedCharacter.character.description
            characterTitle.textContent = character.name
            characterViewLink.href = characterProfileBaseUrl + encodeURIComponent(character.name)
            await apiFetch('/api/characters/' + encodeURIComponent(character.id) + '/gallery', {
                method: 'PUT',
                headers: {'content-type': 'application/json'},
                body: JSON.stringify({
                    tabs: Array.from(tagLayouts.values()).map((layout) => ({
                        id: layout.id,
                        name: layout.name,
                        rows: layout.rows.map((row, rowIndex) => ({
                            id: row.id,
                            mediaIds: row.mediaIds,
                            forceFullWidth: shouldForceRowFullWidth(row, rowIndex, layout.rows.length),
                        })),
                    })),
                }),
            })
            if (disposed) return
            showAlert('Character settings saved.', true)
        } catch (error) {
            if (disposed) return
            showAlert(/** @type {Error} */ (error).message, false)
        } finally {
            if (!disposed) setLoading(saveCharacterSettingsButton, false, 'Saving...')
        }
    })

    function updateDeleteButtonState() {
        confirmDeleteCharacterButton.disabled = !(
            deleteCharacterConfirmNameInput.value.trim().toUpperCase() === character.name.toUpperCase() &&
            deleteConfirmPermanentInput.checked &&
            deleteConfirmFinalInput.checked
        )
    }

    bind(deleteCharacterButton, 'click', () => deleteCharacterModal.showModal())
    bind(deleteCharacterForm, 'input', updateDeleteButtonState)
    bind(deleteCharacterForm, 'change', updateDeleteButtonState)
    bind(deleteCharacterForm, 'submit', async (event) => {
        event.preventDefault()
        try {
            setLoading(confirmDeleteCharacterButton, true, 'Deleting...')
            await apiFetch('/api/characters/' + encodeURIComponent(character.id), {
                method: 'DELETE',
                headers: {'content-type': 'application/json'},
                body: JSON.stringify({
                    confirmName: deleteCharacterConfirmNameInput.value,
                    permanent: deleteConfirmPermanentInput.checked && deleteConfirmFinalInput.checked,
                }),
            })
            if (disposed) return
            window.location.assign('/characters')
        } catch (error) {
            if (disposed) return
            showAlert(/** @type {Error} */ (error).message, false)
            setLoading(confirmDeleteCharacterButton, false, 'Deleting...')
        }
    })

    bind(uploadImageModal, 'close', () => {
        uploadImageForm.reset()
        renderImagePreview(uploadSfwPreview, '', 'No SFW image selected')
        renderImagePreview(uploadNsfwPreview, '', 'No NSFW image selected')
    })
    bind(bulkUploadModal, 'close', () => {
        bulkUploadForm.reset()
        bulkUploadList.replaceChildren()
        bulkUploadFiles = []
    })
    bind(editImageArtistModal, 'close', () => {
        editImageArtistForm.reset()
        editTargetMediaId = ''
        editRemoveSfw = false
        editRemoveNsfw = false
    })
    bind(galleryTagModal, 'close', () => galleryTagForm.reset())
    bind(renameGalleryTagModal, 'close', () => {
        pendingRenameTagId = ''
        renameGalleryTagForm.reset()
    })
    bind(deleteMediaModal, 'close', () => (pendingDeleteMediaId = null))
    bind(deleteGalleryTagModal, 'close', () => (pendingDeleteTagId = null))

    if (tagLayouts.size === 0) {
        const defaultTabId = createId()
        tagLayouts.set(defaultTabId, {id: defaultTabId, name: 'default', rows: [createEmptyGalleryRow()]})
        activeTagId = defaultTabId
    }

    // A replacement controller that binds reused controls (same-character
    // revalidation) must not inherit a save-left-loading button. Clear the
    // loading state before renderGallery() applies this mount's validation.
    if (saveCharacterSettingsButton.classList.contains('loading')) {
        setLoading(saveCharacterSettingsButton, false, 'Saving...')
    }
    for (const reused of [
        {form: uploadImageForm, label: 'Uploading...'},
        {form: bulkUploadForm, label: 'Uploading...'},
        {form: editImageArtistForm, label: 'Saving...'},
    ]) {
        const button = /** @type {HTMLButtonElement | null} */ (reused.form.querySelector('button[type="submit"]'))
        if (button && button.classList.contains('loading')) {
            setLoading(button, false, reused.label)
        }
    }
    if (confirmDeleteCharacterButton.classList.contains('loading')) {
        setLoading(confirmDeleteCharacterButton, false, 'Deleting...')
    }
    for (const dialog of [
        uploadImageModal,
        bulkUploadModal,
        editImageArtistModal,
        deleteMediaModal,
        deleteCharacterModal,
        galleryTagModal,
        renameGalleryTagModal,
        deleteGalleryTagModal,
        bulkUploadProgressModal,
    ]) {
        if (dialog.open) {
            dialog.close()
        }
    }
    // Adopt gallery media whose upload finished while no controller was live,
    // and drop media whose deletion was confirmed before this controller's
    // server pass was rendered.
    const lateBridge = lateMediaBridge()
    lateBridge.flush = flushLateGalleryMedia
    lateBridge.onDeleted = reconcileDeletedGalleryMedia
    reconcileDeletedGalleryMedia()
    flushLateGalleryMedia()
    // Drop layout references whose media row is absent from this server pass:
    // concurrent reads can list a placement for a row deleted in another tab,
    // and saving such a layout is rejected until the page reloads. The client
    // cannot tell that apart from the mirror skew (a placement for a row newly
    // committed elsewhere but missing from this pass's media read), so such a
    // placement is dropped too; a reload shows the other tab's state.
    const unknownLayoutMediaIds = new Set()
    tagLayouts.forEach((layout) => {
        ensureLayoutRows(layout)
        layout.rows.forEach((row) => {
            row.mediaIds.forEach((mediaId) => {
                if (!mediaLibrary.has(mediaId)) unknownLayoutMediaIds.add(mediaId)
            })
        })
    })
    unknownLayoutMediaIds.forEach((mediaId) => removeMediaFromLayouts(mediaId))
    renderGallery()
    updateDeleteButtonState()
    return () => {
        disposed = true
        const bridge = lateMediaBridge()
        if (bridge.flush === flushLateGalleryMedia) {
            bridge.flush = null
        }
        if (bridge.onDeleted === reconcileDeletedGalleryMedia) {
            bridge.onDeleted = null
        }
        for (const [target, type, handler, options] of ownedListeners) {
            target.removeEventListener(type, handler, options)
        }
        ownedListeners.length = 0
        cleanupGalleryDrag()
        resetCharacterProfileCropper()
    }
}
