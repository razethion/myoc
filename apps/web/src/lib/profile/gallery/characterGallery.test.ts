import {parseHTML} from 'linkedom'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {initCharacterGallery} from './characterGallery.mjs'

type FakeImage = {
    crossOrigin: string
    decoding: string
    naturalWidth: number
    naturalHeight: number
    onload: (() => void) | null
    onerror: (() => void) | null
    src: string
}

type HarnessWindow = EventTarget & {
    ClipboardItem: unknown
    Event: typeof Event
    OpenSeadragon?: unknown
    clearTimeout: (id: number) => void
    history: {
        pushState: (state: Record<string, unknown>, title: string, url: string) => void
        replaceState: (state: Record<string, unknown>, title: string, url: string) => void
        state: Record<string, unknown>
    }
    innerHeight: number
    innerWidth: number
    location: {hash: string; href: string; pathname: string; search: string}
    open: ReturnType<typeof vi.fn>
    requestAnimationFrame: (callback: () => void) => number
    setTimeout: (callback: () => void) => number
}

type FakeLink = Omit<HTMLAnchorElement, 'click'> & {
    click: ReturnType<typeof vi.fn>
}

type FakeCanvas = HTMLElement & {
    getContext: (type?: string) => Record<string, unknown>
    height: number
    width: number
}

type FakeViewer = {
    addHandler: (name: string, handler: (...args: unknown[]) => void) => void
    addOnceHandler: ReturnType<typeof vi.fn>
    addOverlay: ReturnType<typeof vi.fn>
    close: ReturnType<typeof vi.fn>
    destroy: ReturnType<typeof vi.fn>
    handlers: Record<string, Array<(...args: unknown[]) => void>>
    setMouseNavEnabled: ReturnType<typeof vi.fn>
    viewport: {
        applyConstraints: ReturnType<typeof vi.fn>
        goHome: ReturnType<typeof vi.fn>
        imageToViewportRectangle: ReturnType<typeof vi.fn>
        panTo: ReturnType<typeof vi.fn>
        pointFromPixel: ReturnType<typeof vi.fn>
        zoomBy: ReturnType<typeof vi.fn>
        zoomTo: ReturnType<typeof vi.fn>
    }
    world: {
        getItemAt: ReturnType<typeof vi.fn>
    }
}

type Harness = {
    clipboard: {write: ReturnType<typeof vi.fn>; writeText: ReturnType<typeof vi.fn>}
    contexts: Array<Record<string, unknown>>
    currentUrl: () => URL
    document: Document
    fetchMock: ReturnType<typeof vi.fn>
    flushCloseEvents: () => void
    history: HarnessWindow['history']
    images: FakeImage[]
    links: FakeLink[]
    locations: HarnessWindow['location']
    menu: HTMLElement | null
    viewers: () => FakeViewer[]
    storage: Map<string, string>
    timeouts: Map<number, () => void>
    window: HarnessWindow
    dispose: null | (() => void)
    runTimeouts: () => void
    start: () => () => void
}

const galleries: Harness[] = []

function required<T>(value: T | null | undefined, label: string): T {
    if (value == null) throw new Error(`Missing ${label}`)
    return value
}

function byId(document: Document, id: string): HTMLElement {
    return required(document.getElementById(id), id) as HTMLElement
}

function query(document: Document, selector: string): HTMLElement {
    return required(document.querySelector(selector) as HTMLElement | null, selector)
}

function createResponse(chunks: Uint8Array[], headers: Record<string, string> = {'content-length': '4', 'content-type': 'image/jpeg'}) {
    return {
        ok: true,
        headers: new Headers(headers),
        body: {
            getReader: () => ({
                cancel: vi.fn(async () => {}),
                read: async () => {
                    const value = chunks.shift()
                    return value ? {done: false, value} : {done: true, value: undefined}
                },
            }),
        },
        blob: async () => new Blob(chunks as BlobPart[]),
    }
}

