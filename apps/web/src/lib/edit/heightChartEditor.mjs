/**
 * @typedef {{key: string, contentType: string, naturalWidth: number, naturalHeight: number, url: string}} HeightChartImage
 */
/**
 * @typedef {{version: 1, height: {meters: number}, image: HeightChartImage | null, calibration: {headYPercent: number, footYPercent: number, footIsVirtual: boolean, nameTagXPercent: number}}} HeightChart
 */
/**
 * @typedef {{id: string, userId: string, name: string, heightChart: HeightChart | null}} EditorCharacter
 */
/**
 * @typedef {{character: EditorCharacter, csrfToken: string, directUploadMaxBytes: number, uploadChunkSize: number, maxImageFileBytes: number}} HeightChartEditorData
 */
/**
 * @typedef {{top: number, left: number, right: number, bottom: number}} OpaqueBounds
 */

/**
 * @param {HeightChartEditorData} data
 * @returns {() => void}
 */
export function initHeightChartEditor(data) {
    const character = data.character
    const csrfToken = data.csrfToken
    const INCHES_PER_METER = 39.37007874015748
    const VIRTUAL_FOOT_MAX_PCT = 180
    const VIRTUAL_FOOT_START_PCT = 118
    const CHART_FRAME_PAD = 18
    const MODEL_TOP_PADDING = 25
    const ALPHA_OPAQUE_THRESHOLD = 24
    // Files at or above this size upload through the chunked endpoints. The margin keeps
    // multipart framing and the JSON field under the route's request-body cap.
    const DIRECT_UPLOAD_FILE_MAX_BYTES = data.directUploadMaxBytes
    const UPLOAD_CHUNK_SIZE = data.uploadChunkSize
    const MAX_IMAGE_FILE_BYTES = data.maxImageFileBytes

    const initialChart = character.heightChart || null
    /**
     * @type {{
     *     heightMeters: number,
     *     image: HeightChartImage | null,
     *     topPct: number,
     *     bottomPct: number,
     *     croppedFeet: boolean,
     *     nameTagXPct: number,
     *     previewSrc: string,
     *     pendingFile: File | null,
     *     objectUrl: string,
     *     editRevision: number
     * }}
     */
    const state = {
        heightMeters: initialChart ? initialChart.height.meters : 1.52,
        image: initialChart ? initialChart.image : null,
        topPct: initialChart ? initialChart.calibration.headYPercent : 5,
        bottomPct: initialChart ? initialChart.calibration.footYPercent : 95,
        croppedFeet: initialChart ? initialChart.calibration.footIsVirtual : false,
        nameTagXPct: initialChart ? initialChart.calibration.nameTagXPercent : 50,
        previewSrc: initialChart && initialChart.image ? initialChart.image.url : '',
        pendingFile: null,
        objectUrl: '',
        editRevision: 0,
    }
    /**
     * @type {{
     *     src: string,
     *     status: string,
     *     width: number,
     *     height: number,
     *     bounds: OpaqueBounds | null,
     *     error: unknown
     * }}
     */
    const alphaBounds = {
        src: '',
        status: 'idle',
        width: 0,
        height: 0,
        bounds: null,
        error: null,
    }

    const els = {
        chartPlot: /** @type {HTMLElement | null} */ (document.getElementById('height-chart-plot')),
        chartStatus: /** @type {HTMLElement | null} */ (document.getElementById('height-chart-status')),
        heightFeet: /** @type {HTMLInputElement | null} */ (document.getElementById('height-feet')),
        heightInches: /** @type {HTMLInputElement | null} */ (document.getElementById('height-inches')),
        heightMeters: /** @type {HTMLInputElement | null} */ (document.getElementById('height-meters')),
        imageInput: /** @type {HTMLInputElement | null} */ (document.getElementById('height-chart-image')),
        removeImage: /** @type {HTMLElement | null} */ (document.getElementById('remove-height-chart-image')),
        calibrationPanel: /** @type {HTMLElement | null} */ (document.getElementById('height-chart-calibration')),
        calibrationFrame: /** @type {HTMLElement | null} */ (document.getElementById('height-chart-calibration-frame')),
        saveButton: /** @type {HTMLButtonElement | null} */ (document.getElementById('save-height-chart')),
        toastRegion: /** @type {HTMLElement | null} */ (document.querySelector('[data-height-chart-toast-region]')),
    }

    // The listeners below require these elements; the page always renders them.
    const heightFeetInput = /** @type {HTMLInputElement} */ (els.heightFeet)
    const heightInchesInput = /** @type {HTMLInputElement} */ (els.heightInches)
    const heightMetersInput = /** @type {HTMLInputElement} */ (els.heightMeters)
    const imageInputEl = /** @type {HTMLInputElement} */ (els.imageInput)

    /** @type {Array<[EventTarget, string, EventListener, AddEventListenerOptions | undefined]>} */
    const listeners = []
    let disposed = false
    /**
     * @param {EventTarget} target
     * @param {string} type
     * @param {EventListener} handler
     * @param {AddEventListenerOptions} [options]
     */
    function on(target, type, handler, options) {
        target.addEventListener(type, handler, options)
        listeners.push([target, type, handler, options])
    }

    /**
     * @param {unknown} error
     * @param {string} fallback
     */
    function errorMessage(error, fallback) {
        return error instanceof Error && error.message ? error.message : fallback
    }

    /**
     * @param {number} value
     * @param {number} min
     * @param {number} max
     */
    function clamp(value, min, max) {
        return Math.min(Math.max(value, min), max)
    }

    /**
     * @param {unknown} value
     */
    function escapeHtml(value) {
        return String(value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;')
    }

    /**
     * @param {number} meters
     */
    function imperialParts(meters) {
        const inches = Math.max(1, Math.round(meters * INCHES_PER_METER))
        return {
            feet: Math.floor(inches / 12),
            inches: inches % 12,
        }
    }

    /**
     * @param {number} meters
     */
    function formatHeight(meters) {
        const inches = Math.max(0, Math.round(meters * INCHES_PER_METER))
        return Math.floor(inches / 12) + ' ft ' + (inches % 12) + ' in'
    }

    /**
     * @param {HeightChartImage} image
     */
    function measuredPixels(image) {
        return Math.max(1, ((state.bottomPct - state.topPct) / 100) * image.naturalHeight)
    }

    /**
     * @param {number} rawStep
     * @param {number[]} candidates
     */
    function niceStep(rawStep, candidates) {
        return /** @type {number} */ (candidates.find((candidate) => candidate >= rawStep) || candidates[candidates.length - 1])
    }

    /**
     * @param {number} maxMetersValue
     */
    function gridStep(maxMetersValue) {
        const maxFeet = (maxMetersValue * INCHES_PER_METER) / 12
        const stepFeet = maxFeet <= 18 ? 1 : niceStep(maxFeet / 14, [2, 5, 10, 20, 50, 100, 200, 500])

        return (stepFeet * 12) / INCHES_PER_METER
    }

    /**
     * @param {number} maxMetersValue
     */
    function gridLines(maxMetersValue) {
        const lines = []
        const stepMeters = gridStep(maxMetersValue)

        for (let meters = 0; meters <= maxMetersValue + 0.001; meters += stepMeters) {
            const feet = Math.round((meters * INCHES_PER_METER) / 12)
            lines.push({
                meters,
                label: feet + ' ft',
            })
        }

        const last = lines[lines.length - 1]
        if (last && Math.abs(last.meters - maxMetersValue) > stepMeters * 0.25) {
            lines.push({
                meters: maxMetersValue,
                label: formatHeight(maxMetersValue),
            })
        }

        return lines
    }

    /**
     * @param {Uint8Array} alpha
     * @param {number} width
     * @param {number} height
     * @returns {OpaqueBounds | null}
     */
    function findOpaqueBounds(alpha, width, height) {
        let top = height
        let left = width
        let right = -1
        let bottom = -1
        for (let index = 0; index < alpha.length; index += 1) {
            if (/** @type {number} */ (alpha[index]) <= ALPHA_OPAQUE_THRESHOLD) continue
            const y = Math.floor(index / width)
            const x = index - y * width
            top = Math.min(top, y)
            left = Math.min(left, x)
            right = Math.max(right, x)
            bottom = Math.max(bottom, y)
        }
        if (right < 0 || bottom < 0) {
            return null
        }
        return {top, left, right, bottom}
    }

    function requestChartRender() {
        document.defaultView?.requestAnimationFrame(() => {
            renderChart()
        })
    }

    /**
     * @param {unknown} [error]
     */
    function markAlphaBoundsFailed(error) {
        alphaBounds.status = 'failed'
        if (error) {
            alphaBounds.error = error
        }
        requestChartRender()
    }

    function ensureImageAlphaBounds() {
        if (alphaBounds.src === state.previewSrc && alphaBounds.status !== 'idle') return alphaBounds

        const src = state.previewSrc
        alphaBounds.src = src
        alphaBounds.status = 'loading'
        alphaBounds.width = 0
        alphaBounds.height = 0
        alphaBounds.bounds = null

        const image = new Image()
        image.onload = () => {
            if (alphaBounds.src !== src || state.previewSrc !== src || !state.image) return
            const stateImage = state.image
            const width = image.naturalWidth || stateImage.naturalWidth || 1
            const height = image.naturalHeight || stateImage.naturalHeight || 1
            const canvas = document.createElement('canvas')
            const context = canvas.getContext('2d', {willReadFrequently: true})
            if (!context) {
                markAlphaBoundsFailed()
                return
            }
            canvas.width = width
            canvas.height = height
            try {
                context.drawImage(image, 0, 0, width, height)
                const rgba = context.getImageData(0, 0, width, height).data
                const alpha = new Uint8Array(width * height)
                for (let sourceIndex = 3, targetIndex = 0; sourceIndex < rgba.length; sourceIndex += 4, targetIndex += 1) {
                    alpha[targetIndex] = /** @type {number} */ (rgba[sourceIndex])
                }
                alphaBounds.status = 'ready'
                alphaBounds.width = width
                alphaBounds.height = height
                alphaBounds.bounds = findOpaqueBounds(alpha, width, height)
                requestChartRender()
            } catch (error) {
                markAlphaBoundsFailed(error)
            }
        }
        image.onerror = () => {
            if (alphaBounds.src !== src || state.previewSrc !== src) return
            markAlphaBoundsFailed()
        }
        image.src = src
        return alphaBounds
    }

    function calibrationSpace() {
        return state.croppedFeet ? VIRTUAL_FOOT_MAX_PCT : 100
    }

    /**
     * @param {number} markerPct
     */
    function calibrationMarkerTop(markerPct) {
        return (markerPct / calibrationSpace()) * 100
    }

    /**
     * @param {string} message
     * @param {boolean} isSuccess
     */
    function showToast(message, isSuccess) {
        if (!els.toastRegion) return
        const toast = document.createElement('div')
        toast.className = 'alert shadow-lg ' + (isSuccess ? 'alert-success' : 'alert-error')
        toast.textContent = message
        const region = /** @type {HTMLElement} */ (els.toastRegion)
        region.appendChild(toast)
        window.setTimeout(() => toast.remove(), 3600)
    }

    /**
     * @param {boolean} isLoading
     */
    function setLoading(isLoading) {
        const button = /** @type {HTMLButtonElement} */ (els.saveButton)
        button.disabled = isLoading
        button.classList.toggle('loading', isLoading)
        button.textContent = isLoading ? 'Saving...' : 'Save Height Data'
    }

    /**
     * @param {number} percent
     */
    function setLoadingProgress(percent) {
        if (disposed) return
        const button = /** @type {HTMLButtonElement} */ (els.saveButton)
        button.textContent = 'Uploading ' + percent + '%'
    }

    function syncHeightInputs() {
        const parts = imperialParts(state.heightMeters)
        heightFeetInput.value = String(parts.feet)
        heightInchesInput.value = String(parts.inches)
        heightMetersInput.value = state.heightMeters.toFixed(2)
    }

    /**
     * @param {string} marker
     * @param {number} valuePct
     */
    function setCalibration(marker, valuePct) {
        state.editRevision += 1
        if (marker === 'top') {
            state.topPct = clamp(valuePct, 0, Math.min(100, state.bottomPct - 2))
        } else {
            const maxFoot = state.croppedFeet ? VIRTUAL_FOOT_MAX_PCT : 100
            state.bottomPct = clamp(valuePct, state.topPct + 2, maxFoot)
        }
    }

    /**
     * @param {number} valuePct
     */
    function setNameTagX(valuePct) {
        state.editRevision += 1
        state.nameTagXPct = clamp(valuePct, 0, 100)
    }

    /**
     * @param {number} maxMetersValue
     */
    function roundChartMaxMeters(maxMetersValue) {
        const maxFeet = (maxMetersValue * INCHES_PER_METER) / 12
        return Math.max(2, (Math.ceil(maxFeet) * 12) / INCHES_PER_METER)
    }

    /**
     * @param {HeightChartImage} image
     */
    function opaqueTopPixel(image) {
        const bounds = ensureImageAlphaBounds()
        if (bounds && bounds.status === 'ready' && bounds.bounds && bounds.height > 0) {
            return (bounds.bounds.top / bounds.height) * image.naturalHeight
        }
        if (bounds && bounds.status === 'failed') {
            return 0
        }
        return (state.topPct / 100) * image.naturalHeight
    }

    /**
     * @param {HeightChartImage} image
     */
    function effectiveOpaqueTopMeters(image) {
        const footPixel = (state.bottomPct / 100) * image.naturalHeight
        const topPixel = Math.min(opaqueTopPixel(image), footPixel)
        return Math.max(state.heightMeters, ((footPixel - topPixel) * state.heightMeters) / measuredPixels(image))
    }

    /**
     * @param {number} topMeters
     * @param {number} plotHeight
     * @param {number} chartHeight
     */
    function chartMaxForTopPadding(topMeters, plotHeight, chartHeight) {
        const availableHeight = Math.max(1, chartHeight - CHART_FRAME_PAD - MODEL_TOP_PADDING)
        return (topMeters * plotHeight) / availableHeight
    }

    /**
     * @param {number} plotHeight
     * @param {number} chartHeight
     * @param {HeightChartImage} image
     */
    function maxMeters(plotHeight, chartHeight, image) {
        const topRequiredMax = chartMaxForTopPadding(effectiveOpaqueTopMeters(image), plotHeight, chartHeight)
        return roundChartMaxMeters(Math.max(state.heightMeters, topRequiredMax))
    }

    function renderChart() {
        const chartPlot = els.chartPlot
        if (!chartPlot) return

        if (!state.image || !state.previewSrc) {
            chartPlot.innerHTML = '<div class="height-chart-empty">No height data</div>'
            if (els.chartStatus) els.chartStatus.textContent = 'No height data'
            if (els.calibrationPanel) els.calibrationPanel.classList.add('hidden')
            return
        }

        if (els.calibrationPanel) els.calibrationPanel.classList.remove('hidden')

        const image = state.image
        const chartHeight = Math.max(120 + CHART_FRAME_PAD * 2, chartPlot.clientHeight || 620)
        const plotHeight = Math.max(120, chartHeight - CHART_FRAME_PAD * 2)
        const chartMax = maxMeters(plotHeight, chartHeight, image)
        const pxPerMeter = plotHeight / chartMax
        const scale = (state.heightMeters * pxPerMeter) / measuredPixels(image)
        const imageWidth = Math.max(24, image.naturalWidth * scale)
        const imageHeight = Math.max(24, image.naturalHeight * scale)
        const imageBottomOffset = ((state.bottomPct / 100) * image.naturalHeight - image.naturalHeight) * scale
        const virtualFootGap = Math.max(0, imageBottomOffset)
        const lines = gridLines(chartMax).map(
            (line) =>
                '<div class="height-chart-grid-line" style="bottom:' +
                (CHART_FRAME_PAD + line.meters * pxPerMeter) +
                'px"><span>' +
                line.label +
                '</span></div>',
        )

        const gap =
            virtualFootGap > 0
                ? '<div class="height-chart-virtual-foot" style="height:' + (virtualFootGap + imageHeight / 2) + 'px"></div>'
                : ''

        chartPlot.innerHTML =
            lines.join('') +
            [
                '<div class="height-chart-character" style="bottom:' + CHART_FRAME_PAD + 'px;width:' + imageWidth + 'px">',
                gap,
                '<img alt="' +
                    escapeHtml(character.name) +
                    '" src="' +
                    escapeHtml(state.previewSrc) +
                    '" style="width:' +
                    imageWidth +
                    'px;height:' +
                    imageHeight +
                    'px;bottom:' +
                    imageBottomOffset +
                    'px">',
                '</div>',
            ].join('')
        if (els.chartStatus) els.chartStatus.textContent = character.name + ' / ' + formatHeight(state.heightMeters)
    }

    function renderCalibration() {
        const calibrationFrame = els.calibrationFrame
        if (!state.image || !state.previewSrc || !calibrationFrame) return

        const space = calibrationSpace()
        const imageHeight = 10000 / space
        const top = calibrationMarkerTop(state.topPct)
        const bottom = calibrationMarkerTop(state.bottomPct)
        const guideHeight = ((state.bottomPct - state.topPct) / space) * 100
        const footLabel = state.croppedFeet ? 'Virtual foot' : 'Foot'

        calibrationFrame.classList.toggle('is-cropped', state.croppedFeet)
        calibrationFrame.innerHTML = [
            '<div class="height-chart-calibration-stage" style="--cal-image-height:' +
                imageHeight +
                '%;--cal-top-pos:' +
                top +
                '%;--cal-guide-height:' +
                guideHeight +
                '%">',
            '<div class="height-chart-calibration-extension"></div>',
            '<div class="height-chart-body-guide" aria-hidden="true"><img alt="" src="/assets/Human_outline_generic.svg"></div>',
            '<img alt="' +
                escapeHtml(character.name) +
                ' calibration" class="height-chart-calibration-image" src="' +
                escapeHtml(state.previewSrc) +
                '" style="display:block;height:' +
                imageHeight +
                '%;left:' +
                (state.croppedFeet ? 38 : 50) +
                '%;max-width:' +
                (state.croppedFeet ? 58 : 100) +
                '%;object-fit:contain;position:absolute;top:0;transform:translateX(-50%);width:auto;z-index:1">',
            '<div class="height-chart-cal-line" data-marker="top" style="top:' +
                top +
                '%"><span>Head</span><b aria-hidden="true"></b></div>',
            '<div class="height-chart-cal-line" data-marker="bottom" style="top:' +
                bottom +
                '%"><span>' +
                footLabel +
                '</span><b aria-hidden="true"></b></div>',
            '<div class="height-chart-name-tag-line" data-marker="nametag"><span>Nametag</span><b aria-hidden="true"></b></div>',
            '</div>',
        ].join('')

        updateCalibrationUi()
        const image = /** @type {HTMLImageElement | null} */ (calibrationFrame.querySelector('.height-chart-calibration-image'))
        if (image && !image.complete) {
            image.addEventListener('load', updateCalibrationUi, {once: true})
        }
    }

    function updateCalibrationUi() {
        const calibrationFrame = els.calibrationFrame
        if (!state.image || !calibrationFrame) return

        const space = calibrationSpace()
        const imageHeight = 10000 / space
        const top = calibrationMarkerTop(state.topPct)
        const bottom = calibrationMarkerTop(state.bottomPct)
        const guideHeight = ((state.bottomPct - state.topPct) / space) * 100
        const footLabel = state.croppedFeet ? 'Virtual foot' : 'Foot'
        const stage = /** @type {HTMLElement | null} */ (calibrationFrame.querySelector('.height-chart-calibration-stage'))
        const image = /** @type {HTMLImageElement | null} */ (calibrationFrame.querySelector('.height-chart-calibration-image'))
        const topLine = /** @type {HTMLElement | null} */ (calibrationFrame.querySelector('[data-marker="top"]'))
        const bottomLine = /** @type {HTMLElement | null} */ (calibrationFrame.querySelector('[data-marker="bottom"]'))
        const nameTagLine = /** @type {HTMLElement | null} */ (calibrationFrame.querySelector('[data-marker="nametag"]'))

        calibrationFrame.classList.toggle('is-cropped', state.croppedFeet)
        if (stage) {
            stage.style.setProperty('--cal-image-height', imageHeight + '%')
            stage.style.setProperty('--cal-top-pos', top + '%')
            stage.style.setProperty('--cal-guide-height', guideHeight + '%')
        }
        if (image) {
            image.style.height = imageHeight + '%'
            image.style.left = (state.croppedFeet ? 38 : 50) + '%'
            image.style.maxWidth = (state.croppedFeet ? 58 : 100) + '%'
            image.style.display = 'block'
            image.style.zIndex = '1'
        }
        if (topLine) {
            topLine.style.top = top + '%'
        }
        if (bottomLine) {
            bottomLine.style.top = bottom + '%'
            const label = /** @type {HTMLElement | null} */ (bottomLine.querySelector('span'))
            if (label) label.textContent = footLabel
        }
        if (nameTagLine) {
            const frameRect = calibrationFrame.getBoundingClientRect()
            const imageRect = image ? image.getBoundingClientRect() : null
            const visibleTop = imageRect && imageRect.height > 0 ? clamp(imageRect.top - frameRect.top, 0, frameRect.height) : 0
            const visibleBottom =
                imageRect && imageRect.height > 0 ? clamp(imageRect.bottom - frameRect.top, 0, frameRect.height) : frameRect.height
            const left =
                imageRect && imageRect.width > 0
                    ? imageRect.left - frameRect.left + (state.nameTagXPct / 100) * imageRect.width
                    : (state.nameTagXPct / 100) * frameRect.width
            nameTagLine.style.left = clamp(left, 0, frameRect.width) + 'px'
            nameTagLine.style.top = visibleTop + 'px'
            nameTagLine.style.height = Math.max(0, visibleBottom - visibleTop) + 'px'
        }
        const headValue = /** @type {HTMLElement} */ (document.getElementById('head-marker-value'))
        const footLabelElement = /** @type {HTMLElement} */ (document.getElementById('foot-marker-label'))
        const footValue = /** @type {HTMLElement} */ (document.getElementById('foot-marker-value'))
        const nametagValue = /** @type {HTMLElement} */ (document.getElementById('nametag-marker-value'))
        const headMarker = /** @type {HTMLInputElement} */ (document.getElementById('head-marker'))
        const footRange = /** @type {HTMLInputElement} */ (document.getElementById('foot-marker'))
        const nametagMarker = /** @type {HTMLInputElement} */ (document.getElementById('nametag-marker'))
        headValue.textContent = Math.round(state.topPct) + '%'
        footLabelElement.textContent = footLabel
        footValue.textContent = Math.round(state.bottomPct) + '%'
        nametagValue.textContent = Math.round(state.nameTagXPct) + '%'
        headMarker.value = String(state.topPct)
        footRange.max = String(state.croppedFeet ? VIRTUAL_FOOT_MAX_PCT : 100)
        footRange.value = String(state.bottomPct)
        nametagMarker.value = String(state.nameTagXPct)
    }

    function renderAll() {
        syncHeightInputs()
        renderChart()
        renderCalibration()
    }

    /**
     * @param {File | null | undefined} file
     */
    async function loadImageFile(file) {
        if (!file || !file.type.startsWith('image/')) {
            throw new Error('Choose an image file.')
        }

        if (file.size > MAX_IMAGE_FILE_BYTES) {
            throw new Error('Height chart image must be 200 MB or smaller.')
        }

        if (state.objectUrl) URL.revokeObjectURL(state.objectUrl)
        state.objectUrl = URL.createObjectURL(file)

        const dimensions = await /** @type {Promise<{width: number, height: number}>} */ (
            new Promise((resolve, reject) => {
                const image = new Image()
                image.onload = () => resolve({width: image.naturalWidth || 1, height: image.naturalHeight || 1})
                image.onerror = () => reject(new Error('Could not read image dimensions.'))
                image.src = state.objectUrl
            })
        )

        state.pendingFile = file
        state.previewSrc = state.objectUrl
        state.image = {
            key: '',
            contentType: file.type,
            naturalWidth: dimensions.width,
            naturalHeight: dimensions.height,
            url: state.objectUrl,
        }
        state.topPct = 5
        state.bottomPct = state.croppedFeet ? VIRTUAL_FOOT_START_PCT : 95
        state.nameTagXPct = 50
        state.editRevision += 1
    }

    /**
     * @param {Response} response
     * @param {string} fallback
     */
    async function readApiError(response, fallback) {
        try {
            const body = await response.json()
            return body.error || fallback
        } catch {
            return fallback
        }
    }

    /**
     * @param {{imageKey: string, uploadId: string, contentType: string}} upload
     */
    function stagedUploadUrl(upload) {
        return (
            '/api/characters/' +
            encodeURIComponent(character.id) +
            '/height-chart/chunked/' +
            encodeURIComponent(upload.imageKey) +
            '/' +
            encodeURIComponent(upload.uploadId) +
            '?contentType=' +
            encodeURIComponent(upload.contentType)
        )
    }

    /**
     * @param {File} file
     */
    async function uploadStagedHeightChartImage(file) {
        const contentType = file.type
        const basePath = '/api/characters/' + encodeURIComponent(character.id) + '/height-chart/chunked'
        const initResponse = await fetch(basePath + '/init', {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                'x-csrf-token': csrfToken,
            },
            body: JSON.stringify({contentType}),
        })
        if (!initResponse.ok) throw new Error(await readApiError(initResponse, 'Could not start the image upload.'))
        const upload = (await initResponse.json()).upload
        const chunkSize = upload.chunkSize || UPLOAD_CHUNK_SIZE
        /** @type {unknown[]} */
        const parts = []
        try {
            let offset = 0
            let partNumber = 1
            while (offset < file.size) {
                const chunk = file.slice(offset, Math.min(offset + chunkSize, file.size), contentType)
                const partResponse = await fetch(
                    basePath +
                        '/' +
                        encodeURIComponent(upload.imageKey) +
                        '/' +
                        encodeURIComponent(upload.uploadId) +
                        '/' +
                        partNumber +
                        '?contentType=' +
                        encodeURIComponent(upload.contentType),
                    {
                        method: 'PUT',
                        headers: {
                            'x-csrf-token': csrfToken,
                        },
                        body: chunk,
                    },
                )
                if (!partResponse.ok) throw new Error(await readApiError(partResponse, 'Could not upload image data.'))
                parts.push(await partResponse.json())
                offset += chunk.size
                partNumber += 1
                setLoadingProgress(Math.round((offset / file.size) * 100))
            }
        } catch (error) {
            try {
                await fetch(stagedUploadUrl(upload), {
                    method: 'DELETE',
                    headers: {
                        'x-csrf-token': csrfToken,
                    },
                })
            } catch {}
            throw error
        }
        return {
            uploadId: upload.uploadId,
            imageKey: upload.imageKey,
            contentType: upload.contentType,
            parts,
        }
    }

    async function apiSave() {
        const payload = {
            version: 1,
            height: {
                meters: state.heightMeters,
            },
            image: state.image && !state.pendingFile && state.image.key ? {key: state.image.key} : null,
            calibration: {
                headYPercent: state.topPct,
                footYPercent: state.bottomPct,
                footIsVirtual: state.croppedFeet,
                nameTagXPercent: state.nameTagXPct,
            },
        }
        const form = new FormData()
        form.set('heightChartJson', JSON.stringify(payload))
        if (state.pendingFile) {
            if (state.pendingFile.size > DIRECT_UPLOAD_FILE_MAX_BYTES) {
                const staged = await uploadStagedHeightChartImage(state.pendingFile)
                // A replacement editor for the same character may have saved while
                // this upload was in flight. Drop the stale write and release the
                // staged parts so they do not wait on bucket lifecycle cleanup.
                if (disposed) {
                    try {
                        await fetch(stagedUploadUrl(staged), {
                            method: 'DELETE',
                            headers: {
                                'x-csrf-token': csrfToken,
                            },
                        })
                    } catch {}
                    throw new Error('Height chart save was superseded.')
                }
                form.set('heightChartImageUpload', JSON.stringify(staged))
            } else {
                form.set('heightChartImage', state.pendingFile)
            }
        }

        const response = await fetch('/api/characters/' + encodeURIComponent(character.id) + '/height-chart', {
            method: 'PUT',
            headers: {
                'x-csrf-token': csrfToken,
            },
            body: form,
        })

        if (!response.ok) {
            let message = 'Could not save height data.'
            try {
                const body = await response.json()
                message = body.error || message
            } catch {}
            throw new Error(message)
        }

        return await response.json()
    }

    on(/** @type {EventTarget} */ (heightFeetInput), 'input', () => {
        const feet = Number(heightFeetInput.value || 0)
        const inches = Number(heightInchesInput.value || 0)
        state.heightMeters = Math.max(1, Math.round(feet * 12 + inches)) / INCHES_PER_METER
        state.editRevision += 1
        heightMetersInput.value = state.heightMeters.toFixed(2)
        renderChart()
        renderCalibration()
    })

    on(/** @type {EventTarget} */ (heightInchesInput), 'input', () => {
        const feet = Number(heightFeetInput.value || 0)
        const inches = Number(heightInchesInput.value || 0)
        state.heightMeters = Math.max(1, Math.round(feet * 12 + inches)) / INCHES_PER_METER
        state.editRevision += 1
        heightMetersInput.value = state.heightMeters.toFixed(2)
        renderChart()
        renderCalibration()
    })

    on(/** @type {EventTarget} */ (heightMetersInput), 'input', () => {
        state.heightMeters = Math.max(0.01, Number(heightMetersInput.value || 0))
        state.editRevision += 1
        const parts = imperialParts(state.heightMeters)
        heightFeetInput.value = String(parts.feet)
        heightInchesInput.value = String(parts.inches)
        renderChart()
        renderCalibration()
    })

    on(/** @type {EventTarget} */ (imageInputEl), 'change', async () => {
        const files = imageInputEl.files
        const file = files && files[0]
        if (!file) return
        try {
            await loadImageFile(file)
            renderAll()
        } catch (error) {
            showToast(errorMessage(error, 'Could not load image.'), false)
            imageInputEl.value = ''
        }
    })

    on(/** @type {EventTarget} */ (els.removeImage), 'click', () => {
        if (state.objectUrl) URL.revokeObjectURL(state.objectUrl)
        state.image = null
        state.previewSrc = ''
        state.pendingFile = null
        state.objectUrl = ''
        state.editRevision += 1
        imageInputEl.value = ''
        renderAll()
    })

    on(document, 'input', (event) => {
        const target = /** @type {EventTarget | null} */ (event.target)
        const browser = document.defaultView
        if (!browser || !(target instanceof browser.HTMLInputElement)) return
        if (target.matches('[data-height-marker]')) {
            setCalibration(String(target.dataset.heightMarker), Number(target.value))
            renderChart()
            updateCalibrationUi()
        } else if (target.matches('[data-nametag-marker]')) {
            setNameTagX(Number(target.value))
            updateCalibrationUi()
        }
    })

    on(document, 'change', (event) => {
        const target = /** @type {EventTarget | null} */ (event.target)
        const browser = document.defaultView
        if (!browser || !(target instanceof browser.HTMLInputElement)) return
        if (target.matches('[data-cropped-feet]')) {
            state.croppedFeet = target.checked
            state.editRevision += 1
            if (state.croppedFeet) {
                state.bottomPct = Math.max(state.bottomPct, VIRTUAL_FOOT_START_PCT)
            } else {
                state.bottomPct = Math.min(state.bottomPct, 100)
            }
            renderChart()
            renderCalibration()
        }
    })

    on(document, 'pointerdown', (event) => {
        const pointerEvent = /** @type {PointerEvent} */ (event)
        const target = /** @type {EventTarget | null} */ (pointerEvent.target)
        const browser = document.defaultView
        if (!browser || !(target instanceof browser.Element)) return
        const marker = /** @type {HTMLElement | null} */ (target.closest('[data-marker]'))
        const frame = /** @type {HTMLElement | null} */ (target.closest('#height-chart-calibration-frame'))
        if (!marker || !frame || !state.image) return

        pointerEvent.preventDefault()
        const moveMarker = (/** @type {PointerEvent} */ moveEvent) => {
            if (marker.dataset.marker === 'nametag') {
                const image = frame.querySelector('.height-chart-calibration-image')
                const rect = image ? image.getBoundingClientRect() : frame.getBoundingClientRect()
                const pct = ((moveEvent.clientX - rect.left) / Math.max(1, rect.width)) * 100
                setNameTagX(pct)
            } else {
                const rect = frame.getBoundingClientRect()
                const pct = ((moveEvent.clientY - rect.top) / Math.max(1, rect.height)) * calibrationSpace()
                setCalibration(String(marker.dataset.marker), pct)
                renderChart()
            }
            updateCalibrationUi()
        }

        const stopDragging = () => {
            document.removeEventListener('pointermove', moveMarker)
            document.removeEventListener('pointerup', stopDragging)
            document.removeEventListener('pointercancel', stopDragging)
        }

        document.addEventListener('pointermove', moveMarker)
        document.addEventListener('pointerup', stopDragging)
        document.addEventListener('pointercancel', stopDragging)
        moveMarker(pointerEvent)
    })

    on(/** @type {EventTarget} */ (els.saveButton), 'click', async () => {
        const savedRevision = state.editRevision
        const savedPendingFile = state.pendingFile
        const savedObjectUrl = state.objectUrl
        try {
            setLoading(true)
            const result = await apiSave()
            if (disposed) return
            if (state.pendingFile !== savedPendingFile || state.objectUrl !== savedObjectUrl) {
                if (state.image === null && state.pendingFile === null) {
                    showToast('Height data saved. Your image removal is not saved yet. Save again to apply it.', true)
                } else {
                    showToast('Height data saved. Your newer image selection is still pending.', true)
                }
                renderAll()
                return
            }
            if (savedPendingFile) {
                state.pendingFile = null
                if (result.heightChart && result.heightChart.image) {
                    state.image = result.heightChart.image
                    state.previewSrc = result.heightChart.image.url
                    URL.revokeObjectURL(state.objectUrl)
                    state.objectUrl = ''
                } else {
                    state.image = null
                    state.previewSrc = ''
                }
            }
            showToast(
                state.editRevision === savedRevision ? 'Height data saved.' : 'Height data saved. Your newer changes are still pending.',
                true,
            )
            renderAll()
        } catch (error) {
            if (disposed) return
            showToast(errorMessage(error, 'Could not save height data.'), false)
        } finally {
            if (!disposed) setLoading(false)
        }
    })

    const view = document.defaultView
    if (view) {
        on(view, 'resize', () => {
            renderChart()
            updateCalibrationUi()
        })
    }

    renderAll()
    // A previous controller can be disposed mid-save, and its guarded finally
    // leaves reused controls disabled. A fresh editor starts enabled.
    setLoading(false)

    return function dispose() {
        disposed = true
        for (const [target, type, handler, options] of listeners) {
            target.removeEventListener(type, handler, options)
        }
        listeners.length = 0
        if (state.objectUrl) {
            URL.revokeObjectURL(state.objectUrl)
            state.objectUrl = ''
        }
    }
}
