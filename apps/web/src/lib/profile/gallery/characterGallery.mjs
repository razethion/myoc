// @ts-nocheck -- client gallery controller migrated from the Hono view
import {clearGalleryBindings} from './galleryBindings.mjs'

const galleryDisposalCloseEvents = new WeakSet()

export function initCharacterGallery(options) {
    const defaultTabName = options.defaultTabName
    const allowNsfwToggle = options.allowNsfwToggle
    const persistNsfwTogglePreference = options.persistNsfwTogglePreference
    const guestNsfwStorageKey = 'myoc:guest-display-nsfw-media'
    const galleryListenerController = new AbortController()
    let galleryDisposed = false
    const galleryImageMaxRetries = 3
    const galleryOriginalMaxRetries = 3
    const galleryOriginalIdleTimeout = 30000
    let galleryLightboxViewer = null
    let galleryLightboxColorPicking = false
    let galleryColorSampleImage = null
    let galleryColorSampleLoader = null
    let galleryColorSampleSrc = ''
    let galleryCurrentLightboxBookmarkId = ''
    let galleryLightboxObjectUrl = ''
    let galleryLightboxObjectUrlOwner = null
    let galleryLightboxRequestId = 0
    let galleryOriginalActionSequence = 0
    let galleryActiveOriginalActionId = 0
    let gallerySuppressNextCloseBookmarkReset = false
    let galleryContextMenuImage = null
    let galleryContextMenuLongPressTimer = 0
    const galleryOriginalRequests = new Set()
    function addGalleryEventListener(target, type, listener, options) {
        if (!target) return
        const listenerOptions = typeof options === 'boolean' ? {capture: options} : {...(options || {})}
        target.addEventListener(type, listener, {...listenerOptions, signal: galleryListenerController.signal})
    }

    const galleryColorSampleCanvas = document.createElement('canvas')
    galleryColorSampleCanvas.width = 1
    galleryColorSampleCanvas.height = 1

    function openLightbox(image, original, options = {}) {
        if (galleryDisposed || !original?.src) return
        const actionId = options.originalActionId || 0
        const isCurrentAction = () => !galleryDisposed && (!actionId || isGalleryOriginalActionActive(actionId))
        const objectUrlOwner = original.objectUrlOwner
        const lightbox = document.getElementById('gallery-lightbox')
        const lightboxTitle = document.getElementById('lightbox-title')
        const lightboxCredit = document.getElementById('lightbox-credit')
        const downloadLink = document.getElementById('lightbox-download')
        const src = original.src
        const downloadSrc = original.sourceUrl || original.src
        const title = image.dataset.title || 'Unknown artist'
        const dimensions = getGalleryImageDimensions(image)
        const width = Number(original.width || dimensions.width)
        const height = Number(original.height || dimensions.height)
        const bookmarkId = image.dataset.bookmarkId || mediaBookmarkIdFromUrl(downloadSrc)

        if (!lightbox || !src) {
            objectUrlOwner?.releaseObjectUrl()
            return
        }

        const requestId = ++galleryLightboxRequestId
        galleryCurrentLightboxBookmarkId = bookmarkId
        lightbox.dataset.bookmarkId = bookmarkId
        lightboxTitle.textContent = 'Image viewer'
        lightboxCredit.textContent = title
        downloadLink.href = downloadSrc
        downloadLink.download = sanitizeDownloadName(title, downloadSrc)
        resetLightboxColorState()
        if (!options.restoreBookmark) {
            updateGalleryBookmarkHash({image: bookmarkId, zoom: null, x: null, y: null}, {mode: 'push'})
        }
        if (!lightbox.open) {
            lightbox.showModal()
        }
        if (galleryLightboxObjectUrl && galleryLightboxObjectUrl !== src) {
            releaseGalleryLightboxObjectUrl()
        }
        if (galleryLightboxObjectUrl === src) {
            objectUrlOwner?.releaseObjectUrl()
        } else {
            galleryLightboxObjectUrl = original.objectUrl || ''
            galleryLightboxObjectUrlOwner = objectUrlOwner
        }
        if (isCurrentAction()) setGalleryFullscreenLoaderStatus('Rendering image…')
        window.requestAnimationFrame(() => {
            if (
                !isCurrentAction() ||
                requestId !== galleryLightboxRequestId ||
                !lightbox.open ||
                galleryLightboxObjectUrl !== original.objectUrl
            )
                return
            window.requestAnimationFrame(() => {
                if (
                    !isCurrentAction() ||
                    requestId !== galleryLightboxRequestId ||
                    !lightbox.open ||
                    galleryLightboxObjectUrl !== original.objectUrl
                )
                    return
                createLightboxViewer(src, width, height, downloadSrc, requestId, actionId)
            })
        })
    }

    function createLightboxViewer(src, width, height, sourceUrl = src, requestId = galleryLightboxRequestId, actionId = 0) {
        if (galleryDisposed || requestId !== galleryLightboxRequestId || (actionId && !isGalleryOriginalActionActive(actionId))) return
        closeLightboxViewer({preserveObjectUrl: true, resetBookmark: false})

        const viewerElement = document.getElementById('lightbox-viewer')
        const viewerWrap = document.getElementById('lightbox-viewer-wrap')
        if (!viewerElement || typeof window.OpenSeadragon !== 'function') {
            if (viewerWrap) viewerWrap.classList.add('viewer-unavailable')
            setLightboxColorStatus('Viewer unavailable')
            setGalleryFullscreenLoaderVisible(false)
            releaseGalleryLightboxObjectUrl()
            return
        }

        if (viewerWrap) viewerWrap.classList.remove('viewer-unavailable')
        viewerElement.innerHTML = ''
        const shouldUseHtmlOverlay = isGifImageUrl(sourceUrl)

        let viewer
        try {
            viewer = window.OpenSeadragon({
                id: 'lightbox-viewer',
                prefixUrl: '/vendor/openseadragon/images/',
                drawer: 'html',
                crossOriginPolicy: 'Anonymous',
                ajaxWithCredentials: false,
                tileSources: {
                    type: 'image',
                    url: src,
                    width,
                    height,
                    buildPyramid: false,
                    crossOriginPolicy: 'Anonymous',
                    ajaxWithCredentials: false,
                },
                showNavigator: true,
                navigatorPosition: 'BOTTOM_RIGHT',
                navigatorAutoFade: false,
                showNavigationControl: false,
                animationTime: 0.18,
                blendTime: 0,
                constrainDuringPan: true,
                imageLoaderLimit: 1,
                maxImageCacheCount: 1,
                preload: false,
                visibilityRatio: 1,
                minZoomImageRatio: 0.7,
                maxZoomPixelRatio: 8,
                gestureSettingsMouse: {
                    clickToZoom: false,
                    dblClickToZoom: true,
                    dragToPan: true,
                    scrollToZoom: true,
                },
                gestureSettingsTouch: {
                    clickToZoom: false,
                    dblClickToZoom: true,
                    dragToPan: true,
                    pinchToZoom: true,
                },
            })
        } catch {
            if (viewerWrap) viewerWrap.classList.add('viewer-unavailable')
            setLightboxColorStatus('Image unavailable')
            setGalleryFullscreenLoaderVisible(false)
            releaseGalleryLightboxObjectUrl()
            return
        }

        galleryLightboxViewer = viewer
        const isCurrentViewer = () =>
            !galleryDisposed &&
            galleryLightboxViewer === viewer &&
            requestId === galleryLightboxRequestId &&
            (!actionId || isGalleryOriginalActionActive(actionId))
        let viewerFrameDrawn = false
        const revealViewer = () => {
            if (!isCurrentViewer() || viewerFrameDrawn) return
            viewerFrameDrawn = true
            setGalleryFullscreenLoaderProgressComplete()
            window.requestAnimationFrame(() => {
                if (isCurrentViewer()) setGalleryFullscreenLoaderVisible(false)
            })
        }

        viewer.addHandler('tile-drawn', revealViewer)

        viewer.addHandler('open', () => {
            if (!isCurrentViewer()) return
            if (shouldUseHtmlOverlay) {
                addGifLightboxOverlay(viewer, src, width, height)
            }
            viewer.viewport.goHome(true)
            setGalleryFullscreenLoaderStatus('Rendering image…')
        })
        viewer.addHandler('open-failed', () => {
            if (!isCurrentViewer()) return
            if (viewerWrap) viewerWrap.classList.add('viewer-unavailable')
            setLightboxColorStatus('Image unavailable')
            setGalleryFullscreenLoaderVisible(false)
        })
        if (typeof viewer.bookmarkUrl === 'function') {
            viewer.bookmarkUrl({
                preserveHashParams: () => ({
                    tab: getActiveGalleryTabName(),
                    image: galleryCurrentLightboxBookmarkId,
                }),
                requiredHashParam: 'image',
                replaceState: (url) => updateGalleryHistory(url, 'replace'),
            })
        }

        viewerElement.dataset.imageSrc = src
        viewerElement.dataset.imageWidth = String(width)
        viewerElement.dataset.imageHeight = String(height)
        prepareLightboxColorSampler(src, shouldUseHtmlOverlay)
    }

    function isGifImageUrl(src) {
        try {
            return new URL(src, window.location.href).pathname.toLowerCase().endsWith('.gif')
        } catch {
            return /[.]gif(?:$|[?#])/i.test(String(src))
        }
    }

    function releaseGalleryLightboxObjectUrl() {
        const objectUrl = galleryLightboxObjectUrl
        const objectUrlOwner = galleryLightboxObjectUrlOwner
        galleryLightboxObjectUrl = ''
        galleryLightboxObjectUrlOwner = null
        if (objectUrlOwner?.releaseObjectUrl) {
            objectUrlOwner.releaseObjectUrl()
        } else if (objectUrl) {
            URL.revokeObjectURL(objectUrl)
        }
    }

    function addGifLightboxOverlay(viewer, src, width, height) {
        if (!viewer || typeof viewer.addOverlay !== 'function' || !window.OpenSeadragon?.Rect) return

        const image = document.createElement('img')
        image.alt = ''
        image.className = 'gallery-lightbox-gif-overlay'
        image.crossOrigin = 'anonymous'
        image.decoding = 'async'
        image.id = 'lightbox-gif'
        image.src = src

        const location = viewer.viewport.imageToViewportRectangle(new window.OpenSeadragon.Rect(0, 0, width, height))
        viewer.addOverlay({
            element: image,
            location,
        })
        image.parentElement?.style.setProperty('pointer-events', 'none')
    }

    function closeLightboxViewer(options = {}) {
        const resetBookmark = options.resetBookmark !== false
        const updateHistory = options.updateHistory !== false
        setLightboxColorPicking(false)
        const viewer = galleryLightboxViewer
        galleryLightboxViewer = null
        if (viewer) {
            try {
                viewer.close()
            } catch {}
            try {
                viewer.destroy()
            } catch {}
        }
        const viewerElement = document.getElementById('lightbox-viewer')
        if (viewerElement) {
            viewerElement.innerHTML = ''
            delete viewerElement.dataset.imageSrc
            delete viewerElement.dataset.imageWidth
            delete viewerElement.dataset.imageHeight
        }
        galleryColorSampleImage = null
        galleryColorSampleSrc = ''
        if (!options.preserveObjectUrl) releaseGalleryLightboxObjectUrl()
        if (resetBookmark) {
            galleryCurrentLightboxBookmarkId = ''
            const lightbox = document.getElementById('gallery-lightbox')
            if (lightbox) delete lightbox.dataset.bookmarkId
            if (updateHistory) {
                updateGalleryBookmarkHash({image: null, zoom: null, x: null, y: null}, {mode: options.historyMode || 'replace'})
            }
        }
    }

    function initLightboxControls() {
        const lightbox = document.getElementById('gallery-lightbox')
        const zoomInButton = document.getElementById('lightbox-zoom-in')
        const zoomOutButton = document.getElementById('lightbox-zoom-out')
        const resetButton = document.getElementById('lightbox-reset')
        const colorButton = document.getElementById('lightbox-color-picker')
        const copyColorButton = document.getElementById('lightbox-color-copy')
        const closeButton = document.getElementById('lightbox-close')
        const viewerElement = document.getElementById('lightbox-viewer')

        if (!lightbox || lightbox.dataset.controlsBound === 'true') return
        lightbox.dataset.controlsBound = 'true'

        addGalleryEventListener(zoomInButton, 'click', () => zoomLightbox(1.35))
        addGalleryEventListener(zoomOutButton, 'click', () => zoomLightbox(0.74))
        addGalleryEventListener(resetButton, 'click', () => {
            if (galleryLightboxViewer) galleryLightboxViewer.viewport.goHome()
        })
        addGalleryEventListener(colorButton, 'click', () => setLightboxColorPicking(!galleryLightboxColorPicking))
        addGalleryEventListener(copyColorButton, 'click', () => copyLightboxPickedColor())
        addGalleryEventListener(closeButton, 'click', () => lightbox.close())
        addGalleryEventListener(lightbox, 'close', (event) => {
            if (galleryDisposalCloseEvents.delete(event)) return
            galleryLightboxRequestId += 1
            const shouldUpdateHistory = !gallerySuppressNextCloseBookmarkReset
            gallerySuppressNextCloseBookmarkReset = false
            closeLightboxViewer({
                historyMode: 'push',
                resetBookmark: true,
                updateHistory: shouldUpdateHistory,
            })
            setGalleryFullscreenLoaderVisible(false)
        })

        addGalleryEventListener(
            viewerElement,
            'pointermove',
            (event) => {
                if (!galleryLightboxColorPicking) return
                event.preventDefault()
                event.stopPropagation()
                previewLightboxColor(event)
            },
            {capture: true},
        )
        addGalleryEventListener(
            viewerElement,
            'click',
            (event) => {
                if (!galleryLightboxColorPicking) return
                event.preventDefault()
                event.stopPropagation()
                pickLightboxColor(event)
            },
            {capture: true},
        )
    }

    function zoomLightbox(ratio) {
        if (!galleryLightboxViewer) return
        galleryLightboxViewer.viewport.zoomBy(ratio)
        galleryLightboxViewer.viewport.applyConstraints()
    }

    function setLightboxColorPicking(isPicking) {
        galleryLightboxColorPicking = Boolean(isPicking && galleryLightboxViewer)
        if (!galleryLightboxColorPicking) cancelLightboxColorSampler()
        const button = document.getElementById('lightbox-color-picker')
        const viewerElement = document.getElementById('lightbox-viewer')
        button?.classList.toggle('btn-active', galleryLightboxColorPicking)
        button?.setAttribute('aria-pressed', galleryLightboxColorPicking ? 'true' : 'false')
        viewerElement?.classList.toggle('is-color-picking', galleryLightboxColorPicking)

        if (galleryLightboxViewer) {
            galleryLightboxViewer.setMouseNavEnabled(!galleryLightboxColorPicking)
        }

        if (galleryLightboxColorPicking && !galleryColorSampleImage) {
            loadLightboxColorSampler()
        }
    }

    function resetLightboxColorState() {
        cancelLightboxColorSampler()
        galleryColorSampleImage = null
        galleryColorSampleSrc = ''
        setLightboxColorPicking(false)
        setLightboxColorPickerHidden(false)
        setLightboxColorPickerAvailable(true)
        setLightboxColorStatus('Pick a pixel')
        setLightboxPickedColor('')
        clearLightboxColorPreview()
    }

    function prepareLightboxColorSampler(src, isAnimated) {
        cancelLightboxColorSampler()
        galleryColorSampleImage = null
        galleryColorSampleSrc = isAnimated ? '' : src

        setLightboxColorPickerHidden(Boolean(isAnimated))
        setLightboxColorPickerAvailable(true)
        setLightboxColorStatus('Pick a pixel')
    }

    function cancelLightboxColorSampler() {
        if (!galleryColorSampleLoader) return
        galleryColorSampleLoader.onload = null
        galleryColorSampleLoader.onerror = null
        galleryColorSampleLoader.src = ''
        galleryColorSampleLoader = null
    }

    function loadLightboxColorSampler() {
        const src = galleryColorSampleSrc
        if (!src || galleryColorSampleImage || galleryColorSampleLoader) return

        const image = new Image()
        image.crossOrigin = 'anonymous'
        image.decoding = 'async'
        galleryColorSampleLoader = image
        setLightboxColorStatus('Preparing color picker')
        image.onload = () => {
            if (galleryColorSampleLoader === image) galleryColorSampleLoader = null
            if (galleryColorSampleSrc !== src) return

            try {
                const context = galleryColorSampleCanvas.getContext('2d', {willReadFrequently: true})
                context.clearRect(0, 0, 1, 1)
                context.drawImage(image, 0, 0, 1, 1, 0, 0, 1, 1)
                context.getImageData(0, 0, 1, 1)
                galleryColorSampleImage = image
                setLightboxColorStatus('Pick a pixel')
            } catch {
                galleryColorSampleImage = null
                setLightboxColorPickerAvailable(false)
                setLightboxColorStatus('Color sampling unavailable')
            }
        }
        image.onerror = () => {
            if (galleryColorSampleLoader === image) galleryColorSampleLoader = null
            if (galleryColorSampleSrc !== src) return
            galleryColorSampleImage = null
            setLightboxColorPickerAvailable(false)
            setLightboxColorStatus('Color sampling unavailable')
        }
        image.src = src
    }

    function setLightboxColorPickerHidden(isHidden) {
        const buttonWrap = document.getElementById('lightbox-color-picker-wrap')
        const footerControls = document.getElementById('lightbox-color-controls')
        if (buttonWrap) buttonWrap.hidden = Boolean(isHidden)
        if (footerControls) footerControls.hidden = Boolean(isHidden)
        if (isHidden) setLightboxColorPicking(false)
    }

    function setLightboxColorPickerAvailable(isAvailable) {
        const button = document.getElementById('lightbox-color-picker')
        if (!button) return

        button.disabled = !isAvailable
        button.setAttribute('aria-disabled', isAvailable ? 'false' : 'true')
        if (!isAvailable) {
            setLightboxColorPicking(false)
        }
    }

    function lightboxImagePointFromEvent(event) {
        if (!galleryLightboxViewer || !window.OpenSeadragon) return null
        const viewerElement = document.getElementById('lightbox-viewer')
        const tiledImage = galleryLightboxViewer.world.getItemAt(0)
        if (!viewerElement || !tiledImage) return null

        const rect = viewerElement.getBoundingClientRect()
        const viewerPoint = new window.OpenSeadragon.Point(event.clientX - rect.left, event.clientY - rect.top)
        const viewportPoint = galleryLightboxViewer.viewport.pointFromPixel(viewerPoint)
        const imagePoint = tiledImage.viewportToImageCoordinates(viewportPoint)
        const width = Number(viewerElement.dataset.imageWidth || galleryColorSampleImage?.naturalWidth || 1)
        const height = Number(viewerElement.dataset.imageHeight || galleryColorSampleImage?.naturalHeight || 1)

        if (imagePoint.x < 0 || imagePoint.y < 0 || imagePoint.x >= width || imagePoint.y >= height) {
            return null
        }

        return {
            x: Math.max(0, Math.min(width - 1, Math.floor(imagePoint.x))),
            y: Math.max(0, Math.min(height - 1, Math.floor(imagePoint.y))),
            width,
            height,
        }
    }

    function previewLightboxColor(event) {
        const point = lightboxImagePointFromEvent(event)
        if (!point || !galleryColorSampleImage) return
        drawLightboxColorPreview(point)
    }

    function pickLightboxColor(event) {
        const point = lightboxImagePointFromEvent(event)
        if (!point || !galleryColorSampleImage) {
            setLightboxColorStatus('Pick inside the image')
            return
        }

        try {
            const color = sampleLightboxColor(point.x, point.y)
            setLightboxPickedColor(color)
            drawLightboxColorPreview(point)
            setLightboxColorStatus('Color selected')
            setLightboxColorPicking(false)
        } catch {
            setLightboxColorStatus('Color sampling unavailable')
        }
    }

    function sampleLightboxColor(x, y) {
        const context = galleryColorSampleCanvas.getContext('2d', {willReadFrequently: true})
        context.clearRect(0, 0, 1, 1)
        context.drawImage(galleryColorSampleImage, x, y, 1, 1, 0, 0, 1, 1)
        const data = context.getImageData(0, 0, 1, 1).data

        return rgbToHex(data[0], data[1], data[2])
    }

    function drawLightboxColorPreview(point) {
        const preview = document.getElementById('lightbox-color-preview')
        if (!preview || !galleryColorSampleImage) return

        const context = preview.getContext('2d')
        const radius = 6
        const sx = Math.max(0, Math.min(point.width - (radius * 2 + 1), point.x - radius))
        const sy = Math.max(0, Math.min(point.height - (radius * 2 + 1), point.y - radius))
        context.imageSmoothingEnabled = false
        context.clearRect(0, 0, preview.width, preview.height)
        context.drawImage(galleryColorSampleImage, sx, sy, radius * 2 + 1, radius * 2 + 1, 0, 0, preview.width, preview.height)
        context.strokeStyle = '#ffffff'
        context.lineWidth = 2
        context.strokeRect(preview.width / 2 - 4, preview.height / 2 - 4, 8, 8)
        context.strokeStyle = '#000000'
        context.lineWidth = 1
        context.strokeRect(preview.width / 2 - 5, preview.height / 2 - 5, 10, 10)
    }

    function clearLightboxColorPreview() {
        const preview = document.getElementById('lightbox-color-preview')
        if (!preview) return

        const context = preview.getContext('2d')
        context.clearRect(0, 0, preview.width, preview.height)
    }

    function setLightboxPickedColor(color) {
        const swatch = document.getElementById('lightbox-color-swatch')
        const copyButton = document.getElementById('lightbox-color-copy')
        const copyValue = document.getElementById('lightbox-color-copy-value')
        if (swatch) {
            if (color) {
                swatch.style.setProperty('--picked-color', color)
            } else {
                swatch.style.removeProperty('--picked-color')
            }
        }
        if (copyButton) {
            copyButton.disabled = !color
            copyButton.dataset.color = color || ''
            copyButton.setAttribute('aria-label', color ? 'Copy ' + color : 'No color selected')
        }
        if (copyValue) {
            copyValue.textContent = color || 'No color selected'
        }
    }

    function setLightboxColorStatus(status) {
        const value = document.getElementById('lightbox-color-status')
        if (value) value.textContent = status
    }

    function copyLightboxPickedColor() {
        const copyButton = document.getElementById('lightbox-color-copy')
        const color = copyButton?.dataset.color || ''
        if (!color) return

        const requestId = galleryLightboxRequestId

        if (!navigator.clipboard?.writeText) {
            setLightboxColorStatus('Copy unavailable')
            return
        }

        const updateStatus = (status) => {
            if (!galleryDisposed && requestId === galleryLightboxRequestId) setLightboxColorStatus(status)
        }

        navigator.clipboard
            .writeText(color)
            .then(() => updateStatus('Copied ' + color))
            .catch(() => updateStatus('Copy unavailable'))
    }

    function rgbToHex(red, green, blue) {
        return (
            '#' +
            [red, green, blue]
                .map((value) => Number(value).toString(16).padStart(2, '0'))
                .join('')
                .toUpperCase()
        )
    }

    function sanitizeDownloadName(title, src) {
        let extension = 'png'
        try {
            const path = new URL(src, window.location.href).pathname
            const match = path.match(/\.([a-z0-9]+)$/i)
            if (match) extension = match[1].toLowerCase()
        } catch {}

        const baseName =
            String(title || 'myoc-gallery-image')
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-+|-+$/g, '')
                .slice(0, 60) || 'myoc-gallery-image'

        return baseName + '.' + extension
    }

    function parseGalleryBookmarkHash() {
        const rawHash = window.location.hash.replace(/^#/, '')
        if (!rawHash) return {}

        if (!rawHash.includes('=')) {
            return {tab: decodeURIComponent(rawHash)}
        }

        const params = new URLSearchParams(rawHash)
        return {
            tab: params.get('tab') || '',
            image: params.get('image') || '',
            zoom: parseBookmarkNumber(params.get('zoom')),
            x: parseBookmarkNumber(params.get('x')),
            y: parseBookmarkNumber(params.get('y')),
        }
    }

    function parseBookmarkNumber(value) {
        if (value === null || value === '') return undefined
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : undefined
    }

    function buildGalleryBookmarkHash(values) {
        const params = new URLSearchParams()
        if (values.tab) params.set('tab', values.tab)
        if (values.image) params.set('image', values.image)
        if (Number.isFinite(values.zoom)) params.set('zoom', String(values.zoom))
        if (Number.isFinite(values.x)) params.set('x', String(values.x))
        if (Number.isFinite(values.y)) params.set('y', String(values.y))
        const hash = params.toString()
        return hash ? '#' + hash : ''
    }

    function updateGalleryBookmarkHash(updates, options = {}) {
        const current = parseGalleryBookmarkHash()
        const next = {
            tab: current.tab || getActiveGalleryTabName() || defaultTabName,
            image: current.image || '',
            zoom: current.zoom,
            x: current.x,
            y: current.y,
            ...updates,
        }

        ;['image', 'zoom', 'x', 'y'].forEach((key) => {
            if (next[key] === null) {
                delete next[key]
            }
        })

        const url = window.location.pathname + window.location.search + buildGalleryBookmarkHash(next)
        if (url !== window.location.pathname + window.location.search + window.location.hash) {
            updateGalleryHistory(url, options.mode === 'push' ? 'push' : 'replace')
        }
    }

    function updateGalleryHistory(url, mode) {
        if (galleryDisposed) return
        const currentState = window.history.state
        const nextState = currentState && typeof currentState === 'object' ? {...currentState} : {}
        const metadata = nextState['sveltekit:metadata']
        if (metadata && typeof metadata === 'object') {
            nextState['sveltekit:metadata'] = {...metadata, pageUrl: new URL(url, window.location.href).href}
        }
        if (mode === 'push') {
            window.history.pushState(nextState, '', url)
        } else {
            window.history.replaceState(nextState, '', url)
        }
    }

    function getActiveGalleryTabName() {
        const checkedInput = document.querySelector('input[name="gallery-sort"]:checked')
        if (checkedInput?.value) return checkedInput.value
        const visiblePanel = Array.from(document.querySelectorAll('[data-gallery-tab-panel]')).find((panel) => !panel.hidden)
        return visiblePanel?.dataset.galleryTabPanel || defaultTabName
    }

    function mediaBookmarkIdFromUrl(src) {
        try {
            const parts = new URL(src, window.location.href).pathname.split('/')
            const mediaIndex = parts.indexOf('media')
            if (mediaIndex !== -1 && parts[mediaIndex + 1] && parts[mediaIndex + 2]) {
                return parts[mediaIndex + 1] + ':' + parts[mediaIndex + 2]
            }
        } catch {}
        return ''
    }

    function showGalleryTab(tabId) {
        const normalizedTabId = tabId || defaultTabName
        document.querySelectorAll('[data-gallery-tab-panel]').forEach((panel) => {
            const shouldShow = panel.dataset.galleryTabPanel === normalizedTabId
            if (shouldShow) {
                activateGalleryTabPanel(panel)
            }
            panel.hidden = !shouldShow
        })
        document.querySelectorAll('input[name="gallery-sort"]').forEach((input) => {
            input.checked = input.value === normalizedTabId
        })
    }

    function activateGalleryTabPanel(panel) {
        if (panel.dataset.galleryTabActivated === 'true') return

        panel.dataset.galleryTabActivated = 'true'
        initGalleryImageLoading(panel)
        panel.querySelectorAll('.gallery-image[data-deferred-src]').forEach((image) => {
            const media = image.closest('.gallery-media')
            const initialSrc = image.dataset.deferredSrc
            const previewSrc = image.dataset.deferredPreviewSrc
            const originalUrl = image.dataset.deferredOriginalUrl

            delete image.dataset.deferredSrc
            delete image.dataset.deferredPreviewSrc
            delete image.dataset.deferredOriginalUrl

            if (media && media.dataset.nsfwToggleTarget === 'true') {
                setGalleryMediaNsfwDisplay(media, getNsfwToggleDisplayState())
                return
            }

            setGalleryMediaImageSource(image, previewSrc || initialSrc, originalUrl || initialSrc)
        })
        initLightbox(panel)
    }

    function initGallerySortOptions() {
        const sortInputs = Array.from(document.querySelectorAll('input[name="gallery-sort"]'))
        const validSortValues = sortInputs.map((input) => input.value)
        const bookmark = parseGalleryBookmarkHash()
        const requestedSort = bookmark.tab || defaultTabName
        const initialSort = validSortValues.includes(requestedSort) ? requestedSort : defaultTabName
        sortInputs.forEach((input) => {
            input.checked = input.value === initialSort
        })
        if (!window.location.hash && initialSort) updateGalleryBookmarkHash({tab: initialSort})
        sortInputs.forEach((input) => {
            addGalleryEventListener(input, 'change', () => {
                if (!input.checked) return
                showGalleryTab(input.value)
                updateGalleryBookmarkHash({tab: input.value, image: null, zoom: null, x: null, y: null})
            })
        })
        return initialSort
    }

    function initLightbox(root = document) {
        root.querySelectorAll('.gallery-image').forEach((image) => {
            const interactionTarget = image.closest('.gallery-media') || image
            if (interactionTarget.dataset.lightboxBound === 'true') return
            interactionTarget.dataset.lightboxBound = 'true'
            updateGalleryImageOpenState(image)
            addGalleryEventListener(interactionTarget, 'click', (event) => {
                if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) {
                    event.preventDefault()
                    return
                }
                if (image.dataset.longPressTriggered === 'true') {
                    delete image.dataset.longPressTriggered
                    return
                }
                requestGalleryImageAction(image, 'open')
            })
            addGalleryEventListener(interactionTarget, 'keydown', (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                requestGalleryImageAction(image, 'open')
            })
            addGalleryEventListener(interactionTarget, 'contextmenu', (event) => {
                event.preventDefault()
                clearGalleryLongPressTimer()
                showGalleryContextMenu(image, event.clientX, event.clientY)
            })
            addGalleryEventListener(interactionTarget, 'dragstart', (event) => event.preventDefault())
            bindGalleryLongPress(interactionTarget, image)
        })
    }

    function findGalleryImageByBookmarkId(bookmarkId) {
        return Array.from(document.querySelectorAll('.gallery-image')).find((image) => image.dataset.bookmarkId === bookmarkId)
    }

    function initGalleryFullscreenLoader() {
        const loader = document.getElementById('gallery-fullscreen-loader')
        const shell = document.querySelector('.gallery-lightbox-shell')
        if (!loader || !shell || shell.querySelector('.gallery-modal-fullscreen-loader')) return

        const modalLoader = loader.cloneNode(true)
        modalLoader.removeAttribute('id')
        modalLoader.classList.add('gallery-modal-fullscreen-loader')
        modalLoader.hidden = true
        modalLoader.setAttribute('aria-hidden', 'true')
        modalLoader.setAttribute('aria-busy', 'false')
        shell.append(modalLoader)
    }

    function getGalleryFullscreenLoaders() {
        return Array.from(document.querySelectorAll('[data-gallery-fullscreen-loader]'))
    }

    function setGalleryFullscreenLoaderVisible(isVisible) {
        getGalleryFullscreenLoaders().forEach((loader) => {
            loader.hidden = !isVisible
            loader.setAttribute('aria-hidden', isVisible ? 'false' : 'true')
            loader.setAttribute('aria-busy', isVisible ? 'true' : 'false')
        })
    }

    function setGalleryFullscreenLoaderProgress(loadedBytes, totalBytes) {
        const total = Number(totalBytes) || 0
        const loaded = Math.max(0, Number(loadedBytes) || 0)
        getGalleryFullscreenLoaders().forEach((loader) => {
            const progress = loader.querySelector('[data-gallery-loader-progress]')
            const label = loader.querySelector('[data-gallery-loader-progress-label]')
            if (!(progress instanceof HTMLProgressElement)) return

            progress.hidden = total <= 0
            if (total <= 0) {
                if (label) label.textContent = 'Downloading full-resolution image…'
                return
            }

            const downloadProgress = Math.min(99, (loaded / total) * 99)
            progress.max = 100
            progress.value = downloadProgress
            if (label) label.textContent = Math.round(downloadProgress) + '%'
        })
    }

    function setGalleryFullscreenLoaderProgressComplete() {
        getGalleryFullscreenLoaders().forEach((loader) => {
            const progress = loader.querySelector('[data-gallery-loader-progress]')
            const label = loader.querySelector('[data-gallery-loader-progress-label]')
            if (!(progress instanceof HTMLProgressElement)) return

            progress.hidden = false
            progress.max = 100
            progress.value = 100
            if (label) label.textContent = '100%'
        })
    }

    function setGalleryFullscreenLoaderStatus(status) {
        getGalleryFullscreenLoaders().forEach((loader) => {
            const statusElement = loader.querySelector('[data-gallery-loader-status]')
            if (statusElement) statusElement.textContent = status
        })
    }

    function openBookmarkedGalleryImageFromHash() {
        const bookmark = parseGalleryBookmarkHash()
        const lightbox = document.getElementById('gallery-lightbox')
        if (!bookmark.image) {
            setGalleryFullscreenLoaderVisible(false)
            if (lightbox?.open) {
                gallerySuppressNextCloseBookmarkReset = true
                lightbox.close()
            }
            return
        }

        if (lightbox?.open && lightbox.dataset.bookmarkId === bookmark.image) return

        setGalleryFullscreenLoaderVisible(true)
        if (bookmark.image.endsWith(':nsfw') && allowNsfwToggle) {
            setNsfwMediaDisplay(true)
        }

        const image = findGalleryImageByBookmarkId(bookmark.image)
        if (!image) {
            setGalleryFullscreenLoaderVisible(false)
            return
        }

        const panel = image.closest('[data-gallery-tab-panel]')
        if (panel?.dataset.galleryTabPanel) {
            showGalleryTab(panel.dataset.galleryTabPanel)
            if (!bookmark.tab) {
                updateGalleryBookmarkHash({tab: panel.dataset.galleryTabPanel})
            }
        }

        requestGalleryImageAction(image, 'open', {restoreBookmark: true, showBookmarkLoader: true})
    }

    function initGalleryBookmarkOpening() {
        openBookmarkedGalleryImageFromHash()
        addGalleryEventListener(window, 'hashchange', openBookmarkedGalleryImageFromHash)
        addGalleryEventListener(window, 'popstate', openBookmarkedGalleryImageFromHash)
    }

    function getGalleryOriginalUrl(image) {
        return image.dataset.originalUrl || ''
    }

    function beginGalleryOriginalAction() {
        galleryOriginalActionSequence += 1
        galleryActiveOriginalActionId = galleryOriginalActionSequence
        return galleryActiveOriginalActionId
    }

    function isGalleryOriginalActionActive(actionId) {
        return !galleryDisposed && actionId === galleryActiveOriginalActionId
    }

    function getGalleryImageDimensions(image) {
        return {
            height: Number(image.getAttribute('height')) || image.naturalHeight || image.height || 1,
            width: Number(image.getAttribute('width')) || image.naturalWidth || image.width || 1,
        }
    }

    function updateGalleryImageOpenState(image) {
        const isInteractive = image.dataset.nsfwHidden !== 'true' && Boolean(getGalleryOriginalUrl(image))
        const interactionTarget = image.closest('.gallery-media') || image
        interactionTarget.classList.toggle('gallery-media-openable', isInteractive)
        image.removeAttribute('role')
        image.removeAttribute('aria-label')
        image.removeAttribute('tabindex')

        if (isInteractive) {
            interactionTarget.setAttribute('role', 'button')
            interactionTarget.setAttribute('aria-label', 'Open ' + (image.dataset.title || image.alt))
            interactionTarget.tabIndex = 0
            interactionTarget.removeAttribute('aria-disabled')
            return
        }

        interactionTarget.removeAttribute('role')
        interactionTarget.removeAttribute('aria-label')
        interactionTarget.removeAttribute('tabindex')
        interactionTarget.setAttribute('aria-disabled', 'true')
    }

    function setGalleryImageLoading(image, isLoading) {
        const media = image.closest('.gallery-media')
        if (!media) return
        media.classList.toggle('image-loading', Boolean(isLoading))
        updateGalleryImageOpenState(image)
    }

    function clearGalleryLongPressTimer() {
        if (galleryContextMenuLongPressTimer) {
            window.clearTimeout(galleryContextMenuLongPressTimer)
            galleryContextMenuLongPressTimer = 0
        }
    }

    function bindGalleryLongPress(interactionTarget, image) {
        let startX = 0
        let startY = 0

        addGalleryEventListener(interactionTarget, 'pointerdown', (event) => {
            if (event.pointerType !== 'touch') return
            clearGalleryLongPressTimer()
            delete image.dataset.longPressTriggered
            startX = event.clientX
            startY = event.clientY
            galleryContextMenuLongPressTimer = window.setTimeout(() => {
                image.dataset.longPressTriggered = 'true'
                galleryContextMenuLongPressTimer = 0
                showGalleryContextMenu(image, event.clientX, event.clientY)
            }, 600)
        })
        addGalleryEventListener(interactionTarget, 'pointermove', (event) => {
            if (event.pointerType !== 'touch') return
            if (Math.hypot(event.clientX - startX, event.clientY - startY) > 10) {
                clearGalleryLongPressTimer()
            }
        })
        addGalleryEventListener(interactionTarget, 'pointerup', clearGalleryLongPressTimer)
        addGalleryEventListener(interactionTarget, 'pointercancel', clearGalleryLongPressTimer)
    }

    function hideGalleryContextMenu() {
        const menu = document.getElementById('gallery-context-menu')
        if (!menu) return
        menu.hidden = true
        menu.classList.add('hidden')
        galleryContextMenuImage = null
    }

    function showGalleryContextMenu(image, clientX, clientY) {
        const menu = document.getElementById('gallery-context-menu')
        if (!menu || image.dataset.nsfwHidden === 'true' || !getGalleryOriginalUrl(image)) return

        galleryContextMenuImage = image
        menu.hidden = false
        menu.classList.remove('hidden')
        menu.style.visibility = 'hidden'
        menu.style.left = '0px'
        menu.style.top = '0px'

        window.requestAnimationFrame(() => {
            if (galleryDisposed || galleryContextMenuImage !== image) return
            const margin = 8
            const left = Math.min(Math.max(margin, clientX), window.innerWidth - menu.offsetWidth - margin)
            const top = Math.min(Math.max(margin, clientY), window.innerHeight - menu.offsetHeight - margin)
            menu.style.left = String(left) + 'px'
            menu.style.top = String(top) + 'px'
            menu.style.visibility = ''
            menu.querySelector('button')?.focus()
        })
    }

    function initGalleryContextMenu() {
        const menu = document.getElementById('gallery-context-menu')
        if (!menu || menu.dataset.bound === 'true') return
        menu.dataset.bound = 'true'

        menu.querySelectorAll('[data-gallery-context-action]').forEach((button) => {
            addGalleryEventListener(button, 'click', () => {
                const image = galleryContextMenuImage
                const action = button.dataset.galleryContextAction
                hideGalleryContextMenu()
                if (!image || !action) return

                if (action === 'open') {
                    window.open(getGalleryOriginalUrl(image), '_blank', 'noopener,noreferrer')
                    return
                }

                requestGalleryImageAction(image, action)
            })
        })
        addGalleryEventListener(document, 'pointerdown', (event) => {
            if (!menu.contains(event.target)) hideGalleryContextMenu()
        })
        addGalleryEventListener(document, 'keydown', (event) => {
            if (event.key === 'Escape') hideGalleryContextMenu()
        })
        addGalleryEventListener(document, 'scroll', hideGalleryContextMenu, true)
    }

    function loadGalleryOriginalImage(image, onLoad, onError, actionId) {
        const originalSrc = getGalleryOriginalUrl(image)
        if (!originalSrc) {
            onError?.()
            return
        }

        const existingRequest = image.galleryOriginalRequest
        if (existingRequest?.src === originalSrc) {
            existingRequest.loaderActionId = actionId
            existingRequest.callbacks.push(onLoad)
            existingRequest.errorCallbacks.push(onError)
            return existingRequest
        }

        existingRequest?.cancel()
        let resolveBlob
        const blobPromise = new Promise((resolve) => {
            resolveBlob = resolve
        })
        const request = {
            blobPromise,
            callbacks: [onLoad],
            cancelled: false,
            errorCallbacks: [onError],
            loaderActionId: actionId,
            objectUrl: '',
            objectUrlConsumers: 0,
            retryCount: 0,
            resolveBlob,
            settled: false,
            src: originalSrc,
        }
        image.galleryOriginalRequest = request
        galleryOriginalRequests.add(request)

        request.acquireObjectUrl = () => {
            request.objectUrlConsumers += 1
        }
        request.releaseObjectUrl = () => {
            request.objectUrlConsumers = Math.max(0, request.objectUrlConsumers - 1)
            if (request.objectUrlConsumers === 0 && request.objectUrl) {
                URL.revokeObjectURL(request.objectUrl)
                request.objectUrl = ''
            }
        }
        request.releaseUnusedObjectUrl = () => {
            if (request.objectUrlConsumers > 0 || !request.objectUrl) return
            URL.revokeObjectURL(request.objectUrl)
            request.objectUrl = ''
        }

        const isLoaderActionActive = () => isGalleryOriginalActionActive(request.loaderActionId)

        const clearIdleTimeout = () => {
            if (request.idleTimer) {
                window.clearTimeout(request.idleTimer)
                request.idleTimer = 0
            }
        }

        const resetIdleTimeout = () => {
            clearIdleTimeout()
            request.idleTimer = window.setTimeout(() => request.controller?.abort(), galleryOriginalIdleTimeout)
        }

        const finish = (loaded, objectUrl, width, height) => {
            if (request.settled) return
            request.settled = true
            galleryOriginalRequests.delete(request)
            clearIdleTimeout()
            if (image.galleryOriginalRequest === request) {
                delete image.galleryOriginalRequest
            }

            const isCurrent = getGalleryOriginalUrl(image) === request.src
            if (loaded && isCurrent) {
                const dimensions = getGalleryImageDimensions(image)
                const original = {
                    height: height || dimensions.height,
                    objectUrl,
                    objectUrlOwner: request,
                    sourceUrl: request.src,
                    src: objectUrl,
                    width: width || dimensions.width,
                }
                request.callbacks.forEach((callback) => callback(original))
                request.releaseUnusedObjectUrl()
            } else if (isCurrent) {
                if (objectUrl) URL.revokeObjectURL(objectUrl)
                request.objectUrl = ''
                request.objectUrlConsumers = 0
                request.errorCallbacks.forEach((callback) => callback?.())
            } else if (objectUrl) {
                URL.revokeObjectURL(objectUrl)
                request.objectUrl = ''
                request.objectUrlConsumers = 0
            }
        }

        request.cancel = () => {
            if (request.settled) return
            request.settled = true
            request.cancelled = true
            galleryOriginalRequests.delete(request)
            clearIdleTimeout()
            request.controller?.abort()
            if (request.reader) {
                try {
                    void Promise.resolve(request.reader.cancel()).catch(() => {})
                } catch {}
            }
            if (request.objectUrl) {
                URL.revokeObjectURL(request.objectUrl)
                request.objectUrl = ''
            }
            request.objectUrlConsumers = 0
            request.resolveBlob(null)
            if (image.galleryOriginalRequest === request) {
                delete image.galleryOriginalRequest
            }
        }

        const startAttempt = () => {
            request.controller = new AbortController()
            if (isLoaderActionActive()) {
                setGalleryFullscreenLoaderStatus(
                    request.retryCount ? 'Retrying full-resolution image…' : 'Downloading full-resolution image…',
                )
                setGalleryFullscreenLoaderProgress(0, 0)
            }
            resetIdleTimeout()
            fetch(request.src, {cache: 'no-store', credentials: 'omit', mode: 'cors', signal: request.controller.signal})
                .then(async (response) => {
                    if (!response.ok) throw new Error('Image download failed')
                    resetIdleTimeout()
                    const totalBytes = Number(response.headers.get('content-length')) || 0
                    if (!response.body) {
                        const blob = await response.blob()
                        clearIdleTimeout()
                        if (isLoaderActionActive()) setGalleryFullscreenLoaderProgress(blob.size, blob.size)
                        return {blob, totalBytes: blob.size}
                    }

                    const reader = response.body.getReader()
                    request.reader = reader
                    const chunks = []
                    let loadedBytes = 0
                    while (true) {
                        const result = await reader.read()
                        if (result.done) break
                        chunks.push(result.value)
                        loadedBytes += result.value.byteLength
                        if (isLoaderActionActive()) setGalleryFullscreenLoaderProgress(loadedBytes, totalBytes)
                        resetIdleTimeout()
                    }

                    clearIdleTimeout()
                    return {
                        blob: new Blob(chunks, {type: response.headers.get('content-type') || 'application/octet-stream'}),
                        totalBytes: totalBytes || loadedBytes,
                    }
                })
                .then(({blob, totalBytes}) => {
                    if (request.settled) return
                    const objectUrl = URL.createObjectURL(blob)
                    request.objectUrl = objectUrl
                    request.resolveBlob(blob)
                    if (isLoaderActionActive()) {
                        setGalleryFullscreenLoaderProgress(totalBytes, totalBytes)
                        setGalleryFullscreenLoaderStatus('Opening image viewer…')
                    }
                    finish(true, objectUrl, 0, 0)
                })
                .catch(() => {
                    clearIdleTimeout()
                    if (request.settled) return
                    if (request.retryCount < galleryOriginalMaxRetries) {
                        request.retryCount += 1
                        startAttempt()
                        return
                    }
                    request.resolveBlob(null)
                    finish(false, request.objectUrl || '', 0, 0)
                })
        }

        startAttempt()
        return request
    }

    function requestGalleryImageAction(image, action, options = {}) {
        if (galleryDisposed || image.dataset.nsfwHidden === 'true' || !getGalleryOriginalUrl(image)) {
            if (options.showBookmarkLoader) setGalleryFullscreenLoaderVisible(false)
            return
        }
        const actionId = beginGalleryOriginalAction()
        setGalleryFullscreenLoaderVisible(true)
        setGalleryFullscreenLoaderProgress(0, 0)
        setGalleryFullscreenLoaderStatus('Preparing full-resolution image…')
        if (action === 'open' && galleryLightboxViewer) {
            galleryLightboxRequestId += 1
            closeLightboxViewer({resetBookmark: false, updateHistory: false})
        }

        const originalSrc = getGalleryOriginalUrl(image)
        const request = loadGalleryOriginalImage(
            image,
            (original) => {
                if (action === 'open') {
                    if (!isGalleryOriginalActionActive(actionId)) {
                        request.releaseObjectUrl()
                        return
                    }
                    openLightbox(image, original, {...options, originalActionId: actionId})
                } else if (action === 'download') {
                    if (!isGalleryOriginalActionActive(actionId)) {
                        request.releaseObjectUrl()
                        return
                    }
                    downloadGalleryOriginal(original.src, image.dataset.title, original.sourceUrl).finally(() => {
                        if (isGalleryOriginalActionActive(actionId)) setGalleryFullscreenLoaderVisible(false)
                        request.releaseObjectUrl()
                    })
                }
            },
            () => {
                if (isGalleryOriginalActionActive(actionId)) {
                    setGalleryFullscreenLoaderVisible(false)
                    setGalleryFullscreenLoaderStatus('Unable to load the full-resolution image')
                }
            },
            actionId,
        )
        if (action === 'open' || action === 'download') request.acquireObjectUrl()
        if (action === 'copy') {
            copyGalleryOriginal(request, originalSrc, actionId).finally(() => {
                if (isGalleryOriginalActionActive(actionId)) setGalleryFullscreenLoaderVisible(false)
                request.releaseUnusedObjectUrl()
            })
        }
    }

    async function downloadGalleryOriginal(src, title, fallbackSrc = src) {
        try {
            const link = document.createElement('a')
            link.download = sanitizeDownloadName(title || 'myoc-gallery-image', src)
            link.href = src
            link.click()
        } catch {
            window.open(fallbackSrc, '_blank', 'noopener,noreferrer')
        }
    }

    function getGalleryClipboardMimeType(src) {
        try {
            const pathname = new URL(src, window.location.href).pathname.toLowerCase()
            if (pathname.endsWith('.jpg') || pathname.endsWith('.jpeg')) return 'image/jpeg'
            if (pathname.endsWith('.gif')) return 'image/gif'
            if (pathname.endsWith('.webp')) return 'image/webp'
            if (pathname.endsWith('.avif')) return 'image/avif'
        } catch {}
        return 'image/png'
    }

    async function copyGalleryOriginal(request, fallbackSrc = request?.src, actionId = 0) {
        try {
            if (!request?.blobPromise || !navigator.clipboard?.write || typeof window.ClipboardItem !== 'function') {
                throw new Error('Image copy unavailable')
            }
            const mimeType = getGalleryClipboardMimeType(request.src)
            const blob = await request.blobPromise
            if (!blob) throw new Error('Copy failed')
            if (actionId && !isGalleryOriginalActionActive(actionId)) return
            const item = new window.ClipboardItem({[mimeType]: blob})
            await navigator.clipboard.write([item])
        } catch {
            if (request?.cancelled || (actionId && !isGalleryOriginalActionActive(actionId))) return
            await navigator.clipboard?.writeText(fallbackSrc)
        }
    }

    function resetGalleryImageRetry(image, src) {
        image.dataset.imageRetryBaseSrc = src
        image.dataset.imageRetryCount = '0'
        image.dataset.imageRetrySourceVersion = image.dataset.sourceVersion || ''
    }

    function finishGalleryImageLoad(image) {
        delete image.dataset.imageRetryCount
        delete image.dataset.imageRetryBaseSrc
        delete image.dataset.imageRetrySourceVersion
        setGalleryImageLoading(image, false)
    }

    function retryGalleryImageLoad(image) {
        const baseSrc = image.dataset.imageRetryBaseSrc || image.src
        const sourceVersion = image.dataset.imageRetrySourceVersion || ''

        if (sourceVersion !== (image.dataset.sourceVersion || '')) {
            return
        }

        const retryCount = Number(image.dataset.imageRetryCount || '0')
        if (retryCount >= galleryImageMaxRetries) {
            setGalleryImageLoading(image, false)
            return
        }

        const nextRetryCount = retryCount + 1
        image.dataset.imageRetryCount = String(nextRetryCount)
        setGalleryImageLoading(image, true)
        image.removeAttribute('src')
        image.src = baseSrc
    }

    function refreshGalleryImageLoading(image) {
        setGalleryImageLoading(image, !(image.complete && image.naturalWidth > 0))
    }

    function initGalleryImageLoading(root = document) {
        root.querySelectorAll('.gallery-image').forEach((image) => {
            if (image.dataset.loadingBound === 'true') {
                refreshGalleryImageLoading(image)
                return
            }
            image.dataset.loadingBound = 'true'
            resetGalleryImageRetry(image, image.currentSrc || image.src)
            addGalleryEventListener(image, 'load', () => finishGalleryImageLoad(image))
            addGalleryEventListener(image, 'error', () => retryGalleryImageLoad(image))
            refreshGalleryImageLoading(image)
        })
    }

    function setGalleryImageSource(image, src) {
        if (image.src === src) {
            resetGalleryImageRetry(image, src)
            if (image.complete && image.naturalWidth === 0) {
                retryGalleryImageLoad(image)
                return
            }
            refreshGalleryImageLoading(image)
            updateGalleryImageOpenState(image)
            return
        }
        resetGalleryImageRetry(image, src)
        setGalleryImageLoading(image, true)
        image.src = src
        refreshGalleryImageLoading(image)
        updateGalleryImageOpenState(image)
    }

    function cancelGalleryOriginalLoad(image) {
        const request = image.galleryOriginalRequest
        request?.cancel()
        if (request && isGalleryOriginalActionActive(request.loaderActionId)) setGalleryFullscreenLoaderVisible(false)
    }

    function setGalleryMediaImageSource(image, previewSrc, originalSrc) {
        if (!previewSrc && !originalSrc) return
        cancelGalleryOriginalLoad(image)
        image.dataset.sourceVersion = String(Number(image.dataset.sourceVersion || '0') + 1)
        if (originalSrc) {
            image.dataset.originalUrl = originalSrc
        } else {
            delete image.dataset.originalUrl
        }
        setGalleryImageSource(image, previewSrc || originalSrc)
    }

    function setNsfwToggleButtons(displayNsfwMedia) {
        document.querySelectorAll('[data-display-nsfw-media]').forEach((button) => {
            button.textContent = displayNsfwMedia ? 'Hide 18+ media' : 'Load 18+ media'
            button.dataset.displayNsfwMedia = displayNsfwMedia ? 'true' : 'false'
            button.setAttribute('aria-pressed', displayNsfwMedia ? 'true' : 'false')
        })
    }

    function isDisplayingNsfwMedia() {
        return Array.from(document.querySelectorAll('[data-nsfw-toggle-target="true"] .gallery-image')).some(
            (image) => image.dataset.nsfwDisplayed === 'true',
        )
    }

    function getNsfwToggleDisplayState() {
        const button = document.querySelector('[data-display-nsfw-media]')
        if (!button) return isDisplayingNsfwMedia()
        return button.dataset.displayNsfwMedia === 'true'
    }

    function setGalleryMediaNsfwDisplay(media, displayNsfwMedia) {
        const image = media.querySelector('.gallery-image')
        const imageUrl = displayNsfwMedia ? media.dataset.nsfwUrl : media.dataset.safeUrl
        if (!image || !imageUrl) return

        const previewUrl = displayNsfwMedia ? media.dataset.nsfwPreviewUrl : media.dataset.safePreviewUrl
        const bookmarkId = displayNsfwMedia ? media.dataset.nsfwBookmarkId : media.dataset.safeBookmarkId
        const width = Number((displayNsfwMedia ? media.dataset.nsfwWidth : media.dataset.safeWidth) || image.width || 1)
        const height = Number((displayNsfwMedia ? media.dataset.nsfwHeight : media.dataset.safeHeight) || image.height || 1)
        const title = displayNsfwMedia ? media.dataset.nsfwTitle : media.dataset.safeTitle
        const alt = displayNsfwMedia ? media.dataset.nsfwAlt : media.dataset.safeAlt
        const isHidden = displayNsfwMedia ? false : media.dataset.safeHidden === 'true'
        const warning = media.querySelector('.nsfw-media-warning')

        setGalleryMediaImageSource(image, previewUrl || imageUrl, imageUrl)
        image.alt = alt || image.alt
        image.dataset.title = title || image.dataset.title || image.alt
        image.dataset.bookmarkId = bookmarkId || image.dataset.bookmarkId || ''
        image.setAttribute('aria-label', 'Open ' + (image.dataset.title || image.alt))
        image.dataset.nsfwDisplayed = displayNsfwMedia ? 'true' : 'false'
        image.dataset.nsfwHidden = isHidden ? 'true' : 'false'
        image.width = width
        image.height = height
        media.style.setProperty('--media-width', String(width))
        media.style.setProperty('--media-height', String(height))
        media.style.setProperty('--media-aspect', String(width / height))

        if (isHidden) {
            media.classList.add('nsfw-media')
            if (warning) warning.hidden = false
        } else {
            media.classList.remove('nsfw-media')
            if (warning) warning.hidden = true
        }
        updateGalleryImageOpenState(image)
    }

    function setNsfwMediaDisplay(displayNsfwMedia) {
        document.querySelectorAll('[data-nsfw-toggle-target="true"]').forEach((media) => {
            setGalleryMediaNsfwDisplay(media, displayNsfwMedia)
        })

        setNsfwToggleButtons(displayNsfwMedia)
        initLightbox()
    }

    function initNsfwToggle() {
        if (!allowNsfwToggle) return
        const buttons = Array.from(document.querySelectorAll('[data-display-nsfw-media]'))
        if (buttons.length === 0) return

        buttons.forEach((button) => {
            addGalleryEventListener(button, 'click', () => {
                const shouldDisplay = button.dataset.displayNsfwMedia !== 'true'
                if (persistNsfwTogglePreference) {
                    try {
                        localStorage.setItem(guestNsfwStorageKey, shouldDisplay ? 'true' : 'false')
                    } catch {}
                }
                setNsfwMediaDisplay(shouldDisplay)
            })
        })

        if (persistNsfwTogglePreference) {
            try {
                if (localStorage.getItem(guestNsfwStorageKey) === 'true') {
                    setNsfwMediaDisplay(true)
                    return
                }
            } catch {}
        }

        setNsfwToggleButtons(isDisplayingNsfwMedia())
    }

    const initialGalleryTabName = initGallerySortOptions()
    initGalleryImageLoading()
    initLightboxControls()
    initGalleryContextMenu()
    initLightbox()
    initGalleryFullscreenLoader()
    showGalleryTab(initialGalleryTabName)
    initNsfwToggle()
    initGalleryBookmarkOpening()

    return function disposeCharacterGallery() {
        if (galleryDisposed) return
        galleryDisposed = true
        galleryActiveOriginalActionId = 0
        galleryLightboxRequestId += 1
        galleryListenerController.abort()
        clearGalleryLongPressTimer()
        cancelLightboxColorSampler()
        galleryColorSampleImage = null
        galleryColorSampleSrc = ''
        hideGalleryContextMenu()
        const lightbox = document.getElementById('gallery-lightbox')
        if (lightbox?.open) {
            lightbox.addEventListener('close', (event) => galleryDisposalCloseEvents.add(event), {once: true})
            lightbox.close()
        }
        closeLightboxViewer({resetBookmark: true, updateHistory: false})
        clearGalleryBindings(document)
        for (const request of Array.from(galleryOriginalRequests)) {
            request.cancel()
        }
        galleryOriginalRequests.clear()
        setGalleryFullscreenLoaderVisible(false)
    }
}