function createHarness(
    options: {
        allowNsfwToggle?: boolean
        defaultTabName?: string
        hash?: string
        persistNsfwTogglePreference?: boolean
        includeLightbox?: boolean
        includeImages?: boolean
        includeContextMenu?: boolean
        includeToggle?: boolean
        includeLoader?: boolean
        deferClose?: boolean
        dom?: {document: Document; window: HarnessWindow}
    } = {},
) {
    const {
        allowNsfwToggle = true,
        defaultTabName = 'Main',
        hash = '',
        persistNsfwTogglePreference = true,
        includeLightbox = true,
        includeImages = true,
        includeContextMenu = true,
        includeLoader = true,
        includeToggle = true,
        deferClose = false,
        dom,
    } = options
    const html = `<!doctype html><html><body>
        <input name="gallery-sort" type="radio" value="Main" checked>
        <input name="gallery-sort" type="radio" value="Concept Art">
        <section data-gallery-tab-panel="Main">
            ${
                includeImages
                    ? `
            <div class="gallery-media" data-nsfw-toggle-target="true" data-nsfw-url="https://media.test/nsfw-original.jpg" data-nsfw-preview-url="https://media.test/nsfw-preview.webp" data-nsfw-width="400" data-nsfw-height="300" data-nsfw-title="NSFW Artist" data-nsfw-bookmark-id="media-1:nsfw" data-nsfw-alt="NSFW alt" data-safe-url="https://media.test/safe-original.jpg" data-safe-preview-url="https://media.test/safe-preview.webp" data-safe-width="400" data-safe-height="300" data-safe-title="Safe Artist" data-safe-bookmark-id="media-1:sfw" data-safe-alt="Safe alt" data-safe-hidden="false">
                <div class="gallery-image-placeholder skeleton absolute inset-0"></div>
                <img alt="Media one" class="gallery-image" data-bookmark-id="media-1:sfw" data-original-url="https://media.test/characters/u/c/media/media-1/sfw/original.jpg" data-title="Artist One" height="300" src="https://media.test/preview-1.webp" width="400">
                <div class="nsfw-media-warning" hidden><span>18+</span></div>
            </div>
            <div class="gallery-media">
                <img alt="Media two" class="gallery-image" data-bookmark-id="media-2:sfw" data-original-url="https://media.test/characters/u/c/media/media-2/sfw/original.jpg" data-title="Artist Two" height="200" src="https://media.test/preview-2.webp" width="300">
            </div>`
                    : ''
            }
        </section>
        <section data-gallery-tab-panel="Concept Art" hidden>
            ${
                includeImages
                    ? `
            <div class="gallery-media">
                <img alt="Deferred media" class="gallery-image" data-bookmark-id="media-3:sfw" data-deferred-original-url="https://media.test/characters/u/c/media/media-3/sfw/original.jpg" data-deferred-preview-src="https://media.test/preview-3.webp" data-deferred-src="https://media.test/preview-3.webp" data-title="Artist Three" height="150" width="250">
            </div>
            <div class="gallery-media" data-nsfw-toggle-target="true" data-nsfw-url="https://media.test/deferred-nsfw.jpg" data-nsfw-preview-url="https://media.test/deferred-nsfw-preview.webp" data-nsfw-width="250" data-nsfw-height="150" data-nsfw-title="Deferred NSFW" data-nsfw-bookmark-id="media-4:nsfw" data-nsfw-alt="Deferred NSFW alt" data-safe-url="https://media.test/deferred-safe.jpg" data-safe-preview-url="https://media.test/deferred-safe-preview.webp" data-safe-width="250" data-safe-height="150" data-safe-title="Deferred safe" data-safe-bookmark-id="media-4:sfw" data-safe-alt="Deferred safe alt" data-safe-hidden="true">
                <img alt="Deferred nsfw" class="gallery-image" data-bookmark-id="media-4:sfw" data-deferred-original-url="https://media.test/characters/u/c/media/media-4/sfw/original.jpg" data-deferred-preview-src="https://media.test/preview-4.webp" data-deferred-src="https://media.test/preview-4.webp" data-title="Artist Four" height="150" width="250">
                <div class="nsfw-media-warning"><span>18+</span></div>
            </div>`
                    : ''
            }
        </section>
        ${includeToggle ? '<button data-display-nsfw-media="false" type="button">Load 18+ media</button>' : ''}
        ${
            includeLightbox
                ? `
        <dialog class="modal" id="gallery-lightbox">
            <div class="modal-box gallery-lightbox-shell">
                <h2 id="lightbox-title"><span>Selected gallery item</span></h2>
                <button id="lightbox-zoom-in" type="button"></button>
                <button id="lightbox-zoom-out" type="button"></button>
                <button id="lightbox-reset" type="button"></button>
                <div id="lightbox-color-picker-wrap"><button id="lightbox-color-picker" type="button"></button></div>
                <a href="/" id="lightbox-download">Download</a>
                <button id="lightbox-close" type="button"></button>
                <p id="lightbox-credit"></p>
                <div id="lightbox-viewer-wrap"><div id="lightbox-viewer"></div></div>
                <div id="lightbox-color-controls">
                    <div height="80" id="lightbox-color-preview" width="80"></div>
                    <span id="lightbox-color-swatch"></span>
                    <button disabled id="lightbox-color-copy" type="button"><span id="lightbox-color-copy-value"></span></button>
                    <span id="lightbox-color-status"></span>
                </div>
            </div>
        </dialog>`
                : ''
        }
        ${
            includeContextMenu
                ? `
        <div class="hidden" hidden id="gallery-context-menu">
            <ul>
                <li><button data-gallery-context-action="download" type="button">Download</button></li>
                <li><button data-gallery-context-action="copy" type="button">Copy</button></li>
                <li><button data-gallery-context-action="open" type="button">Open</button></li>
            </ul>
        </div>`
                : ''
        }
        ${
            includeLoader
                ? `
        <div data-gallery-fullscreen-loader hidden id="gallery-fullscreen-loader">
            <p data-gallery-loader-status>Preparing</p>
            <progress data-gallery-loader-progress hidden max="100" value="0"></progress>
            <span data-gallery-loader-progress-label>Downloading</span>
        </div>`
                : ''
        }
    </body></html>`
    const {window: domWindow, document} = (dom ?? parseHTML(html)) as unknown as {document: Document; window: HarnessWindow}
    const initialUrl = 'https://example.test/u/demo/Dragon?from=profile'
    let currentUrl = new URL(`${initialUrl}${hash}`)
    const location = {
        get hash() {
            return currentUrl.hash
        },
        set hash(value: string) {
            currentUrl.hash = value
        },
        get href() {
            return currentUrl.href
        },
        get pathname() {
            return currentUrl.pathname
        },
        get search() {
            return currentUrl.search
        },
    }
    const history = {
        state: {
            'sveltekit:metadata': {
                historyIndex: 100,
                navigationIndex: 100,
                pageUrl: initialUrl,
                resetIndex: 100,
                state: '[{}]',
            },
        } as Record<string, unknown>,
        pushState(state: Record<string, unknown>, _title: string, url: string) {
            this.state = state
            currentUrl = new URL(url, currentUrl)
        },
        replaceState(state: Record<string, unknown>, _title: string, url: string) {
            this.state = state
            currentUrl = new URL(url, currentUrl)
        },
    }
    const timeouts = new Map<number, () => void>()
    let nextTimeoutId = 1
    const images: FakeImage[] = []
    class FakeImage {
        crossOrigin = ''
        decoding = ''
        naturalWidth = 100
        naturalHeight = 80
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        #src = ''

        constructor() {
            images.push(this)
        }

        get src() {
            return this.#src
        }

        set src(value: string) {
            this.#src = value
        }
    }
    const contexts: Array<Record<string, unknown>> = []
    const links: FakeLink[] = []
    function makeContext() {
        const context = {
            clearRect: vi.fn(),
            drawImage: vi.fn(),
            getImageData: vi.fn(() => ({data: [12, 34, 56, 255]})),
            imageSmoothingEnabled: true,
            lineWidth: 1,
            strokeRect: vi.fn(),
            strokeStyle: '',
            fillStyle: '',
            fillRect: vi.fn(),
        }
        contexts.push(context)
        return context
    }
    const originalCreateElement = document.createElement.bind(document)
    document.createElement = ((tagName: string) => {
        const element = originalCreateElement(tagName === 'canvas' ? 'div' : tagName) as HTMLElement
        if (tagName === 'canvas') {
            const canvas = element as FakeCanvas
            const context = makeContext()
            canvas.getContext = () => context
            canvas.width = 1
            canvas.height = 1
        }
        if (tagName === 'a') {
            const link = element as unknown as FakeLink
            link.click = vi.fn()
            links.push(link)
        }
        return element
    }) as typeof document.createElement
    const colorPreview = document.getElementById('lightbox-color-preview') as FakeCanvas | null
    if (colorPreview) {
        const context = makeContext()
        colorPreview.getContext = () => context
        colorPreview.width = 80
        colorPreview.height = 80
    }
    for (const image of document.querySelectorAll('.gallery-image')) {
        Object.defineProperty(image, 'complete', {configurable: true, value: true, writable: true})
        Object.defineProperty(image, 'naturalWidth', {configurable: true, value: 400, writable: true})
        Object.defineProperty(image, 'naturalHeight', {configurable: true, value: 300, writable: true})
    }
    const viewerElement = document.getElementById('lightbox-viewer')
    if (viewerElement) {
        viewerElement.getBoundingClientRect = () => ({
            bottom: 300,
            height: 300,
            left: 0,
            right: 400,
            toJSON: () => ({}),
            top: 0,
            width: 400,
            x: 0,
            y: 0,
        })
    }
    const pendingCloseEvents: Array<() => void> = []
    const lightbox = document.getElementById('gallery-lightbox') as
        | (HTMLElement & {close: () => void; open: boolean; showModal: () => void})
        | null
    if (lightbox) {
        let isOpen = false
        Object.defineProperty(lightbox, 'open', {
            configurable: true,
            get: () => isOpen,
            set: (value: boolean) => {
                isOpen = value
            },
        })
        lightbox.showModal = () => {
            isOpen = true
        }
        lightbox.close = () => {
            if (!isOpen) return
            isOpen = false
            const dispatchClose = () => lightbox.dispatchEvent(new domWindow.Event('close'))
            if (deferClose) pendingCloseEvents.push(dispatchClose)
            else dispatchClose()
        }
    }
    const menu = document.getElementById('gallery-context-menu')
    if (menu) {
        Object.defineProperty(menu, 'offsetWidth', {value: 200})
        Object.defineProperty(menu, 'offsetHeight', {value: 150})
    }
    const storage = new Map<string, string>()
    const fetchMock = vi.fn(async () => createResponse([new Uint8Array([1, 2, 3, 4])])) as unknown as ReturnType<typeof vi.fn>
    const clipboard = {
        write: vi.fn(async () => {}),
        writeText: vi.fn(async () => {}),
    }
    const viewers: FakeViewer[] = []
    class Rect {
        constructor(
            public x: number,
            public y: number,
            public width: number,
            public height: number,
        ) {}
    }
    class Point {
        constructor(
            public x: number,
            public y: number,
        ) {}
    }
    function OpenSeadragon() {
        const handlers: Record<string, Array<(...args: unknown[]) => void>> = {}
        const viewer: FakeViewer = {
            addHandler: (name: string, handler: (...args: unknown[]) => void) => {
                handlers[name] ??= []
                handlers[name].push(handler)
            },
            addOnceHandler: vi.fn(),
            addOverlay: vi.fn(({element}: {element: HTMLElement}) => {
                viewerElement?.appendChild(element)
            }),
            close: vi.fn(),
            destroy: vi.fn(),
            handlers,
            setMouseNavEnabled: vi.fn(),
            viewport: {
                applyConstraints: vi.fn(),
                goHome: vi.fn(),
                imageToViewportRectangle: vi.fn(() => ({})),
                panTo: vi.fn(),
                pointFromPixel: vi.fn((point: Point) => point),
                zoomBy: vi.fn(),
                zoomTo: vi.fn(),
            },
            world: {
                getItemAt: vi.fn(() => ({
                    viewportToImageCoordinates: vi.fn((point: Point) => point),
                })),
            },
        }
        viewers.push(viewer)
        return viewer
    }
    Object.assign(OpenSeadragon, {Point, Rect})
    Object.defineProperty(domWindow, 'location', {configurable: true, value: location})
    Object.defineProperty(domWindow, 'history', {configurable: true, value: history})
    domWindow.OpenSeadragon = OpenSeadragon
    domWindow.requestAnimationFrame = (callback: () => void) => {
        callback()
        return 1
    }
    domWindow.setTimeout = (callback: () => void) => {
        const id = nextTimeoutId
        nextTimeoutId += 1
        timeouts.set(id, callback)
        return id
    }
    domWindow.clearTimeout = (id: number) => {
        timeouts.delete(id)
    }
    domWindow.innerHeight = 800
    domWindow.innerWidth = 1200
    domWindow.open = vi.fn()
    class FakeClipboardItem {
        constructor(public items: Record<string, Blob>) {}
    }
    domWindow.ClipboardItem = FakeClipboardItem
    const progressElement = document.createElement('progress')
    const ProgressConstructor = Object.getPrototypeOf(progressElement).constructor
    vi.stubGlobal('window', domWindow)
    vi.stubGlobal('document', document)
    vi.stubGlobal('navigator', {clipboard})
    vi.stubGlobal('localStorage', {
        getItem: (key: string) => storage.get(key) ?? null,
        removeItem: (key: string) => storage.delete(key),
        setItem: (key: string, value: string) => storage.set(key, value),
    })
    vi.stubGlobal('Image', FakeImage)
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('HTMLProgressElement', ProgressConstructor)
    vi.stubGlobal('ClipboardItem', FakeClipboardItem)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-image')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const harness = {
        clipboard,
        contexts,
        currentUrl: () => currentUrl,
        document,
        fetchMock,
        flushCloseEvents: () => {
            const callbacks = pendingCloseEvents.splice(0)
            callbacks.forEach((callback) => {
                callback()
            })
        },
        history,
        images,
        links,
        locations: location,
        menu,
        viewers: () => viewers,
        storage,
        timeouts,
        window: domWindow,
        dispose: null as null | (() => void),
        runTimeouts: () => {
            const callbacks = [...timeouts.values()]
            timeouts.clear()
            callbacks.forEach((callback) => {
                callback()
            })
        },
        start() {
            this.dispose = initCharacterGallery({
                allowNsfwToggle,
                defaultTabName,
                persistNsfwTogglePreference,
            })
            return this.dispose
        },
    }
    galleries.push(harness)
    return harness
}

