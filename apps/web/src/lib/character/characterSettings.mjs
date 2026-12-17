/* istanbul ignore file -- migrated browser controller from the Hono view */
// @ts-nocheck -- client editor controller migrated from the Hono view
export function initCharacterSettings(data) {
    const listenerAbort = new AbortController()
    function on(target, type, handler, options) {
        const listenerOptions = typeof options === 'object' && options !== null ? {...options} : {}
        listenerOptions.signal = listenerAbort.signal
        target.addEventListener(type, handler, listenerOptions)
    }

    const character = data.character
    const characterProfileBaseUrl = data.characterProfileBaseUrl
    const csrfToken = data.csrfToken
    const maxGalleryImagesPerRow = data.maxGalleryImagesPerRow
    const galleryChunkSize = data.galleryChunkSize
    const mediaLibrary = new Map(data.media.map((item) => [item.id, item]))
    const tagLayouts = new Map(data.galleryTabs.map((tab) => [tab.id, normalizeInitialGalleryLayout(tab)]))
    let activeTagId = data.galleryTabs[0]?.id ?? 'default'

    const profileCropperTemplate = [
        '<cropper-canvas>',
        '<cropper-image></cropper-image>',
        '<cropper-shade hidden></cropper-shade>',
        '<cropper-selection aspect-ratio="1" initial-coverage="1" movable precise resizable>',
        '<cropper-grid role="grid" bordered covered></cropper-grid>',
        '<cropper-crosshair centered></cropper-crosshair>',
        '<cropper-handle action="move" theme-color="rgba(255, 255, 255, 0.35)"></cropper-handle>',
        '<cropper-handle action="n-resize"></cropper-handle>',
        '<cropper-handle action="e-resize"></cropper-handle>',
        '<cropper-handle action="s-resize"></cropper-handle>',
        '<cropper-handle action="w-resize"></cropper-handle>',
        '<cropper-handle action="ne-resize"></cropper-handle>',
        '<cropper-handle action="nw-resize"></cropper-handle>',
        '<cropper-handle action="se-resize"></cropper-handle>',
        '<cropper-handle action="sw-resize"></cropper-handle>',
        '</cropper-selection>',
        '</cropper-canvas>',
    ].join('')

    function createProfileCropper(image) {
        const cropperConstructor =
            typeof globalThis.Cropper === 'function'
                ? globalThis.Cropper
                : globalThis.Cropper && typeof globalThis.Cropper.default === 'function'
                  ? globalThis.Cropper.default
                  : null

        if (!cropperConstructor) {
            throw new Error('Profile image editor could not load. Refresh and try again.')
        }

        return new cropperConstructor(image, {template: profileCropperTemplate})
    }

    function selectionWithinBounds(selection, bounds) {
        const tolerance = 1
        return (
            selection.x >= bounds.x - tolerance &&
            selection.y >= bounds.y - tolerance &&
            selection.x + selection.width <= bounds.x + bounds.width + tolerance &&
            selection.y + selection.height <= bounds.y + bounds.height + tolerance
        )
    }

    function getProfileCropperImageBounds(cropperCanvas, cropperImage) {
        const canvasRect = cropperCanvas.getBoundingClientRect()
        const imageRect = cropperImage.getBoundingClientRect()
        return {
            x: imageRect.left - canvasRect.left,
            y: imageRect.top - canvasRect.top,
            width: imageRect.width,
            height: imageRect.height,
        }
    }

    function bindProfileCropperSelectionBounds(cropperCanvas, cropperImage, cropperSelection) {
        on(cropperSelection, 'change', (event) => {
            if (!selectionWithinBounds(event.detail, getProfileCropperImageBounds(cropperCanvas, cropperImage))) {
                event.preventDefault()
            }
        })
    }

    async function initializeProfileCropper(cropper) {
        const cropperCanvas = cropper.getCropperCanvas()
        const cropperImage = cropper.getCropperImage()
        const cropperSelection = cropper.getCropperSelection()

        if (!cropperCanvas || !cropperImage || !cropperSelection) {
            throw new Error('Profile image editor could not initialize.')
        }

        bindProfileCropperSelectionBounds(cropperCanvas, cropperImage, cropperSelection)
        await cropperImage.$ready()
        await new Promise((resolve) => requestAnimationFrame(resolve))

        const imageBounds = getProfileCropperImageBounds(cropperCanvas, cropperImage)
        if (imageBounds.width <= 0 || imageBounds.height <= 0) {
            throw new Error('Profile image editor could not measure the selected image.')
        }

        const size = Math.max(1, Math.min(imageBounds.width, imageBounds.height))
        cropperSelection.$change(
            imageBounds.x + (imageBounds.width - size) / 2,
            imageBounds.y + (imageBounds.height - size) / 2,
            size,
            size,
            1,
        )
    }

    async function createProfileCropCanvas(cropper) {
        const cropperSelection = cropper.getCropperSelection()

        if (!cropperSelection) {
            throw new Error('Profile image editor is not ready.')
        }

        return await cropperSelection.$toCanvas({
            width: 512,
            height: 512,
            beforeDraw(context) {
                context.imageSmoothingEnabled = true
                context.imageSmoothingQuality = 'high'
            },
        })
    }

    let pendingDeleteMediaId = null
    let dragCandidate = null
    let dragState = null

    const mediaPool = document.getElementById('all-media-pool')
    const mediaCount = document.getElementById('all-media-count')
    const galleryTagTabs = document.getElementById('gallery-tag-tabs')
    const galleryRows = document.getElementById('gallery-rows')
    const activeGalleryTagTitle = document.getElementById('active-gallery-tag-title')
    const activeGalleryTagMeta = document.getElementById('active-gallery-tag-meta')
    const moveActiveTabLeftButton = document.getElementById('move-active-gallery-tab-left')
    const moveActiveTabRightButton = document.getElementById('move-active-gallery-tab-right')
    const renameActiveGalleryTabButton = document.getElementById('rename-active-gallery-tab')
    const deleteActiveGalleryTabButton = document.getElementById('delete-active-gallery-tab')
    const saveCharacterSettingsButton = document.getElementById('save-character-settings')
    const saveCharacterSettingsWarning = document.getElementById('save-character-settings-warning')
    const settingsToastRegion = document.querySelector('[data-character-settings-toast-region]')
    const characterSettingsForm = document.getElementById('character-settings-form')
    const characterTitle = document.querySelector('[data-character-title]')
    const characterViewLink = document.querySelector('[data-character-view-link]')
    const characterProfileImageInput = document.getElementById('character-profile-photo')
    const characterProfileImagePreview = document.querySelector('[data-character-profile-image-preview]')
    const characterProfileCropper = document.querySelector('[data-character-profile-cropper]')
    const characterProfileCropImage = document.querySelector('[data-character-profile-crop-image]')
    const uploadMediaButton = document.getElementById('upload-media-button')
    const bulkUploadButton = document.getElementById('bulk-upload-images')
    const uploadImageModal = document.getElementById('upload-image-modal')
    const uploadImageForm = document.getElementById('upload-image-form')
    const uploadImageSfwFileInput = document.getElementById('gallery-image-sfw-file')
    const uploadImageNsfwFileInput = document.getElementById('gallery-image-nsfw-file')
    const uploadImageSfwArtistInput = document.getElementById('gallery-image-sfw-artist')
    const uploadImageNsfwArtistInput = document.getElementById('gallery-image-nsfw-artist')
    const uploadSfwPreview = document.querySelector('[data-upload-sfw-preview]')
    const uploadNsfwPreview = document.querySelector('[data-upload-nsfw-preview]')
    const bulkUploadModal = document.getElementById('bulk-upload-modal')
    const bulkUploadForm = document.getElementById('bulk-upload-form')
    const bulkUploadFileInput = document.getElementById('bulk-gallery-image-files')
    const bulkUploadList = document.getElementById('bulk-upload-list')
    const bulkUploadProgressModal = document.getElementById('bulk-upload-progress-modal')
    const bulkUploadProgressSummary = document.getElementById('bulk-upload-progress-summary')
    const bulkUploadProgressBar = document.getElementById('bulk-upload-progress-bar')
    const bulkUploadProgressDetail = document.getElementById('bulk-upload-progress-detail')
    const bulkUploadProgressCloseButton = document.getElementById('bulk-upload-progress-close')
    const galleryTagModal = document.getElementById('gallery-tag-modal')
    const galleryTagForm = document.getElementById('gallery-tag-form')
    const galleryTagNameInput = document.getElementById('gallery-tag-name')
    const renameGalleryTagModal = document.getElementById('rename-gallery-tag-modal')
    const renameGalleryTagForm = document.getElementById('rename-gallery-tag-form')
    const renameGalleryTagNameInput = document.getElementById('rename-gallery-tag-name')
    const deleteMediaModal = document.getElementById('delete-media-modal')
    const deleteGalleryTagModal = document.getElementById('delete-gallery-tag-modal')
    const editImageArtistModal = document.getElementById('edit-image-artist-modal')
    const editImageArtistForm = document.getElementById('edit-image-artist-form')
    const editImageSfwFileInput = document.getElementById('edit-gallery-image-sfw-file')
    const editImageNsfwFileInput = document.getElementById('edit-gallery-image-nsfw-file')
    const editImageSfwArtistInput = document.getElementById('edit-gallery-image-sfw-artist')
    const editImageNsfwArtistInput = document.getElementById('edit-gallery-image-nsfw-artist')
    const editSfwPreview = document.querySelector('[data-edit-sfw-preview]')
    const editNsfwPreview = document.querySelector('[data-edit-nsfw-preview]')
    const deleteCharacterButton = document.getElementById('delete-character-button')
    const deleteCharacterModal = document.getElementById('delete-character-modal')
    const deleteCharacterForm = document.getElementById('delete-character-form')
    const deleteCharacterConfirmNameInput = document.getElementById('delete-character-confirm-name')
    const deleteConfirmPermanentInput = document.getElementById('delete-confirm-permanent')
    const deleteConfirmFinalInput = document.getElementById('delete-confirm-final')
    const confirmDeleteCharacterButton = document.getElementById('confirm-delete-character')

    let pendingDeleteTagId = null
    let pendingRenameTagId = null
    let bulkUploadFiles = []
    let editTargetMediaId = null
    let editRemoveSfw = false
    let editRemoveNsfw = false
    let characterProfileCropperInstance = null
    let characterProfileObjectUrl = null
    const previewObjectUrls = new Map()
    const bulkPreviewObjectUrls = new Set()
    const pendingProfileUploadKey = 'myoc:character-profile-upload:' + character.id
    const previewGenerations = new Map()
    let profileCropGeneration = 0
    let bulkSelectionGeneration = 0
    let bulkSelectionReady = false
    let disposed = false
    let cropperScriptPromise = null

    function rememberPendingProfileUpload(payload) {
        try {
            sessionStorage.setItem(pendingProfileUploadKey, JSON.stringify({jobId: payload.job.id, statusUrl: payload.statusUrl}))
        } catch {}
    }

    function readPendingProfileUpload() {
        try {
            const raw = sessionStorage.getItem(pendingProfileUploadKey)
            if (!raw) return null
            const parsed = JSON.parse(raw)
            if (!parsed || typeof parsed.jobId !== 'string' || typeof parsed.statusUrl !== 'string') return null
            return parsed
        } catch {
            return null
        }
    }

    function clearPendingProfileUpload() {
        try {
            sessionStorage.removeItem(pendingProfileUploadKey)
        } catch {}
    }

    function applyProfileImageResult(result) {
        if (!result || !result.url) return
        character.profileImageKey = result.key
        if (characterProfileImagePreview && characterProfileImagePreview.isConnected) {
            characterProfileImagePreview.src = result.url + '?v=' + Date.now()
        }
        if (characterSettingsForm && characterSettingsForm.isConnected) {
            showAlert('Profile image updated.', true)
        }
    }

    function revokePreviewObjectUrl(preview, url) {
        if (url && url.startsWith('blob:')) URL.revokeObjectURL(url)
        if (preview) previewObjectUrls.delete(preview)
    }

    function revokeBulkPreviewObjectUrls() {
        for (const url of bulkPreviewObjectUrls) URL.revokeObjectURL(url)
        bulkPreviewObjectUrls.clear()
    }

    function displayGalleryTabName(name) {
        return name === 'default' ? 'Default' : name
    }

    function createId() {
        return crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
    }

    function createEmptyGalleryRow() {
        return {id: createId(), mediaIds: [], forceFullWidth: false}
    }

    function shouldForceRowFullWidth(row, rowIndex, rowCount) {
        return row && Array.isArray(row.mediaIds) && row.mediaIds.length === 1 && (rowIndex < rowCount - 1 || row.forceFullWidth === true)
    }

    function normalizeRowForceFullWidth(row, rowIndex, rowCount) {
        if (!row) return row
        if (Number.isInteger(rowIndex) && Number.isInteger(rowCount)) {
            row.forceFullWidth = shouldForceRowFullWidth(row, rowIndex, rowCount)
        } else {
            row.forceFullWidth = row.forceFullWidth === true && Array.isArray(row.mediaIds) && row.mediaIds.length === 1
        }
        return row
    }

    function normalizeLayoutForceFullWidth(layout) {
        if (!layout || !Array.isArray(layout.rows)) return
        layout.rows.forEach((row, rowIndex) => normalizeRowForceFullWidth(row, rowIndex, layout.rows.length))
    }

    function normalizeInitialGalleryLayout(tab) {
        const rows = Array.isArray(tab.rows)
            ? tab.rows.map((row) => ({
                  id: row && row.id ? String(row.id) : createId(),
                  mediaIds: Array.isArray(row && row.mediaIds) ? row.mediaIds.filter((mediaId) => typeof mediaId === 'string') : [],
                  forceFullWidth: Boolean(row && row.forceFullWidth),
              }))
            : []

        const layout = {
            id: tab && tab.id ? String(tab.id) : createId(),
            name: tab && tab.name ? String(tab.name) : 'default',
            rows: rows.length > 0 ? rows : [createEmptyGalleryRow()],
        }
        normalizeLayoutForceFullWidth(layout)
        return layout
    }

    function showAlert(message, isSuccess) {
        if (!settingsToastRegion) return
        const toast = document.createElement('div')
        toast.className = 'character-settings-toast-message alert shadow-lg ' + (isSuccess ? 'alert-success' : 'alert-error')
        toast.setAttribute('role', 'status')
        toast.textContent = message || 'Request failed.'
        settingsToastRegion.append(toast)
        window.setTimeout(() => toast.remove(), 3600)
    }

    function clearAlert() {
        if (!settingsToastRegion) return
        settingsToastRegion.querySelectorAll('.character-settings-toast-message').forEach((toast) => toast.remove())
    }

    async function apiFetch(url, options) {
        const requestLabel = options && options.requestLabel ? options.requestLabel : ''
        const fetchOptions = {...(options || {})}
        delete fetchOptions.requestLabel
        let response
        try {
            response = await fetch(url, {
                ...fetchOptions,
                headers: {
                    ...(fetchOptions && fetchOptions.headers ? fetchOptions.headers : {}),
                    'x-csrf-token': csrfToken,
                },
            })
        } catch (error) {
            const message = error && error.message ? error.message : 'Network request failed'
            const wrappedError = new Error(requestLabel ? requestLabel + ' failed: ' + message : message)
            wrappedError.retryable = true
            throw wrappedError
        }
        if (!response.ok) {
            let message = 'Request failed'
            try {
                const body = await response.json()
                message = body.error || message
            } catch {}
            const error = new Error(requestLabel ? requestLabel + ' failed: ' + message : message)
            error.retryable = response.status === 429 || response.status >= 500
            throw error
        }
        if (response.status === 204) {
            return null
        }
        return await response.json()
    }

    function sleep(ms) {
        return new Promise((resolve) => window.setTimeout(resolve, ms))
    }

    async function withRetry(label, task, onRetry) {
        let lastError = null
        for (let attempt = 1; attempt <= chunkUploadMaxAttempts; attempt += 1) {
            try {
                return await task(attempt)
            } catch (error) {
                lastError = error
                if (error && error.retryable === false) break
                if (attempt >= chunkUploadMaxAttempts) break
                if (onRetry) onRetry(error, attempt)
                await sleep([1500, 5000, 10000][attempt - 1] || 10000)
            }
        }
        throw lastError || new Error(label + ' failed.')
    }

    function getUploadNetworkDiagnostics() {
        const connection = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null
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

    function createUploadNetworkError(label, reason, eventType, details) {
        const diagnostics = getUploadNetworkDiagnostics()
        const reasonMessage = reason && reason.message ? reason.message : String(reason || 'Network request failed')
        const error = new Error(label + ' failed: ' + reasonMessage)
        error.retryable = true
        error.uploadDiagnostics = {
            ...diagnostics,
            eventType: eventType || null,
            errorName: reason && reason.name ? reason.name : null,
            errorMessage: reasonMessage,
            ...details,
        }
        console.warn('Chunk upload network failure', error.uploadDiagnostics)
        return error
    }

    function uploadChunkWithXhr(url, chunk, label, onProgress) {
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest()
            xhr.open('PUT', url, true)
            xhr.withCredentials = true
            xhr.timeout = 120000
            xhr.setRequestHeader('x-csrf-token', csrfToken)
            xhr.setRequestHeader('content-type', chunk.type || 'application/octet-stream')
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
                const error = new Error(body && body.error ? body.error : 'Request failed with status ' + xhr.status)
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

    function setLoading(button, isLoading, text) {
        if (!button) return
        button.disabled = isLoading
        button.classList.toggle('loading', isLoading)
        if (text) {
            if (!button.dataset.idleText) button.dataset.idleText = button.textContent
            button.textContent = isLoading ? text : button.dataset.idleText
        }
    }

    function formatFileSize(bytes) {
        if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
        const units = ['B', 'KB', 'MB', 'GB']
        let value = bytes
        let unitIndex = 0
        while (value >= 1024 && unitIndex < units.length - 1) {
            value /= 1024
            unitIndex += 1
        }
        return (unitIndex === 0 ? value : value.toFixed(1)) + ' ' + units[unitIndex]
    }

    function setBulkUploadProgress(summary, percent, detail, isError, canClose) {
        const safePercent = Math.max(0, Math.min(100, Math.round(percent || 0)))
        bulkUploadProgressSummary.textContent = summary
        bulkUploadProgressBar.value = safePercent
        bulkUploadProgressBar.className =
            'progress w-full ' + (isError ? 'progress-error' : safePercent >= 100 ? 'progress-success' : 'progress-primary')
        bulkUploadProgressDetail.textContent = detail || safePercent + '%'
        bulkUploadProgressCloseButton.hidden = !canClose
    }

    function openBulkUploadProgress(files) {
        setBulkUploadProgress('Uploading 0 of ' + files.length + ' images', 0, 'Preparing bulk upload', false, false)
        if (!bulkUploadProgressModal.open) bulkUploadProgressModal.showModal()
    }

    function formatBulkUploadErrorDetail(file, error) {
        const message = error && error.message ? error.message : 'Upload failed'
        return file && file.name ? file.name + ' — ' + message : message
    }

    async function ensureCropperReady() {
        if (typeof globalThis.Cropper !== 'undefined') return

        if (!cropperScriptPromise) {
            cropperScriptPromise = new Promise((resolve, reject) => {
                const existing = Array.from(document.querySelectorAll('script')).find(
                    (script) => script.src && script.src.includes('/vendor/cropperjs/cropper.min.js'),
                )
                if (existing) existing.remove()
                const script = document.createElement('script')
                script.src = '/vendor/cropperjs/cropper.min.js'
                const fail = () => {
                    script.remove()
                    cropperScriptPromise = null
                    reject(new Error('Profile image editor could not load. Refresh and try again.'))
                }
                script.addEventListener(
                    'load',
                    () => {
                        if (typeof globalThis.Cropper === 'undefined') {
                            fail()
                            return
                        }
                        cropperScriptPromise = null
                        resolve()
                    },
                    {once: true},
                )
                script.addEventListener('error', fail, {once: true})
                document.head.append(script)
            })
        }

        await cropperScriptPromise
        if (typeof globalThis.Cropper === 'undefined') {
            throw new Error('Profile image editor could not load. Refresh and try again.')
        }
    }

    async function createPreviewObjectUrl(file) {
        const bytes = await file.arrayBuffer()
        return URL.createObjectURL(new Blob([bytes], {type: file.type || 'application/octet-stream'}))
    }

    async function loadCharacterProfileForCropping(file) {
        if (!file || !file.type.startsWith('image/')) throw new Error('Choose an image file.')
        const generation = profileCropGeneration
        await ensureCropperReady()
        if (disposed || generation !== profileCropGeneration) return
        if (characterProfileCropperInstance) characterProfileCropperInstance.destroy()
        if (characterProfileObjectUrl) URL.revokeObjectURL(characterProfileObjectUrl)
        const objectUrl = await createPreviewObjectUrl(file)
        if (disposed || generation !== profileCropGeneration) {
            URL.revokeObjectURL(objectUrl)
            return
        }
        characterProfileObjectUrl = objectUrl
        characterProfileCropImage.src = characterProfileObjectUrl
        characterProfileCropper.classList.remove('hidden')
        const cropper = createProfileCropper(characterProfileCropImage)
        characterProfileCropperInstance = cropper
        await initializeProfileCropper(cropper)
        if (disposed || generation !== profileCropGeneration) {
            if (characterProfileCropperInstance === cropper) {
                cropper.destroy()
                characterProfileCropperInstance = null
            }
            return
        }
    }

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
        profileCropGeneration += 1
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

    function normalizeTagName(name) {
        return name.trim().replace(/\s+/g, ' ').slice(0, 32)
    }

    function getActiveLayout() {
        const layout = tagLayouts.get(activeTagId) || Array.from(tagLayouts.values())[0]
        ensureLayoutRows(layout)
        return layout
    }

    function ensureLayoutRows(layout) {
        if (!layout) return
        if (!Array.isArray(layout.rows)) layout.rows = []
        if (layout.rows.length === 0) layout.rows.push(createEmptyGalleryRow())
        normalizeLayoutForceFullWidth(layout)
    }

    function getUsedMediaIds(tagId) {
        const layout = tagLayouts.get(tagId)
        return new Set(layout && Array.isArray(layout.rows) ? layout.rows.flatMap((row) => row.mediaIds) : [])
    }

    function getActiveUsedMediaIds() {
        return getUsedMediaIds(activeTagId)
    }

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

    function mediaUsageText(tabCount) {
        if (tabCount === 0) return 'not used'
        return 'Used on ' + tabCount + ' ' + (tabCount === 1 ? 'tab' : 'tabs')
    }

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

    function mediaDisplayUrl(media) {
        return media.nsfwPreviewImageUrl || media.nsfwImageUrl || media.sfwPreviewImageUrl || media.sfwImageUrl || ''
    }

    function mediaDisplayDimensions(media) {
        const candidates = [
            [media.nsfwPreviewImageUrl, media.nsfwPreviewWidth, media.nsfwPreviewHeight],
            [media.nsfwImageUrl, media.nsfwWidth, media.nsfwHeight],
            [media.sfwPreviewImageUrl, media.sfwPreviewWidth, media.sfwPreviewHeight],
            [media.sfwImageUrl, media.sfwWidth, media.sfwHeight],
        ]
        const match = candidates.find(([url, width, height]) => url && Number(width) > 0 && Number(height) > 0)
        return {
            width: Number(match ? match[1] : 1) || 1,
            height: Number(match ? match[2] : 1) || 1,
        }
    }

    function mediaSfwDisplayUrl(media) {
        return media.sfwPreviewImageUrl || media.sfwImageUrl || ''
    }

    function mediaNsfwDisplayUrl(media) {
        return media.nsfwPreviewImageUrl || media.nsfwImageUrl || ''
    }

    function mediaAlt(media) {
        return media.nsfwArtist || media.sfwArtist || 'Character media'
    }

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

        thumb.append(image, editButton, removeButton, createImageRatingBadge(media))
        const usage = document.createElement('div')
        usage.className =
            'mt-1 rounded px-1.5 py-1 text-center text-[0.65rem] font-bold leading-tight ' +
            (tabUsageCount > 0 ? 'bg-success text-success-content' : 'bg-warning text-warning-content')
        usage.textContent = mediaUsageText(tabUsageCount)
        item.append(thumb, usage)
        return item
    }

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

        item.append(image, removeButton, createImageRatingBadge(media))
        return item
    }

    function renderMediaPool() {
        const usedInActiveTab = getActiveUsedMediaIds()
        const usageCounts = getMediaUsageCounts()
        mediaPool.replaceChildren()
        mediaLibrary.forEach((media) => {
            mediaPool.append(createPoolMediaThumb(media, usedInActiveTab.has(media.id), usageCounts.get(media.id) || 0))
        })
        mediaCount.textContent = mediaLibrary.size + ' media'
    }

    function replaceTagLayouts(entries) {
        tagLayouts.clear()
        entries.forEach(([id, layout]) => tagLayouts.set(id, layout))
    }

    function moveGalleryTag(tagId, direction) {
        const entries = Array.from(tagLayouts.entries())
        const fromIndex = entries.findIndex(([id]) => id === tagId)
        if (fromIndex < 0) return false
        const toIndex = fromIndex + direction
        if (toIndex < 0 || toIndex >= entries.length) return false
        const [entry] = entries.splice(fromIndex, 1)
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
            galleryTagTabs.append(tab)
        })
        const addTab = document.createElement('button')
        addTab.ariaLabel = 'Add gallery tab'
        addTab.className = 'gallery-layout-tab gallery-layout-tab-add tab'
        addTab.dataset.addGalleryTag = ''
        addTab.role = 'tab'
        addTab.type = 'button'
        addTab.textContent = '+'
        galleryTagTabs.append(addTab)
    }

    function updateActiveTabControls() {
        const tabIds = Array.from(tagLayouts.keys())
        const activeIndex = tabIds.indexOf(activeTagId)
        const hasMultipleTabs = tabIds.length > 1
        moveActiveTabLeftButton.disabled = activeIndex <= 0
        moveActiveTabRightButton.disabled = activeIndex < 0 || activeIndex >= tabIds.length - 1
        renameActiveGalleryTabButton.hidden = false
        deleteActiveGalleryTabButton.hidden = false
        deleteActiveGalleryTabButton.disabled = !hasMultipleTabs
        deleteActiveGalleryTabButton.title = hasMultipleTabs ? 'Delete tab' : 'Each character needs at least one gallery tab'
    }

    function moveActiveGalleryRow(rowIndex, direction) {
        const layout = getActiveLayout()
        const rows = layout.rows
        const targetIndex = rowIndex + direction
        if (rowIndex < 0 || targetIndex < 0 || rowIndex >= rows.length || targetIndex >= rows.length) return false
        const [row] = rows.splice(rowIndex, 1)
        rows.splice(targetIndex, 0, row)
        normalizeLayoutForceFullWidth(layout)
        return true
    }

    function insertActiveGalleryRow(rowIndex) {
        const layout = getActiveLayout()
        const rows = layout.rows
        rows.splice(Math.max(0, Math.min(rowIndex, rows.length)), 0, createEmptyGalleryRow())
        normalizeLayoutForceFullWidth(layout)
    }

    function removeActiveGalleryRow(rowIndex) {
        const layout = getActiveLayout()
        const rows = layout.rows
        if (rows.length <= 1 || rowIndex < 0 || rowIndex >= rows.length) return false
        rows.splice(rowIndex, 1)
        normalizeLayoutForceFullWidth(layout)
        return true
    }

    function removeFromActiveRow(rowIndex, mediaId) {
        const layout = getActiveLayout()
        const row = layout.rows[rowIndex]
        if (!row) return false
        row.mediaIds = row.mediaIds.filter((id) => id !== mediaId)
        normalizeLayoutForceFullWidth(layout)
        return true
    }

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
                preview.append(empty)
            } else {
                rowData.mediaIds.forEach((mediaId) => {
                    const media = mediaLibrary.get(mediaId)
                    if (media) preview.append(createRowMediaThumb(media, rowIndex))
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
            forceFullWidthLabel.append(forceFullWidthInput, forceFullWidthText)
            const moveUpButton = createRowControlButton('Move row up', 'Move Up', 'btn btn-sm btn-secondary', {moveRow: -1})
            moveUpButton.disabled = rowIndex === 0
            const moveDownButton = createRowControlButton('Move row down', 'Move Down', 'btn btn-sm btn-secondary', {moveRow: 1})
            moveDownButton.disabled = rowIndex === layout.rows.length - 1
            const addAboveButton = createRowControlButton('Add row above', '+ Above', 'btn btn-sm btn-secondary', {insertRow: rowIndex})
            const addBelowButton = createRowControlButton('Add row below', '+ Below', 'btn btn-sm btn-secondary', {insertRow: rowIndex + 1})
            const deleteButton = createRowControlButton('Delete row', 'Delete', 'btn btn-sm btn-error', {deleteRow: rowIndex})
            deleteButton.disabled = layout.rows.length === 1
            controls.append(count)
            if (rowData.mediaIds.length === 1 && rowIndex === layout.rows.length - 1) controls.append(forceFullWidthLabel)
            controls.append(moveUpButton, moveDownButton, addAboveButton, addBelowButton, deleteButton)

            shell.append(preview, controls)
            galleryRows.append(shell)
        })
    }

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
        if (saveCharacterSettingsWarning) {
            saveCharacterSettingsWarning.hidden = validationErrors.length === 0
            saveCharacterSettingsWarning.textContent = validationErrors.join(' ')
        }
    }

    function renderImagePreview(preview, src, emptyText) {
        revokePreviewObjectUrl(preview, previewObjectUrls.get(preview))
        if (!src) {
            preview.className =
                'mb-3 flex aspect-video items-center justify-center overflow-hidden rounded bg-base-300 text-xs text-base-content/60'
            preview.textContent = emptyText
            return
        }
        if (src.startsWith('blob:')) previewObjectUrls.set(preview, src)
        preview.className = 'mb-3 aspect-video overflow-hidden rounded bg-base-300'
        preview.replaceChildren()
        const image = document.createElement('img')
        image.alt = emptyText
        image.className = 'h-full w-full object-cover'
        image.loading = 'lazy'
        image.src = src
        preview.append(image)
    }

    async function renderFilePreview(input, preview, emptyText) {
        const generation = (previewGenerations.get(input) || 0) + 1
        previewGenerations.set(input, generation)
        const file = input.files[0]
        if (!file || !file.type.startsWith('image/')) {
            renderImagePreview(preview, '', emptyText)
            return
        }
        const src = await createPreviewObjectUrl(file)
        if (disposed || previewGenerations.get(input) !== generation || !preview.isConnected) {
            URL.revokeObjectURL(src)
            return
        }
        renderImagePreview(preview, src, emptyText)
    }

    function clearFilePreview(input, preview, emptyText) {
        previewGenerations.set(input, (previewGenerations.get(input) || 0) + 1)
        renderImagePreview(preview, '', emptyText)
    }

    const allowedGalleryImageTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']
    const galleryImageMaxBytes = 200 * 1024 * 1024
    const galleryImageMaxPixels = 200000000
    const chunkUploadMaxAttempts = 3

    async function prepareOriginalImageFile(file) {
        if (!file) return null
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

        if (progress) progress({status: 'Finalizing', percent: 95, detail: 'Finishing upload'})
        const result = await apiFetch('/api/characters/' + encodeURIComponent(character.id) + '/media/chunked/complete', {
            method: 'POST',
            headers: {'content-type': 'application/json', 'idempotency-key': crypto.randomUUID()},
            requestLabel: 'Finalizing upload',
            body: JSON.stringify(completeBody),
        })
        if (result.job) {
            if (!disposed && progress) progress({status: 'Processing', percent: 95, detail: 'Processing image'})
            return await new Promise((resolve, reject) => {
                const trackOptions = {
                    label: 'Gallery image',
                    csrfToken,
                }
                if (!disposed) {
                    trackOptions.settleOnDetach = true
                    trackOptions.onReady = (jobResult) => {
                        if (!jobResult.media) {
                            reject(new Error('The completed upload did not include media.'))
                            return
                        }
                        addUploadedMedia(jobResult.media, progress)
                        resolve(jobResult.media)
                    }
                    trackOptions.onFailed = (error) => {
                        reject(new Error(error.message || 'Gallery image could not be processed.'))
                    }
                }
                window.myocUploadCenter?.track(result, trackOptions)
                if (disposed) {
                    reject(new Error('The editor closed before the upload finished.'))
                }
            })
        }
        if (disposed) throw new Error('The editor closed before the upload finished.')
        addUploadedMedia(result.media, progress)
        return result.media
    }

    function addUploadedMedia(media, progress) {
        mediaLibrary.set(media.id, media)
        const layout = getActiveLayout()
        let targetRow = layout.rows[layout.rows.length - 1]
        if (!targetRow || targetRow.mediaIds.length >= maxGalleryImagesPerRow) {
            targetRow = createEmptyGalleryRow()
            layout.rows.push(targetRow)
        }
        targetRow.mediaIds.push(media.id)
        normalizeLayoutForceFullWidth(layout)
        renderGallery()
        if (progress) progress({status: 'Done', percent: 100, detail: 'Upload complete'})
    }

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
                label,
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
                    const message = error && error.message ? error.message : String(error)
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

    function openEditMediaModal(mediaId) {
        const media = mediaLibrary.get(mediaId)
        if (!media) return
        editTargetMediaId = mediaId
        editImageSfwArtistInput.value = media.sfwArtist || ''
        editImageNsfwArtistInput.value = media.nsfwArtist || ''
        editRemoveSfw = false
        editRemoveNsfw = false
        renderImagePreview(editSfwPreview, mediaSfwDisplayUrl(media), 'No SFW image uploaded')
        renderImagePreview(editNsfwPreview, mediaNsfwDisplayUrl(media), 'No NSFW image uploaded')
        editImageArtistModal.showModal()
    }

    function removeMediaFromLayouts(mediaId) {
        tagLayouts.forEach((layout) => {
            ensureLayoutRows(layout)
            layout.rows.forEach((row) => {
                row.mediaIds = row.mediaIds.filter((id) => id !== mediaId)
            })
            normalizeLayoutForceFullWidth(layout)
        })
    }

    on(galleryRows, 'click', (event) => {
        const mediaItem = event.target.closest('[data-media-id]')
        const rowShell = event.target.closest('[data-gallery-row]')
        const removeImageButton = event.target.closest('[data-remove-row-image]')
        const moveRowButton = event.target.closest('[data-move-row]')
        const insertRowButton = event.target.closest('[data-insert-row]')
        const deleteRowButton = event.target.closest('[data-delete-row]')

        if (removeImageButton && mediaItem && rowShell) {
            removeFromActiveRow(Number(rowShell.dataset.galleryRow), mediaItem.dataset.mediaId)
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

    on(galleryRows, 'change', (event) => {
        const forceFullWidthInput = event.target.closest('[data-toggle-force-full-width]')
        if (!forceFullWidthInput) return
        const rowShell = forceFullWidthInput.closest('[data-gallery-row]')
        if (!rowShell) return
        const layout = getActiveLayout()
        const rowIndex = Number(rowShell.dataset.galleryRow)
        const row = layout.rows[rowIndex]
        if (!row) return
        row.forceFullWidth = forceFullWidthInput.checked === true && row.mediaIds.length === 1
        normalizeLayoutForceFullWidth(layout)
        renderGallery()
    })

    on(mediaPool, 'click', (event) => {
        const removeButton = event.target.closest('[data-remove-image]')
        const editButton = event.target.closest('[data-edit-image-artist]')
        const mediaItem = event.target.closest('[data-media-id]')
        if (!mediaItem) return
        if (removeButton) {
            pendingDeleteMediaId = mediaItem.dataset.mediaId
            deleteMediaModal.showModal()
            return
        }
        if (editButton) {
            openEditMediaModal(mediaItem.dataset.mediaId)
        }
    })

    function getDragItem(target) {
        const item = target.closest('[data-gallery-draggable]')
        return item && item.dataset.galleryDraggable === 'true' ? item : null
    }

    function createDragGhost(source, x, y) {
        const rect = source.getBoundingClientRect()
        const ghost = document.createElement('div')
        ghost.className = 'gallery-drag-ghost'
        ghost.style.width = rect.width + 'px'
        ghost.style.height = rect.height + 'px'
        ghost.style.transform = 'translate3d(' + (x - rect.width / 2) + 'px,' + (y - rect.height / 2) + 'px,0)'
        const image = source.querySelector('img')
        if (image) {
            const ghostImage = image.cloneNode()
            ghost.append(ghostImage)
        }
        document.body.append(ghost)
        return ghost
    }

    function moveDragGhost(x, y) {
        if (!dragState || !dragState.ghost) return
        dragState.ghost.style.transform =
            'translate3d(' + (x - dragState.ghost.offsetWidth / 2) + 'px,' + (y - dragState.ghost.offsetHeight / 2) + 'px,0)'
    }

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

    function rowMediaElements(dropzone) {
        return Array.from(dropzone.querySelectorAll('.gallery-row-media:not(.gallery-drag-source)'))
    }

    function getDropIndexForPoint(dropzone, x) {
        const images = rowMediaElements(dropzone)
        if (images.length === 0) return 0
        for (let index = 0; index < images.length; index += 1) {
            const rect = images[index].getBoundingClientRect()
            if (x < rect.left + rect.width / 2) return index
        }
        return images.length
    }

    function updateDropMarker(x, y) {
        if (!dragState) return
        const target = document.elementFromPoint(x, y)
        const dropzone = target ? target.closest('[data-dropzone]') : null
        document.querySelectorAll('.gallery-row-preview.drop-active').forEach((zone) => zone.classList.remove('drop-active'))
        if (!dropzone) {
            dragState.drop = null
            dragState.marker.remove()
            return
        }
        const rowIndex = Number(dropzone.dataset.rowIndex)
        const insertIndex = getDropIndexForPoint(dropzone, x)
        dragState.drop = {rowIndex, insertIndex}
        dropzone.classList.add('drop-active')
        const images = rowMediaElements(dropzone)
        const beforeImage = images[insertIndex]
        if (beforeImage) {
            dropzone.insertBefore(dragState.marker, beforeImage)
        } else if (images.length === 0 && dropzone.firstChild) {
            dropzone.insertBefore(dragState.marker, dropzone.firstChild)
        } else {
            dropzone.append(dragState.marker)
        }
    }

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
        moveDragGhost(event.clientX, event.clientY)
        updateDropMarker(event.clientX, event.clientY)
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

    function moveMediaToDrop() {
        if (!dragState || !dragState.drop) return false
        const layout = getActiveLayout()
        const targetRow = layout.rows[dragState.drop.rowIndex]
        const mediaId = dragState.mediaId
        if (!targetRow || !mediaLibrary.has(mediaId)) return false

        const sourceRow = dragState.type === 'row' ? layout.rows[dragState.rowIndex] : null
        const isSameRowMove = sourceRow === targetRow
        if (!isSameRowMove && targetRow.mediaIds.length >= maxGalleryImagesPerRow) {
            showAlert('Rows can contain at most ' + maxGalleryImagesPerRow + ' images.', false)
            return false
        }
        if (dragState.type === 'pool' && getActiveUsedMediaIds().has(mediaId)) {
            return false
        }

        if (sourceRow) {
            sourceRow.mediaIds = sourceRow.mediaIds.filter((id) => id !== mediaId)
        }
        const insertIndex = Math.max(0, Math.min(dragState.drop.insertIndex, targetRow.mediaIds.length))
        targetRow.mediaIds.splice(insertIndex, 0, mediaId)
        normalizeLayoutForceFullWidth(layout)
        return true
    }

    function beginGalleryDragCandidate(event) {
        if (event.button !== undefined && event.button !== 0) return
        if (event.target.closest('[data-edit-image-artist],[data-remove-image],[data-remove-row-image],button,a,input,textarea,select'))
            return
        const item = getDragItem(event.target)
        if (!item) return
        event.preventDefault()
        const row = item.closest('[data-gallery-row]')
        dragCandidate = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            source: item,
            type: item.dataset.gallerySource,
            mediaId: item.dataset.mediaId,
            rowIndex: row ? Number(row.dataset.galleryRow) : null,
        }
        item.setPointerCapture?.(event.pointerId)
    }

    function handleGalleryPointerMove(event) {
        if (!dragCandidate || event.pointerId !== dragCandidate.pointerId) return
        const distance = Math.hypot(event.clientX - dragCandidate.startX, event.clientY - dragCandidate.startY)
        if (!dragState && distance >= 6) startGalleryDrag(dragCandidate, event)
        if (!dragState) return
        event.preventDefault()
        moveDragGhost(event.clientX, event.clientY)
        scrollDuringGalleryDrag(event.clientY)
        updateDropMarker(event.clientX, event.clientY)
    }

    function handleGalleryPointerEnd(event) {
        if (!dragCandidate || event.pointerId !== dragCandidate.pointerId) return
        if (dragState && moveMediaToDrop()) {
            cleanupGalleryDrag()
            renderGallery()
            return
        }
        cleanupGalleryDrag()
    }

    function preventNativeGalleryDrag(event) {
        if (event.target.closest('[data-gallery-draggable]')) event.preventDefault()
    }

    on(galleryRows, 'dragstart', preventNativeGalleryDrag)
    on(mediaPool, 'dragstart', preventNativeGalleryDrag)
    on(galleryRows, 'pointerdown', beginGalleryDragCandidate)
    on(mediaPool, 'pointerdown', beginGalleryDragCandidate)
    on(window, 'pointermove', handleGalleryPointerMove, {passive: false})
    on(window, 'pointerup', handleGalleryPointerEnd)
    on(window, 'pointercancel', handleGalleryPointerEnd)

    on(galleryTagTabs, 'click', (event) => {
        const addTab = event.target.closest('[data-add-gallery-tag]')
        const tab = event.target.closest('[data-tag-id]')
        if (addTab) {
            galleryTagModal.showModal()
            galleryTagNameInput.focus()
            return
        }
        if (tab) {
            activeTagId = tab.dataset.tagId
            renderGallery()
        }
    })

    on(moveActiveTabLeftButton, 'click', () => {
        if (moveGalleryTag(activeTagId, -1)) renderGallery()
    })

    on(moveActiveTabRightButton, 'click', () => {
        if (moveGalleryTag(activeTagId, 1)) renderGallery()
    })

    on(renameActiveGalleryTabButton, 'click', () => {
        pendingRenameTagId = activeTagId
        renameGalleryTagNameInput.value = getActiveLayout().name
        renameGalleryTagModal.showModal()
        renameGalleryTagNameInput.focus()
    })

    on(deleteActiveGalleryTabButton, 'click', () => {
        if (tagLayouts.size <= 1) return
        pendingDeleteTagId = activeTagId
        deleteGalleryTagModal.showModal()
    })

    on(galleryTagForm, 'submit', (event) => {
        event.preventDefault()
        const name = normalizeTagName(galleryTagNameInput.value)
        if (!name) return
        const id = createId()
        tagLayouts.set(id, {id, name, rows: [createEmptyGalleryRow()]})
        activeTagId = id
        galleryTagModal.close()
        renderGallery()
    })

    on(renameGalleryTagForm, 'submit', (event) => {
        event.preventDefault()
        const layout = tagLayouts.get(pendingRenameTagId)
        const name = normalizeTagName(renameGalleryTagNameInput.value)
        if (layout && name) layout.name = name
        renameGalleryTagModal.close()
        renderGallery()
    })

    on(deleteGalleryTagModal, 'click', (event) => {
        if (event.target.matches('[data-cancel-delete-gallery-tag]')) {
            deleteGalleryTagModal.close()
            return
        }
        if (event.target.matches('[data-confirm-delete-gallery-tag]') && pendingDeleteTagId) {
            if (tagLayouts.size <= 1) {
                deleteGalleryTagModal.close()
                return
            }
            tagLayouts.delete(pendingDeleteTagId)
            activeTagId = Array.from(tagLayouts.keys())[0]
            deleteGalleryTagModal.close()
            renderGallery()
        }
    })

    on(deleteMediaModal, 'click', async (event) => {
        if (event.target.matches('[data-cancel-delete-media]')) {
            deleteMediaModal.close()
            return
        }
        if (event.target.matches('[data-confirm-delete-media]') && pendingDeleteMediaId) {
            try {
                await apiFetch(
                    '/api/characters/' + encodeURIComponent(character.id) + '/media/' + encodeURIComponent(pendingDeleteMediaId),
                    {method: 'DELETE'},
                )
                mediaLibrary.delete(pendingDeleteMediaId)
                removeMediaFromLayouts(pendingDeleteMediaId)
                deleteMediaModal.close()
                renderGallery()
            } catch (error) {
                showAlert(error.message, false)
            }
        }
    })

    on(uploadMediaButton, 'click', () => uploadImageModal.showModal())
    on(bulkUploadButton, 'click', () => bulkUploadModal.showModal())
    on(uploadImageSfwFileInput, 'change', () => renderFilePreview(uploadImageSfwFileInput, uploadSfwPreview, 'No SFW image selected'))
    on(uploadImageNsfwFileInput, 'change', () => renderFilePreview(uploadImageNsfwFileInput, uploadNsfwPreview, 'No NSFW image selected'))

    on(uploadImageForm, 'submit', async (event) => {
        event.preventDefault()
        const submitButton = uploadImageForm.querySelector('button[type="submit"]')
        try {
            setLoading(submitButton, true, 'Uploading...')
            await uploadMedia({
                sfwFile: uploadImageSfwFileInput.files[0],
                nsfwFile: uploadImageNsfwFileInput.files[0],
                sfwArtist: uploadImageSfwArtistInput.value,
                nsfwArtist: uploadImageNsfwArtistInput.value,
            })
            uploadImageModal.close()
            showAlert('Image uploaded. Save changes to persist gallery placement.', true)
        } catch (error) {
            showAlert(error.message, false)
        } finally {
            setLoading(submitButton, false, 'Uploading...')
        }
    })

    on(bulkUploadFileInput, 'change', async () => {
        bulkSelectionGeneration += 1
        const generation = bulkSelectionGeneration
        bulkSelectionReady = false
        revokeBulkPreviewObjectUrls()
        const files = Array.from(bulkUploadFileInput.files).filter((file) => file.type.startsWith('image/'))
        bulkUploadFiles = files
        bulkUploadList.replaceChildren()
        const submitButton = bulkUploadForm.querySelector('button[type="submit"]')
        if (submitButton) submitButton.disabled = files.length > 0
        if (files.length === 0) {
            bulkSelectionReady = true
            return
        }

        const previews = []
        for (let index = 0; index < files.length; index += 1) {
            const file = files[index]
            const item = document.createElement('div')
            item.className = 'grid gap-3 rounded border border-base-300 bg-base-200 p-3 sm:grid-cols-[4rem_1fr] sm:items-center'
            const preview = document.createElement('img')
            preview.alt = file.name
            preview.className = 'h-16 w-16 rounded object-cover'
            preview.loading = 'lazy'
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
            nsfwLabel.append(nsfwInput, nsfwText)
            controls.append(input, nsfwLabel)
            item.append(preview, controls)
            bulkUploadList.append(item)
            previews.push(preview)
        }

        const results = await Promise.allSettled(files.map((file) => createPreviewObjectUrl(file)))
        const urls = results.map((result) => (result.status === 'fulfilled' ? result.value : null))
        if (disposed || generation !== bulkSelectionGeneration) {
            for (const url of urls) {
                if (url) URL.revokeObjectURL(url)
            }
            return
        }
        for (let index = 0; index < urls.length; index += 1) {
            if (!urls[index]) continue
            bulkPreviewObjectUrls.add(urls[index])
            previews[index].src = urls[index]
        }
        bulkSelectionReady = true
        if (submitButton && bulkUploadForm.isConnected) submitButton.disabled = false
        const failed = results.find((result) => result.status === 'rejected')
        if (failed && bulkUploadForm.isConnected) {
            showAlert(failed.reason?.message || 'Could not prepare image previews.', false)
        }
    })

    on(bulkUploadForm, 'submit', async (event) => {
        event.preventDefault()
        const submitButton = bulkUploadForm.querySelector('button[type="submit"]')
        let activeIndex = -1
        try {
            if (bulkUploadFiles.length === 0) throw new Error('Choose at least one image file.')
            if (!bulkSelectionReady) throw new Error('Wait for image previews to finish loading.')
            setLoading(submitButton, true, 'Uploading...')
            openBulkUploadProgress(bulkUploadFiles)
            for (let index = 0; index < bulkUploadFiles.length; index += 1) {
                activeIndex = index
                const artistInput = bulkUploadList.querySelector('[data-bulk-artist-input="' + index + '"]')
                const nsfwInput = bulkUploadList.querySelector('[data-bulk-nsfw-input="' + index + '"]')
                const isNsfw = Boolean(nsfwInput && nsfwInput.checked)
                setBulkUploadProgress(
                    'Uploading ' + (index + 1) + ' of ' + bulkUploadFiles.length + ' images',
                    (index / bulkUploadFiles.length) * 100,
                    bulkUploadFiles[index].name,
                    false,
                    false,
                )
                await uploadMedia(
                    {
                        sfwFile: isNsfw ? null : bulkUploadFiles[index],
                        nsfwFile: isNsfw ? bulkUploadFiles[index] : null,
                        sfwArtist: isNsfw ? '' : artistInput ? artistInput.value : '',
                        nsfwArtist: isNsfw ? (artistInput ? artistInput.value : '') : '',
                    },
                    (state) => {
                        const imageProgress = Math.max(0, Math.min(100, state.percent || 0))
                        const totalProgress = ((index + imageProgress / 100) / bulkUploadFiles.length) * 100
                        setBulkUploadProgress(
                            state.status + ' image ' + (index + 1) + ' of ' + bulkUploadFiles.length,
                            totalProgress,
                            bulkUploadFiles[index].name + ' - ' + (state.detail || Math.round(imageProgress) + '%'),
                            false,
                            false,
                        )
                    },
                )
            }
            setBulkUploadProgress('Uploaded ' + bulkUploadFiles.length + ' images', 100, 'Bulk upload complete', false, true)
            bulkUploadModal.close()
            showAlert('Bulk upload complete. Save changes to persist gallery placement.', true)
        } catch (error) {
            const errorMessage = error && error.message ? error.message : 'Upload failed'
            if (activeIndex >= 0) {
                const activeFile = bulkUploadFiles[activeIndex]
                setBulkUploadProgress(
                    'Bulk upload stopped at image ' + (activeIndex + 1) + ' of ' + bulkUploadFiles.length,
                    ((activeIndex + 1) / Math.max(bulkUploadFiles.length, 1)) * 100,
                    formatBulkUploadErrorDetail(activeFile, error),
                    true,
                    true,
                )
            }
            showAlert(errorMessage, false)
        } finally {
            setLoading(submitButton, false, 'Uploading...')
        }
    })

    on(editImageSfwFileInput, 'change', () => renderFilePreview(editImageSfwFileInput, editSfwPreview, 'No SFW image uploaded'))
    on(editImageNsfwFileInput, 'change', () => renderFilePreview(editImageNsfwFileInput, editNsfwPreview, 'No NSFW image uploaded'))

    on(bulkUploadProgressCloseButton, 'click', () => {
        bulkUploadProgressModal.close()
    })

    on(editImageArtistForm, 'submit', async (event) => {
        event.preventDefault()
        const submitButton = editImageArtistForm.querySelector('button[type="submit"]')
        try {
            setLoading(submitButton, true, 'Saving...')
            const [sfwImage, nsfwImage] = await Promise.all([
                editImageSfwFileInput.files[0] ? prepareOriginalImageFile(editImageSfwFileInput.files[0]) : null,
                editImageNsfwFileInput.files[0] ? prepareOriginalImageFile(editImageNsfwFileInput.files[0]) : null,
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
                          encodeURIComponent(editTargetMediaId) +
                          '/chunked/init',
                      {
                          method: 'POST',
                          headers: {'content-type': 'application/json'},
                          requestLabel: 'Starting replacement upload session',
                          body: JSON.stringify({uploads}),
                      },
                  )
                : null
            const completeBody = {
                sfwArtist: editImageSfwArtistInput.value,
                nsfwArtist: editImageNsfwArtistInput.value,
                removeSfw: editRemoveSfw,
                removeNsfw: editRemoveNsfw,
            }
            try {
                if (initResult && sfwImage) {
                    completeBody.sfwUpload = await uploadChunkedImage(editTargetMediaId, 'sfw', sfwImage, initResult.uploads.sfw)
                }
                if (initResult && nsfwImage) {
                    completeBody.nsfwUpload = await uploadChunkedImage(editTargetMediaId, 'nsfw', nsfwImage, initResult.uploads.nsfw)
                }
            } catch (error) {
                if (initResult) {
                    await abortChunkedUploads(editTargetMediaId, [
                        {rating: 'sfw', image: sfwImage, upload: initResult.uploads.sfw},
                        {rating: 'nsfw', image: nsfwImage, upload: initResult.uploads.nsfw},
                    ])
                }
                throw error
            }
            const result = await apiFetch(
                '/api/characters/' +
                    encodeURIComponent(character.id) +
                    '/media/' +
                    encodeURIComponent(editTargetMediaId) +
                    '/chunked/complete',
                {
                    method: 'POST',
                    headers: {'content-type': 'application/json'},
                    requestLabel: 'Finalizing replacement upload',
                    body: JSON.stringify(completeBody),
                },
            )
            mediaLibrary.set(result.media.id, result.media)
            editImageArtistModal.close()
            renderGallery()
        } catch (error) {
            showAlert(error.message, false)
        } finally {
            setLoading(submitButton, false, 'Saving...')
        }
    })

    on(editImageArtistModal, 'click', (event) => {
        const media = mediaLibrary.get(editTargetMediaId)
        if (!media) return
        if (event.target.matches('[data-remove-edit-sfw]')) {
            editRemoveSfw = !editRemoveSfw
            renderImagePreview(editSfwPreview, editRemoveSfw ? '' : mediaSfwDisplayUrl(media), 'SFW image will be removed')
        }
        if (event.target.matches('[data-remove-edit-nsfw]')) {
            editRemoveNsfw = !editRemoveNsfw
            renderImagePreview(editNsfwPreview, editRemoveNsfw ? '' : mediaNsfwDisplayUrl(media), 'NSFW image will be removed')
        }
    })

    document.querySelectorAll('dialog').forEach((dialog) => {
        on(dialog, 'click', (event) => {
            if (
                event.target.matches(
                    '[data-close-upload-modal],[data-close-bulk-upload-modal],[data-close-gallery-tag-modal],[data-close-rename-gallery-tag-modal],[data-close-edit-artist-modal],[data-close-delete-modal]',
                )
            ) {
                dialog.close()
            }
        })
    })

    on(characterProfileImageInput, 'change', async () => {
        resetCharacterProfileCropper()
        const file = characterProfileImageInput.files && characterProfileImageInput.files[0]
        if (!file) return
        try {
            await loadCharacterProfileForCropping(file)
        } catch (error) {
            resetCharacterProfileCropper()
            showAlert(error.message || 'Could not prepare profile image.', false)
            characterProfileImageInput.value = ''
        }
    })

    on(characterSettingsForm, 'submit', async (event) => {
        event.preventDefault()
        clearAlert()
        const validationErrors = getGalleryValidationErrors()
        if (validationErrors.length > 0) {
            renderGallery()
            showAlert(validationErrors[0], false)
            return
        }
        const name = document.getElementById('character-name').value
        const description = document.getElementById('character-description').value
        const galleryPayload = {
            tabs: Array.from(tagLayouts.values()).map((layout) => ({
                id: layout.id,
                name: layout.name,
                rows: layout.rows.map((row, rowIndex) => ({
                    id: row.id,
                    mediaIds: row.mediaIds,
                    forceFullWidth: shouldForceRowFullWidth(row, rowIndex, layout.rows.length),
                })),
            })),
        }
        const profileFile = characterProfileImageInput.files[0] || null
        try {
            setLoading(saveCharacterSettingsButton, true, 'Saving...')
            if (profileFile) {
                const croppedProfileImage = await createCroppedCharacterProfileFile()
                const profileImageFormData = new FormData()
                profileImageFormData.set('kind', 'character-profile')
                profileImageFormData.set('targetId', character.id)
                profileImageFormData.set('source', croppedProfileImage)
                const profileImageResult = await apiFetch('/api/image-uploads', {
                    method: 'POST',
                    headers: {'idempotency-key': crypto.randomUUID()},
                    body: profileImageFormData,
                })
                rememberPendingProfileUpload(profileImageResult)
                window.myocUploadCenter?.track(profileImageResult, {
                    label: character.name + ' profile image',
                    csrfToken,
                    onReady(result) {
                        clearPendingProfileUpload()
                        applyProfileImageResult(result)
                    },
                    onFailed(error) {
                        clearPendingProfileUpload()
                        if (characterSettingsForm.isConnected) {
                            showAlert(error.message || 'Profile image could not be processed.', false)
                        }
                    },
                    onSettled(job) {
                        if (job && ['ready', 'failed', 'canceled'].includes(job.state)) clearPendingProfileUpload()
                    },
                })
                characterProfileImageInput.value = ''
                resetCharacterProfileCropper()
            }
            const updatedCharacter = await apiFetch('/api/characters/' + encodeURIComponent(character.id), {
                method: 'PATCH',
                headers: {'content-type': 'application/json'},
                body: JSON.stringify({name, description}),
            })
            character.name = updatedCharacter.character.name
            character.description = updatedCharacter.character.description
            if (characterTitle.isConnected) characterTitle.textContent = character.name
            if (characterViewLink.isConnected) characterViewLink.href = characterProfileBaseUrl + encodeURIComponent(character.name)
            await apiFetch('/api/characters/' + encodeURIComponent(character.id) + '/gallery', {
                method: 'PUT',
                headers: {'content-type': 'application/json'},
                body: JSON.stringify(galleryPayload),
            })
            if (characterSettingsForm.isConnected) showAlert('Character settings saved.', true)
        } catch (error) {
            if (characterSettingsForm.isConnected) showAlert(error.message, false)
        } finally {
            if (characterSettingsForm.isConnected) setLoading(saveCharacterSettingsButton, false, 'Saving...')
        }
    })

    function updateDeleteButtonState() {
        confirmDeleteCharacterButton.disabled = !(
            deleteCharacterConfirmNameInput.value.trim().toUpperCase() === character.name.toUpperCase() &&
            deleteConfirmPermanentInput.checked &&
            deleteConfirmFinalInput.checked
        )
    }

    on(deleteCharacterButton, 'click', () => deleteCharacterModal.showModal())
    on(deleteCharacterForm, 'input', updateDeleteButtonState)
    on(deleteCharacterForm, 'change', updateDeleteButtonState)
    on(deleteCharacterForm, 'submit', async (event) => {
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
            window.location.assign('/characters')
        } catch (error) {
            showAlert(error.message, false)
            setLoading(confirmDeleteCharacterButton, false, 'Deleting...')
        }
    })

    on(uploadImageModal, 'close', () => {
        uploadImageForm.reset()
        clearFilePreview(uploadImageSfwFileInput, uploadSfwPreview, 'No SFW image selected')
        clearFilePreview(uploadImageNsfwFileInput, uploadNsfwPreview, 'No NSFW image selected')
    })
    on(bulkUploadModal, 'close', () => {
        bulkSelectionGeneration += 1
        bulkSelectionReady = false
        bulkUploadForm.reset()
        revokeBulkPreviewObjectUrls()
        bulkUploadList.replaceChildren()
        bulkUploadFiles = []
        const submitButton = bulkUploadForm.querySelector('button[type="submit"]')
        if (submitButton) submitButton.disabled = false
    })
    on(editImageArtistModal, 'close', () => {
        editImageArtistForm.reset()
        clearFilePreview(editImageSfwFileInput, editSfwPreview, 'No SFW image uploaded')
        clearFilePreview(editImageNsfwFileInput, editNsfwPreview, 'No NSFW image uploaded')
        editTargetMediaId = null
        editRemoveSfw = false
        editRemoveNsfw = false
    })
    on(galleryTagModal, 'close', () => galleryTagForm.reset())
    on(renameGalleryTagModal, 'close', () => {
        pendingRenameTagId = null
        renameGalleryTagForm.reset()
    })
    on(deleteMediaModal, 'close', () => (pendingDeleteMediaId = null))
    on(deleteGalleryTagModal, 'close', () => (pendingDeleteTagId = null))

    if (tagLayouts.size === 0) {
        const defaultTabId = createId()
        tagLayouts.set(defaultTabId, {id: defaultTabId, name: 'default', rows: [createEmptyGalleryRow()]})
        activeTagId = defaultTabId
    }

    function reconnectPendingProfileUpload() {
        const pending = readPendingProfileUpload()
        if (!pending) return
        window.myocUploadCenter?.resume(pending, {
            label: character.name + ' profile image',
            csrfToken,
            onReady(result) {
                clearPendingProfileUpload()
                applyProfileImageResult(result)
            },
            onFailed(error) {
                clearPendingProfileUpload()
                if (characterSettingsForm.isConnected) {
                    showAlert(error.message || 'Profile image could not be processed.', false)
                }
            },
            onSettled(job) {
                if (job && ['ready', 'failed', 'canceled'].includes(job.state)) clearPendingProfileUpload()
            },
        })
    }

    reconnectPendingProfileUpload()
    renderGallery()
    updateDeleteButtonState()

    return () => {
        disposed = true
        bulkSelectionGeneration += 1
        bulkSelectionReady = false
        listenerAbort.abort()
        cleanupGalleryDrag()
        resetCharacterProfileCropper()
        for (const url of previewObjectUrls.values()) URL.revokeObjectURL(url)
        previewObjectUrls.clear()
        revokeBulkPreviewObjectUrls()
    }
}