afterEach(() => {
    for (const gallery of galleries) {
        gallery.dispose?.()
    }
    galleries.length = 0
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.clearAllMocks()
})

function dispatchEvent(gallery: Harness, target: EventTarget, type: string, properties: Record<string, unknown> = {}) {
    const event = new gallery.window.Event(type, {bubbles: true, cancelable: true})
    Object.assign(event, properties)
    target.dispatchEvent(event)
    return event
}

async function openFirstLightbox(gallery: Harness) {
    const target = gallery.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-media') as EventTarget
    dispatchEvent(gallery, target, 'click')
    await vi.waitFor(() => expect(gallery.viewers().length).toBeGreaterThan(0))
    const viewer = required(gallery.viewers()[gallery.viewers().length - 1], 'viewer')
    return {
        lightbox: gallery.document.getElementById('gallery-lightbox') as HTMLElement & {open: boolean; close: () => void},
        viewer,
        viewerElement: gallery.document.getElementById('lightbox-viewer') as HTMLElement,
    }
}

describe('character gallery controller', () => {
    it('initializes tabs, images, conservative NSFW controls, and preserves SvelteKit history metadata', () => {
        const gallery = createHarness()
        gallery.start()

        expect(gallery.storage.get('myoc:guest-display-nsfw-media')).toBeUndefined()
        expect(gallery.locations.hash).toBe('#tab=Main')
        expect(gallery.history.state['sveltekit:metadata']).toEqual(
            expect.objectContaining({historyIndex: 100, pageUrl: 'https://example.test/u/demo/Dragon?from=profile#tab=Main'}),
        )
        expect(gallery.document.querySelectorAll('.gallery-media.image-loading')).toHaveLength(0)
        expect(gallery.document.getElementById('gallery-context-menu')?.hidden).toBe(true)
    })

    it('switches tabs, activates deferred media, persists guest NSFW preference, and opens the lightbox', async () => {
        const gallery = createHarness({hash: '#tab=Main&image=media-1%3Asfw&zoom=2'})
        gallery.start()

        const conceptArt = gallery.document.querySelector('input[value="Concept Art"]') as HTMLInputElement
        conceptArt.checked = true
        conceptArt.dispatchEvent(new gallery.window.Event('change'))
        expect(gallery.locations.hash).toBe('#tab=Concept+Art')
        const deferred = gallery.document.querySelector('[data-gallery-tab-panel="Concept Art"] .gallery-image') as HTMLImageElement
        expect(deferred.getAttribute('src')).toBe('https://media.test/preview-3.webp')

        const toggle = gallery.document.querySelector('[data-display-nsfw-media]') as HTMLButtonElement
        toggle.dispatchEvent(new gallery.window.Event('click'))
        expect(toggle.textContent).toBe('Hide 18+ media')
        expect(gallery.storage.get('myoc:guest-display-nsfw-media')).toBe('true')

        const firstMedia = gallery.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-media') as HTMLElement
        firstMedia.dispatchEvent(new gallery.window.Event('click'))
        await vi.waitFor(() => expect(gallery.viewers().length).toBe(1))
        expect((gallery.document.getElementById('gallery-lightbox') as HTMLDialogElement).open).toBe(true)
        expect(gallery.document.getElementById('lightbox-download')?.getAttribute('download')).toBe('nsfw-artist.jpg')
    })

    it('drives viewer events, zoom controls, color sampling, and copy feedback without history writes', async () => {
        const gallery = createHarness({hash: '#tab=Main'})
        const pushState = vi.spyOn(gallery.history, 'pushState')
        const replaceState = vi.spyOn(gallery.history, 'replaceState')
        gallery.start()
        const {lightbox, viewer, viewerElement} = await openFirstLightbox(gallery)

        expect(lightbox.open).toBe(true)
        expect(gallery.locations.hash).toBe('#tab=Main')

        viewer.handlers['tile-drawn']?.[0]?.()
        viewer.handlers.open?.[0]?.()
        expect(viewer.viewport.goHome).toHaveBeenCalledWith(true)
        expect(gallery.document.querySelector('[data-gallery-loader-status]')?.textContent).toBe('Rendering image…')

        dispatchEvent(gallery, byId(gallery.document, 'lightbox-zoom-in'), 'click')
        dispatchEvent(gallery, byId(gallery.document, 'lightbox-zoom-out'), 'click')
        dispatchEvent(gallery, byId(gallery.document, 'lightbox-reset'), 'click')
        expect(viewer.viewport.zoomBy).toHaveBeenNthCalledWith(1, 1.35)
        expect(viewer.viewport.zoomBy).toHaveBeenNthCalledWith(2, 0.74)
        expect(viewer.viewport.applyConstraints).toHaveBeenCalledTimes(2)
        expect(viewer.viewport.goHome).toHaveBeenCalledTimes(2)

        dispatchEvent(gallery, byId(gallery.document, 'lightbox-color-picker'), 'click')
        expect(gallery.images).toHaveLength(1)
        const sampleImage = required(gallery.images[0], 'image')
        expect(sampleImage.src).toBe('blob:mock-image')
        sampleImage.onload?.()
        const colorStatus = byId(gallery.document, 'lightbox-color-status')
        expect(colorStatus.textContent).toBe('Pick a pixel')

        dispatchEvent(gallery, viewerElement, 'click', {clientX: -5, clientY: -5})
        expect(colorStatus.textContent).toBe('Pick inside the image')

        dispatchEvent(gallery, viewerElement, 'pointermove', {clientX: 10, clientY: 10})
        dispatchEvent(gallery, viewerElement, 'click', {clientX: 10, clientY: 10})
        const copyColorButton = gallery.document.getElementById('lightbox-color-copy') as HTMLButtonElement
        expect(copyColorButton.dataset.color).toBe('#0C2238')
        expect(copyColorButton.disabled).toBe(false)

        dispatchEvent(gallery, copyColorButton, 'click')
        await vi.waitFor(() => expect(gallery.clipboard.writeText).toHaveBeenCalledWith('#0C2238'))
        await vi.waitFor(() => expect(colorStatus.textContent).toBe('Copied #0C2238'))

        const rejection = Promise.withResolvers<void>()
        vi.stubGlobal('navigator', {clipboard: {writeText: vi.fn(() => rejection.promise)}})
        dispatchEvent(gallery, copyColorButton, 'click')
        rejection.reject(new Error('Clipboard denied'))
        await vi.waitFor(() => expect(colorStatus.textContent).toBe('Copy unavailable'))

        dispatchEvent(gallery, byId(gallery.document, 'lightbox-close'), 'click')
        expect(lightbox.open).toBe(false)
        expect(viewer.destroy).toHaveBeenCalled()
        expect(gallery.locations.hash).toBe('#tab=Main')
        expect(pushState).not.toHaveBeenCalled()
        expect(replaceState).not.toHaveBeenCalled()
    })

    it('handles viewer setup failures, gif overlays, open failures, and missing lightbox elements', async () => {
        const gallery = createHarness({hash: '#tab=Main'})
        gallery.start()
        vi.stubGlobal('window', Object.assign(gallery.window, {OpenSeadragon: undefined}))
        const target = gallery.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-media') as EventTarget
        dispatchEvent(gallery, target, 'click')
        await vi.waitFor(() =>
            expect(gallery.document.getElementById('lightbox-viewer-wrap')?.classList.contains('viewer-unavailable')).toBe(true),
        )
        expect(gallery.document.getElementById('lightbox-color-status')?.textContent).toBe('Viewer unavailable')
        dispatchEvent(gallery, byId(gallery.document, 'lightbox-close'), 'click')
        gallery.dispose?.()
        gallery.dispose = null

        const throwingGallery = createHarness({hash: '#tab=Main'})
        throwingGallery.start()
        throwingGallery.window.OpenSeadragon = () => {
            throw new Error('viewer failed')
        }
        const throwingTarget = throwingGallery.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-media') as EventTarget
        dispatchEvent(throwingGallery, throwingTarget, 'click')
        await vi.waitFor(() =>
            expect(throwingGallery.document.getElementById('lightbox-color-status')?.textContent).toBe('Image unavailable'),
        )
        throwingGallery.dispose?.()
        throwingGallery.dispose = null

        const gifGallery = createHarness({hash: '#tab=Main'})
        gifGallery.start()
        const gifMedia = gifGallery.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-image') as HTMLElement
        gifMedia.dataset.originalUrl = 'https://media.test/characters/u/c/media/media-1/sfw/original.gif'
        dispatchEvent(gifGallery, required(gifMedia.closest('.gallery-media'), 'gallery media'), 'click')
        await vi.waitFor(() => expect(gifGallery.viewers()).toHaveLength(1))
        const gifViewer = required(gifGallery.viewers()[0], 'viewer')
        gifViewer.handlers.open?.[0]?.()
        expect(gifViewer.viewport.imageToViewportRectangle).toHaveBeenCalled()
        expect(gifViewer.addOverlay).toHaveBeenCalled()
        expect(gifGallery.document.getElementById('lightbox-gif')).toBeTruthy()
        gifViewer.handlers['open-failed']?.[0]?.()
        expect(gifGallery.document.getElementById('lightbox-color-status')?.textContent).toBe('Image unavailable')
        gifViewer.handlers['tile-drawn']?.[0]?.()
        expect(gifViewer.handlers['tile-drawn']).toHaveLength(1)

        const noLightbox = createHarness({hash: '#tab=Main', includeLightbox: false})
        noLightbox.start()
        const noLightboxTarget = noLightbox.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-media') as EventTarget
        dispatchEvent(noLightbox, noLightboxTarget, 'click')
        await vi.waitFor(() => expect(noLightbox.fetchMock).toHaveBeenCalled())
        expect(URL.revokeObjectURL).toHaveBeenCalled()
    })

    it('handles color sampler errors and stale or unavailable color-copy feedback', async () => {
        const gallery = createHarness({hash: '#tab=Main'})
        gallery.start()
        await openFirstLightbox(gallery)
        dispatchEvent(gallery, byId(gallery.document, 'lightbox-color-picker'), 'click')
        const image = required(gallery.images[0], 'image')
        image.onerror?.()
        expect(gallery.document.getElementById('lightbox-color-status')?.textContent).toBe('Color sampling unavailable')
        expect(gallery.document.getElementById('lightbox-color-picker')?.hasAttribute('aria-disabled')).toBe(true)
        expect((gallery.document.getElementById('lightbox-color-picker') as HTMLButtonElement).disabled).toBe(true)

        const copyButton = gallery.document.getElementById('lightbox-color-copy') as HTMLButtonElement
        const status = byId(gallery.document, 'lightbox-color-status')
        copyButton.dataset.color = '#FFFFFF'
        const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')?.value
        vi.stubGlobal('navigator', {})
        dispatchEvent(gallery, copyButton, 'click')
        expect(status.textContent).toBe('Copy unavailable')
        if (originalNavigator) vi.stubGlobal('navigator', originalNavigator)

        const deferred = Promise.withResolvers<void>()
        vi.stubGlobal('navigator', {clipboard: {writeText: vi.fn(() => deferred.promise)}})
        dispatchEvent(gallery, copyButton, 'click')
        dispatchEvent(gallery, byId(gallery.document, 'lightbox-close'), 'click')
        deferred.resolve()
        await Promise.resolve()
        expect(status.textContent).toBe('Copy unavailable')

        const stale = createHarness({hash: '#tab:Main'})
        stale.start()
        vi.stubGlobal('navigator', {clipboard: {writeText: vi.fn(async () => {})}})
        await openFirstLightbox(stale)
        dispatchEvent(stale, byId(stale.document, 'lightbox-color-picker'), 'click')
        required(stale.images[0], 'image').onload?.()
        dispatchEvent(stale, byId(stale.document, 'lightbox-viewer'), 'click', {clientX: 10, clientY: 10})
        dispatchEvent(stale, byId(stale.document, 'lightbox-color-copy'), 'click')
        await vi.waitFor(() => expect(stale.document.getElementById('lightbox-color-status')?.textContent).toBe('Copied #0C2238'))

        const disposed = createHarness({hash: '#tab:Main'})
        disposed.start()
        await openFirstLightbox(disposed)
        dispatchEvent(disposed, byId(disposed.document, 'lightbox-color-picker'), 'click')
        required(disposed.images[0], 'image').onload?.()
        dispatchEvent(disposed, byId(disposed.document, 'lightbox-viewer'), 'click', {clientX: 10, clientY: 10})
        const disposedStatus = byId(disposed.document, 'lightbox-color-status')
        expect(disposedStatus.textContent).toBe('Color selected')
        const pendingDisposed = Promise.withResolvers<void>()
        vi.stubGlobal('navigator', {clipboard: {writeText: vi.fn(() => pendingDisposed.promise)}})
        dispatchEvent(disposed, byId(disposed.document, 'lightbox-color-copy'), 'click')
        disposed.dispose?.()
        disposed.dispose = null
        pendingDisposed.resolve()
        await Promise.resolve()
        expect(disposedStatus.textContent).toBe('Color selected')

        const cancelled = createHarness({hash: '#tab:Main'})
        cancelled.start()
        await openFirstLightbox(cancelled)
        dispatchEvent(cancelled, byId(cancelled.document, 'lightbox-color-picker'), 'click')
        const cancelledImage = required(cancelled.images[0], 'image')
        expect(cancelledImage.src).toBe('blob:mock-image')
        dispatchEvent(cancelled, byId(cancelled.document, 'lightbox-close'), 'click')
        expect(cancelledImage.onload).toBeNull()
        expect(cancelledImage.src).toBe('')

        const canvasError = createHarness({hash: '#tab:Main'})
        canvasError.start()
        await openFirstLightbox(canvasError)
        const sampleContext = required(canvasError.contexts[1], 'canvas context') as {getImageData: ReturnType<typeof vi.fn>}
        sampleContext.getImageData = vi.fn(() => {
            throw new Error('tainted canvas')
        })
        dispatchEvent(canvasError, byId(canvasError.document, 'lightbox-color-picker'), 'click')
        required(canvasError.images[0], 'image').onload?.()
        expect(byId(canvasError.document, 'lightbox-color-status').textContent).toBe('Color sampling unavailable')

        const pickError = createHarness({hash: '#tab:Main'})
        pickError.start()
        await openFirstLightbox(pickError)
        dispatchEvent(pickError, byId(pickError.document, 'lightbox-color-picker'), 'click')
        required(pickError.images[0], 'image').onload?.()
        const pickContext = required(pickError.contexts[1], 'canvas context') as {drawImage: ReturnType<typeof vi.fn>}
        pickContext.drawImage.mockImplementationOnce(() => {
            throw new Error('draw failed')
        })
        dispatchEvent(pickError, byId(pickError.document, 'lightbox-viewer'), 'click', {clientX: 10, clientY: 10})
        expect(byId(pickError.document, 'lightbox-color-status').textContent).toBe('Color sampling unavailable')
    })

    it('handles keyboard, drag, long-press, and context-menu actions with stale action guards', async () => {
        const gallery = createHarness({hash: '#tab=Main'})
        gallery.start()
        const image = gallery.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-image') as HTMLElement
        const media = image.closest('.gallery-media') as HTMLElement
        const menu = gallery.document.getElementById('gallery-context-menu') as HTMLElement

        const prevented = dispatchEvent(gallery, media, 'dragstart')
        expect(prevented.defaultPrevented).toBe(true)
        dispatchEvent(gallery, media, 'keydown', {key: 'a'})
        dispatchEvent(gallery, media, 'keydown', {key: 'Enter'})
        await vi.waitFor(() => expect(gallery.viewers()).toHaveLength(1))
        dispatchEvent(gallery, byId(gallery.document, 'lightbox-close'), 'click')

        dispatchEvent(gallery, media, 'pointerdown', {pointerType: 'touch', clientX: 20, clientY: 20})
        expect(gallery.timeouts.size).toBe(1)
        gallery.runTimeouts()
        expect(menu.hidden).toBe(false)
        expect(menu.style.visibility).toBe('')
        expect(image.dataset.longPressTriggered).toBe('true')
        dispatchEvent(gallery, media, 'click')
        expect(gallery.viewers()).toHaveLength(1)

        dispatchEvent(gallery, media, 'contextmenu', {clientX: 20, clientY: 20})
        expect(menu.hidden).toBe(false)
        dispatchEvent(gallery, query(gallery.document, '[data-gallery-context-action="open"]'), 'click')
        expect(gallery.window.open).toHaveBeenCalledWith(
            'https://media.test/characters/u/c/media/media-1/sfw/original.jpg',
            '_blank',
            'noopener,noreferrer',
        )

        dispatchEvent(gallery, media, 'contextmenu', {clientX: 20, clientY: 20})
        dispatchEvent(gallery, query(gallery.document, '[data-gallery-context-action="download"]'), 'click')
        await vi.waitFor(() => expect(gallery.links).toHaveLength(1))
        const downloadLink = required(gallery.links[0], 'download link')
        expect(downloadLink.getAttribute('href')).toBe('blob:mock-image')
        expect(downloadLink.getAttribute('download')).toBe('artist-one.jpg')
        expect(downloadLink.click).toHaveBeenCalledOnce()

        dispatchEvent(gallery, media, 'contextmenu', {clientX: 20, clientY: 20})
        dispatchEvent(gallery, query(gallery.document, '[data-gallery-context-action="copy"]'), 'click')
        await vi.waitFor(() => expect(gallery.clipboard.write).toHaveBeenCalledTimes(1))

        const mimeCases = [
            ['original.gif', 'image/gif'],
            ['original.webp', 'image/webp'],
            ['original.avif', 'image/avif'],
            ['original.png', 'image/png'],
        ]
        let copyCalls = 1
        for (const [filename, mimeType] of mimeCases) {
            image.dataset.originalUrl = `https://media.test/characters/u/c/media/media-1/sfw/${filename}`
            copyCalls += 1
            dispatchEvent(gallery, media, 'contextmenu', {clientX: 20, clientY: 20})
            dispatchEvent(gallery, query(gallery.document, '[data-gallery-context-action="copy"]'), 'click')
            await vi.waitFor(() => expect(gallery.clipboard.write).toHaveBeenCalledTimes(copyCalls))
            const writeCalls = gallery.clipboard.write.mock.calls as unknown as Array<[Array<{items: Record<string, Blob>}>]>
            const item = required(writeCalls.at(-1)?.[0]?.[0], 'clipboard item')
            expect(Object.keys(item.items)).toEqual([mimeType])
        }

        dispatchEvent(gallery, media, 'contextmenu', {clientX: 20, clientY: 20})
        dispatchEvent(gallery, gallery.document.body, 'pointerdown')
        expect(menu.hidden).toBe(true)
        dispatchEvent(gallery, media, 'contextmenu', {clientX: 20, clientY: 20})
        dispatchEvent(gallery, gallery.document.body, 'keydown', {key: 'Escape'})
        expect(menu.hidden).toBe(true)
        dispatchEvent(gallery, media, 'pointerdown', {pointerType: 'touch', clientX: 20, clientY: 20})
        dispatchEvent(gallery, media, 'pointermove', {pointerType: 'touch', clientX: 50, clientY: 50})
        expect(gallery.timeouts.size).toBe(0)
        dispatchEvent(gallery, media, 'pointerdown', {pointerType: 'touch', clientX: 20, clientY: 20})
        dispatchEvent(gallery, media, 'pointerup', {pointerType: 'touch'})
        dispatchEvent(gallery, media, 'pointercancel', {pointerType: 'touch'})
        dispatchEvent(gallery, media, 'click', {shiftKey: true})
        expect(menu.hidden).toBe(true)

        gallery.window.ClipboardItem = undefined
        image.dataset.originalUrl = 'https://media.test/characters/u/c/media/media-1/sfw/fallback.webp'
        dispatchEvent(gallery, media, 'contextmenu', {clientX: 20, clientY: 20})
        dispatchEvent(gallery, query(gallery.document, '[data-gallery-context-action="copy"]'), 'click')
        await vi.waitFor(() =>
            expect(gallery.clipboard.writeText).toHaveBeenCalledWith('https://media.test/characters/u/c/media/media-1/sfw/fallback.webp'),
        )
    })

    it('handles request reuse, retries, errors, bodyless responses, cancellation, and disposal', async () => {
        const gallery = createHarness({hash: '#tab:Main'})
        let resolveFetch: ((value: unknown) => void) | undefined
        gallery.fetchMock.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolveFetch = resolve
                }),
        )
        gallery.start()
        const image = gallery.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-image') as HTMLElement
        const media = image.closest('.gallery-media') as HTMLElement
        dispatchEvent(gallery, media, 'click')
        dispatchEvent(gallery, media, 'click')
        expect(gallery.fetchMock).toHaveBeenCalledTimes(1)
        resolveFetch?.(createResponse([new Uint8Array([1, 2, 3, 4])]))
        await vi.waitFor(() => expect(gallery.viewers()).toHaveLength(1))
        const firstViewer = required(gallery.viewers()[0], 'viewer')
        const secondImage = gallery.document.querySelectorAll('[data-gallery-tab-panel="Main"] .gallery-image')[1] as HTMLElement
        dispatchEvent(gallery, required(secondImage.closest('.gallery-media'), 'gallery media'), 'click')
        await vi.waitFor(() => expect(gallery.viewers()).toHaveLength(2))
        expect(firstViewer.destroy).toHaveBeenCalled()
        dispatchEvent(gallery, byId(gallery.document, 'lightbox-close'), 'click')

        const bodyless = createHarness({hash: '#tab=Main'})
        bodyless.fetchMock.mockResolvedValueOnce({
            blob: async () => new Blob([new Uint8Array([1, 2, 3, 4])]),
            body: null,
            headers: new Headers({'content-length': '4', 'content-type': 'image/png'}),
            ok: true,
        })
        bodyless.start()
        const bodylessMedia = bodyless.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-media') as EventTarget
        dispatchEvent(bodyless, bodylessMedia, 'contextmenu', {clientX: 20, clientY: 20})
        dispatchEvent(bodyless, query(bodyless.document, '[data-gallery-context-action="download"]'), 'click')
        await vi.waitFor(() => expect(bodyless.fetchMock).toHaveBeenCalled())

        const retrying = createHarness({hash: '#tab:Main'})
        retrying.fetchMock.mockRejectedValue(new Error('offline'))
        retrying.start()
        const retryingMedia = retrying.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-media') as EventTarget
        dispatchEvent(retrying, retryingMedia, 'click')
        await vi.waitFor(() => expect(retrying.fetchMock).toHaveBeenCalledTimes(4))
        expect(retrying.document.querySelector('[data-gallery-loader-status]')?.textContent).toBe(
            'Unable to load the full-resolution image',
        )

        const cancelling = createHarness({hash: '#tab:Main'})
        const pendingReader = {
            cancel: vi.fn(() => Promise.reject(new Error('stream failed'))),
            read: vi.fn(() => new Promise(() => {})),
        }
        cancelling.fetchMock.mockResolvedValueOnce({
            body: {getReader: () => pendingReader},
            headers: new Headers({'content-length': '4', 'content-type': 'image/jpeg'}),
            ok: true,
        })
        cancelling.start()
        const cancellingMedia = cancelling.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-media') as EventTarget
        dispatchEvent(cancelling, cancellingMedia, 'click')
        await vi.waitFor(() => expect(cancelling.fetchMock).toHaveBeenCalled())
        await Promise.resolve()
        cancelling.dispose?.()
        cancelling.dispose = null
        expect(pendingReader.cancel).toHaveBeenCalled()
    })

    it('handles image load retries, fallback source errors, and NSFW persistence', async () => {
        const gallery = createHarness({hash: '#Main'})
        gallery.storage.set('myoc:guest-display-nsfw-media', 'true')
        gallery.start()
        expect(gallery.locations.hash).toBe('#Main')
        expect(gallery.document.querySelector('[data-display-nsfw-media]')?.textContent).toBe('Hide 18+ media')

        const image = gallery.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-image') as HTMLElement
        Object.defineProperty(image, 'complete', {configurable: true, value: false, writable: true})
        Object.defineProperty(image, 'naturalWidth', {configurable: true, value: 0, writable: true})
        dispatchEvent(gallery, image, 'error')
        expect(image.dataset.imageRetryCount).toBe('1')
        dispatchEvent(gallery, image, 'error')
        dispatchEvent(gallery, image, 'error')
        dispatchEvent(gallery, image, 'error')
        expect(image.closest('.gallery-media')?.classList.contains('image-loading')).toBe(false)

        dispatchEvent(gallery, image, 'load')
        expect(image.dataset.imageRetryCount).toBeUndefined()
        expect(image.closest('.gallery-media')?.classList.contains('image-loading')).toBe(false)

        image.dataset.sourceVersion = '1'
        dispatchEvent(gallery, image, 'error')
        image.dataset.sourceVersion = '3'
        dispatchEvent(gallery, image, 'error')

        const nsfwMedia = gallery.document.querySelector('[data-nsfw-toggle-target="true"]') as HTMLElement
        nsfwMedia.dataset.safePreviewUrl = 'https://media.test/nsfw-preview.webp'
        dispatchEvent(gallery, query(gallery.document, '[data-display-nsfw-media]'), 'click')
        dispatchEvent(gallery, query(gallery.document, '[data-display-nsfw-media]'), 'click')
        Object.defineProperty(image, 'complete', {configurable: true, value: true, writable: true})
        Object.defineProperty(image, 'naturalWidth', {configurable: true, value: 0, writable: true})
        dispatchEvent(gallery, query(gallery.document, '[data-display-nsfw-media]'), 'click')
        expect(image.dataset.nsfwHidden).toBe('false')

        const missingLightbox = createHarness({hash: '', includeLightbox: false, includeImages: true})
        missingLightbox.start()
        const nonMediaImage = missingLightbox.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-image') as HTMLElement
        nonMediaImage.dataset.originalUrl = 'not-media'
        const nonMediaTarget = nonMediaImage.closest('.gallery-media') as HTMLElement
        dispatchEvent(missingLightbox, nonMediaTarget, 'click')
        await vi.waitFor(() => expect(missingLightbox.fetchMock).toHaveBeenCalled())
        missingLightbox.dispose?.()
        missingLightbox.dispose = null

        const derivedBookmark = createHarness({hash: '#tab:Main'})
        const derivedReplaceState = vi.spyOn(derivedBookmark.history, 'replaceState')
        const derivedPushState = vi.spyOn(derivedBookmark.history, 'pushState')
        derivedBookmark.start()
        const derivedImage = derivedBookmark.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-image') as HTMLElement
        derivedImage.removeAttribute('data-bookmark-id')
        derivedImage.dataset.originalUrl = 'https://media.test/characters/u/c/media/media-2/sfw/original.jpg'
        dispatchEvent(derivedBookmark, required(derivedImage.closest('.gallery-media'), 'gallery media'), 'click')
        await vi.waitFor(() => expect(derivedBookmark.viewers()).toHaveLength(1))
        expect((derivedBookmark.document.getElementById('gallery-lightbox') as HTMLElement).dataset.bookmarkId).toBe('media-2:sfw')
        expect(derivedPushState).not.toHaveBeenCalled()
        expect(derivedReplaceState).not.toHaveBeenCalled()

        const dimensions = createHarness({hash: '#tab:Main'})
        dimensions.start()
        const dimensionImage = dimensions.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-image') as HTMLElement
        dimensionImage.removeAttribute('width')
        dimensionImage.removeAttribute('height')
        Object.defineProperty(dimensionImage, 'naturalWidth', {configurable: true, value: 0, writable: true})
        Object.defineProperty(dimensionImage, 'naturalHeight', {configurable: true, value: 0, writable: true})
        dispatchEvent(dimensions, required(dimensionImage.closest('.gallery-media'), 'gallery media'), 'click')
        await vi.waitFor(() => expect(dimensions.viewers()).toHaveLength(1))
        expect(byId(dimensions.document, 'lightbox-viewer').dataset.imageWidth).toBe('1')
        expect(byId(dimensions.document, 'lightbox-viewer').dataset.imageHeight).toBe('1')

        const invalidUrl = createHarness({hash: '#tab:Main', includeLightbox: false})
        invalidUrl.start()
        const invalidImage = invalidUrl.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-image') as HTMLElement
        invalidImage.dataset.originalUrl = 'http://['
        dispatchEvent(invalidUrl, required(invalidImage.closest('.gallery-media'), 'gallery media'), 'click')
        await vi.waitFor(() => expect(invalidUrl.fetchMock).toHaveBeenCalled())
        invalidUrl.dispose?.()
        invalidUrl.dispose = null

        const noToggle = createHarness({hash: '', allowNsfwToggle: false})
        noToggle.start()
        expect(noToggle.document.querySelector('[data-display-nsfw-media]')?.textContent).toBe('Load 18+ media')
    })

    it('opens image deep links read-only, falls back to the default tab, and handles disposal while requests are pending', async () => {
        const deepLink = createHarness({hash: '#tab=Concept+Art&image=media-3%3Asfw'})
        const deepLinkPushState = vi.spyOn(deepLink.history, 'pushState')
        const deepLinkReplaceState = vi.spyOn(deepLink.history, 'replaceState')
        deepLink.start()
        await vi.waitFor(() => expect(deepLink.viewers()).toHaveLength(1))
        expect(query(deepLink.document, '[data-gallery-tab-panel="Concept Art"]').hidden).toBe(false)
        expect(deepLink.locations.hash).toBe('#tab=Concept+Art&image=media-3%3Asfw')
        expect(deepLinkPushState).not.toHaveBeenCalled()
        expect(deepLinkReplaceState).not.toHaveBeenCalled()

        const nsfwDeepLink = createHarness({hash: '#image=media-1%3Ansfw'})
        nsfwDeepLink.start()
        await vi.waitFor(() => expect(nsfwDeepLink.viewers()).toHaveLength(1))
        expect(nsfwDeepLink.document.querySelector('[data-display-nsfw-media]')?.getAttribute('aria-pressed')).toBe('true')
        expect(nsfwDeepLink.locations.hash).toBe('#image=media-1%3Ansfw')

        const emptyHash = createHarness({hash: '#image=media-1%3Asfw'})
        emptyHash.start()
        await vi.waitFor(() => expect(emptyHash.viewers()).toHaveLength(1))
        emptyHash.locations.hash = ''
        dispatchEvent(emptyHash, emptyHash.window, 'hashchange')
        expect((emptyHash.document.getElementById('gallery-lightbox') as HTMLElement & {open: boolean}).open).toBe(false)

        const missingImage = createHarness({hash: '#image=missing%3Asfw'})
        missingImage.start()
        expect((missingImage.document.querySelector('[data-gallery-fullscreen-loader]') as HTMLElement | null)?.hidden).toBe(true)

        const hiddenBookmark = createHarness({hash: '#tab=Main'})
        hiddenBookmark.start()
        const hiddenImage = hiddenBookmark.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-image') as HTMLElement
        hiddenImage.dataset.nsfwHidden = 'true'
        hiddenBookmark.locations.hash = '#image=media-1%3Asfw'
        dispatchEvent(hiddenBookmark, hiddenBookmark.window, 'hashchange')
        expect(query(hiddenBookmark.document, '[data-gallery-fullscreen-loader]').hidden).toBe(true)

        const legacyTabHash = createHarness({hash: '#Main'})
        legacyTabHash.start()
        expect(legacyTabHash.locations.hash).toBe('#Main')
        expect((legacyTabHash.document.querySelector('input[value="Main"]') as HTMLInputElement).checked).toBe(true)

        const fallbackTab = createHarness({hash: '#zoom=2'})
        fallbackTab.start()
        for (const input of fallbackTab.document.querySelectorAll('input[name="gallery-sort"]')) {
            ;(input as HTMLInputElement).checked = false
            input.removeAttribute('checked')
        }
        query(fallbackTab.document, '[data-gallery-tab-panel="Concept Art"]').hidden = true
        query(fallbackTab.document, '[data-gallery-tab-panel="Main"]').hidden = false
        const fallbackMedia = fallbackTab.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-media') as EventTarget
        dispatchEvent(fallbackTab, fallbackMedia, 'click')
        await vi.waitFor(() => expect(fallbackTab.viewers()).toHaveLength(1))
        expect(fallbackTab.locations.hash).toBe('#zoom=2')

        const pending = createHarness({hash: '#tab:Main'})
        let resolvePending: ((value: unknown) => void) | undefined
        pending.fetchMock.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    resolvePending = resolve
                }),
        )
        pending.start()
        const pendingMedia = pending.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-media') as EventTarget
        dispatchEvent(pending, pendingMedia, 'click')
        await vi.waitFor(() => expect(pending.fetchMock).toHaveBeenCalled())
        pending.dispose?.()
        pending.dispose = null
        resolvePending?.(createResponse([new Uint8Array([1, 2, 3, 4])]))
        expect(pending.viewers()).toHaveLength(0)

        const opened = createHarness({hash: '#image=media-1%3Asfw'})
        opened.start()
        await vi.waitFor(() => expect(opened.viewers()).toHaveLength(1))
        const viewer = required(opened.viewers()[0], 'viewer')
        opened.dispose?.()
        opened.dispose = null
        expect(viewer.destroy).toHaveBeenCalled()
        expect((opened.document.getElementById('gallery-lightbox') as HTMLElement & {open: boolean}).open).toBe(false)
    })

    it('applies saved deep-link viewport values after opening without history writes', async () => {
        const saved = createHarness({hash: '#image=media-1%3Asfw&zoom=2&x=0.25&y=0.75'})
        const savedPushState = vi.spyOn(saved.history, 'pushState')
        const savedReplaceState = vi.spyOn(saved.history, 'replaceState')
        saved.start()
        await vi.waitFor(() => expect(saved.viewers()).toHaveLength(1))
        const savedViewer = required(saved.viewers()[0], 'viewer')
        savedViewer.handlers.open?.[0]?.()
        expect(savedViewer.viewport.zoomTo).toHaveBeenCalledWith(2, null, true)
        expect(savedViewer.viewport.panTo).toHaveBeenCalledWith(expect.objectContaining({x: 0.25, y: 0.75}), true)
        expect(savedViewer.viewport.goHome).not.toHaveBeenCalled()
        expect(saved.locations.hash).toBe('#image=media-1%3Asfw&zoom=2&x=0.25&y=0.75')
        expect(savedPushState).not.toHaveBeenCalled()
        expect(savedReplaceState).not.toHaveBeenCalled()

        dispatchEvent(saved, byId(saved.document, 'lightbox-close'), 'click')
        const secondImage = saved.document.querySelectorAll('[data-gallery-tab-panel="Main"] .gallery-image')[1] as HTMLElement
        dispatchEvent(saved, required(secondImage.closest('.gallery-media'), 'gallery media'), 'click')
        await vi.waitFor(() => expect(saved.viewers()).toHaveLength(2))
        const secondViewer = required(saved.viewers()[1], 'viewer')
        secondViewer.handlers.open?.[0]?.()
        expect(secondViewer.viewport.goHome).toHaveBeenCalledWith(true)
        expect(secondViewer.viewport.zoomTo).not.toHaveBeenCalled()
        expect(secondViewer.viewport.panTo).not.toHaveBeenCalled()

        const sameImage = createHarness({hash: '#image=media-1%3Asfw&zoom=2'})
        sameImage.start()
        await vi.waitFor(() => expect(sameImage.viewers()).toHaveLength(1))
        const sameViewer = required(sameImage.viewers()[0], 'viewer')
        sameViewer.handlers.open?.[0]?.()
        expect(sameViewer.viewport.zoomTo).toHaveBeenCalledWith(2, null, true)
        sameViewer.viewport.zoomTo.mockClear()
        dispatchEvent(sameImage, sameImage.window, 'hashchange')
        expect(sameViewer.viewport.zoomTo).not.toHaveBeenCalled()
        sameImage.locations.hash = '#image=media-1%3Asfw&zoom=3'
        dispatchEvent(sameImage, sameImage.window, 'hashchange')
        expect(sameImage.viewers()).toHaveLength(1)
        expect(sameViewer.destroy).not.toHaveBeenCalled()
        expect(sameViewer.viewport.zoomTo).toHaveBeenCalledWith(3, null, true)
        sameImage.locations.hash = '#image=media-1%3Asfw'
        dispatchEvent(sameImage, sameImage.window, 'hashchange')
        expect(sameViewer.viewport.goHome).toHaveBeenCalledWith(true)

        const zoomOnly = createHarness({hash: '#image=media-1%3Asfw&zoom=1.5'})
        zoomOnly.start()
        await vi.waitFor(() => expect(zoomOnly.viewers()).toHaveLength(1))
        const zoomViewer = required(zoomOnly.viewers()[0], 'viewer')
        zoomViewer.handlers.open?.[0]?.()
        expect(zoomViewer.viewport.zoomTo).toHaveBeenCalledWith(1.5, null, true)
        expect(zoomViewer.viewport.panTo).not.toHaveBeenCalled()
        expect(zoomViewer.viewport.goHome).not.toHaveBeenCalled()

        const panOnly = createHarness({hash: '#image=media-1%3Asfw&x=0.25&y=0.75'})
        panOnly.start()
        await vi.waitFor(() => expect(panOnly.viewers()).toHaveLength(1))
        const panViewer = required(panOnly.viewers()[0], 'viewer')
        panViewer.handlers.open?.[0]?.()
        expect(panViewer.viewport.panTo).toHaveBeenCalledWith(expect.objectContaining({x: 0.25, y: 0.75}), true)
        expect(panViewer.viewport.zoomTo).not.toHaveBeenCalled()
        expect(panViewer.viewport.goHome).not.toHaveBeenCalled()

        const invalid = createHarness({hash: '#image=media-1%3Asfw&zoom=not-a-number&x=0.5&y='})
        invalid.start()
        await vi.waitFor(() => expect(invalid.viewers()).toHaveLength(1))
        const invalidViewer = required(invalid.viewers()[0], 'viewer')
        invalidViewer.handlers.open?.[0]?.()
        expect(invalidViewer.viewport.zoomTo).not.toHaveBeenCalled()
        expect(invalidViewer.viewport.panTo).not.toHaveBeenCalled()
        expect(invalidViewer.viewport.goHome).toHaveBeenCalledWith(true)
    })

    it('resolves bookmark identifiers and deep-link transitions without history writes', async () => {
        const noMedia = createHarness({hash: '#tab:Main'})
        const noMediaPushState = vi.spyOn(noMedia.history, 'pushState')
        const noMediaReplaceState = vi.spyOn(noMedia.history, 'replaceState')
        noMedia.start()
        const noMediaImage = noMedia.document.querySelector('[data-gallery-tab-panel="Main"] .gallery-image') as HTMLElement
        noMediaImage.removeAttribute('data-bookmark-id')
        noMediaImage.dataset.originalUrl = 'https://media.test/not-media/original.jpg'
        dispatchEvent(noMedia, required(noMediaImage.closest('.gallery-media'), 'gallery media'), 'click')
        await vi.waitFor(() => expect(noMedia.viewers()).toHaveLength(1))
        expect((noMedia.document.getElementById('gallery-lightbox') as HTMLElement).dataset.bookmarkId).toBe('')
        expect(noMediaPushState).not.toHaveBeenCalled()
        expect(noMediaReplaceState).not.toHaveBeenCalled()

        const transitions = createHarness({hash: '#tab=Concept+Art&image=media-3%3Asfw'})
        transitions.start()
        await vi.waitFor(() => expect(transitions.viewers()).toHaveLength(1))
        const firstViewer = required(transitions.viewers()[0], 'viewer')
        dispatchEvent(transitions, transitions.window, 'hashchange')
        expect(firstViewer.destroy).not.toHaveBeenCalled()
        expect(transitions.viewers()).toHaveLength(1)

        transitions.locations.hash = '#tab=Main&image=media-2%3Asfw'
        dispatchEvent(transitions, transitions.window, 'hashchange')
        await vi.waitFor(() => expect(transitions.viewers()).toHaveLength(2))
        expect(firstViewer.destroy).toHaveBeenCalled()
        expect((transitions.document.getElementById('gallery-lightbox') as HTMLElement).dataset.bookmarkId).toBe('media-2:sfw')

        const noPanelAttribute = createHarness({hash: '#tab:Main'})
        noPanelAttribute.start()
        query(noPanelAttribute.document, '[data-gallery-tab-panel="Main"]').removeAttribute('data-gallery-tab-panel')
        noPanelAttribute.locations.hash = '#image=media-2%3Asfw'
        dispatchEvent(noPanelAttribute, noPanelAttribute.window, 'hashchange')
        await vi.waitFor(() => expect(noPanelAttribute.viewers()).toHaveLength(1))

        const noLightbox = createHarness({hash: '#image=media-2%3Asfw', includeLightbox: false})
        noLightbox.start()
        await vi.waitFor(() => expect(noLightbox.fetchMock).toHaveBeenCalled())
        expect(noLightbox.viewers()).toHaveLength(0)

        const nsfwFallback = createHarness({hash: '#tab:Main'})
        nsfwFallback.start()
        const nsfwMedia = nsfwFallback.document.querySelector('[data-nsfw-toggle-target="true"]') as HTMLElement
        const nsfwImage = nsfwMedia.querySelector('.gallery-image') as HTMLElement
        const nsfwToggle = query(nsfwFallback.document, '[data-display-nsfw-media]')
        nsfwMedia.removeAttribute('data-safe-bookmark-id')
        dispatchEvent(nsfwFallback, nsfwToggle, 'click')
        expect(nsfwImage.dataset.bookmarkId).toBe('media-1:nsfw')
        dispatchEvent(nsfwFallback, nsfwToggle, 'click')
        expect(nsfwImage.dataset.bookmarkId).toBe('media-1:nsfw')
        nsfwImage.removeAttribute('data-bookmark-id')
        nsfwMedia.removeAttribute('data-nsfw-bookmark-id')
        dispatchEvent(nsfwFallback, nsfwToggle, 'click')
        expect(nsfwImage.dataset.bookmarkId).toBe('')
    })

    it('ignores a queued disposal close from the previous gallery controller', async () => {
        const first = createHarness({deferClose: true, hash: '#tab:Main'})
        first.start()
        await openFirstLightbox(first)
        first.dispose?.()
        first.dispose = null

        const second = createHarness({
            deferClose: true,
            dom: {document: first.document, window: first.window},
            hash: '#tab:Main',
        })
        second.start()
        const {lightbox, viewer} = await openFirstLightbox(second)
        expect(lightbox.open).toBe(true)

        first.flushCloseEvents()
        expect(lightbox.open).toBe(true)
        expect(viewer.destroy).not.toHaveBeenCalled()
    })

    it('handles missing and non-object history state without SvelteKit metadata', () => {
        const missingState = createHarness({hash: ''})
        missingState.history.state = null as unknown as Record<string, unknown>
        missingState.start()
        expect(missingState.locations.hash).toBe('#tab=Main')
        expect(missingState.history.state).toEqual({})

        const legacyState = createHarness({hash: ''})
        legacyState.history.state = 'legacy' as unknown as Record<string, unknown>
        legacyState.start()
        expect(legacyState.locations.hash).toBe('#tab=Main')
        expect(legacyState.history.state).toEqual({})
    })
})
