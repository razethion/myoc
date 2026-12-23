import {parseHTML} from 'linkedom'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {initCharacterSettings} from './characterSettings.mjs'

type DomWindow = EventTarget & {
    Event: typeof Event
    setTimeout: (callback: () => void, ms: number) => number
    clearTimeout: (id: number) => void
    innerHeight: number
    scrollBy: ReturnType<typeof vi.fn>
    location: {assign: ReturnType<typeof vi.fn>}
    myocUploadCenter?: {track: (result: unknown, options: TrackOptions) => void}
}

type TrackOptions = {onFailed: (error: Error) => void; onReady: (result: unknown) => void}

type FakeXhrInstance = {
    status: number
    responseText: string
    upload: {onprogress: null | ((event: {lengthComputable: boolean; loaded: number; total: number}) => void)}
    onload: null | (() => void)
    onerror: null | ((event: {type: string}) => void)
    onabort: null | ((event: {type: string}) => void)
    ontimeout: null | ((event: {type: string}) => void)
    open: ReturnType<typeof vi.fn>
    setRequestHeader: ReturnType<typeof vi.fn>
    withCredentials: boolean
    timeout: number
    sentChunks: unknown[]
}

type XhrReply = (xhr: FakeXhrInstance) => void

type Harness = {
    bitmapClose: ReturnType<typeof vi.fn>
    bitmapFails: boolean
    bitmapHeight: number
    bitmapWidth: number
    cropperInstances: FakeCropperInstance[]
    document: Document & {elementFromPoint: (x: number, y: number) => Element | null}
    fetchMock: ReturnType<typeof vi.fn> & {
        routes: Array<{method: string; url: string; response: (request: {method?: string; signal?: AbortSignal}) => unknown}>
    }
    pointTarget: Element | null
    timeouts: Map<number, {callback: () => void; ms: number}>
    toBlobValue: Blob | null
    trackOptions: TrackOptions | null
    window: DomWindow
    xhrRequests: Array<{chunk: unknown; url: string; xhr: FakeXhrInstance}>
    queueXhr: (reply: XhrReply) => void
}

type FakeCropperInstance = {
    destroyed: boolean
    selectionChanges: number[][]
    destroy: () => void
    getCropperCanvas: () => unknown
    getCropperImage: () => unknown
    getCropperSelection: () => unknown
}

type TestMedia = Parameters<typeof initCharacterSettings>[0]['media'][number]
type TestTab = Parameters<typeof initCharacterSettings>[0]['galleryTabs'][number]
type TestOptions = Parameters<typeof initCharacterSettings>[0]

const pageMarkup = `<!doctype html><html><body>
<main>
    <img data-character-profile-image-preview src="/profile.webp"/>
    <h1 data-character-title>Raz</h1>
    <a data-character-view-link href="/u/demo/Raz">View Character</a>
    <button id="delete-character-button" type="button">Delete Character</button>
    <form id="character-settings-form">
        <input id="character-profile-photo" type="file"/>
        <div data-character-profile-cropper class="hidden">
            <img data-character-profile-crop-image/>
        </div>
        <input id="character-name" type="text" value="Raz"/>
        <textarea id="character-description"></textarea>
        <button id="bulk-upload-images" type="button">Bulk Upload</button>
        <button id="upload-media-button" type="button">Upload Image</button>
        <div id="all-media-count">0 media</div>
        <div id="all-media-pool"></div>
        <div id="gallery-tag-tabs" role="tablist"></div>
        <h4 id="active-gallery-tag-title">Default</h4>
        <p id="active-gallery-tag-meta">0 rows / 0 images</p>
        <button id="move-active-gallery-tab-left" type="button"></button>
        <button id="move-active-gallery-tab-right" type="button"></button>
        <button id="rename-active-gallery-tab" type="button"></button>
        <button id="delete-active-gallery-tab" type="button"></button>
        <div id="gallery-rows"></div>
        <button id="save-character-settings" type="submit">Save Changes</button>
        <p hidden id="save-character-settings-warning"></p>
    </form>
    <dialog id="upload-image-modal">
        <form id="upload-image-form">
            <div data-upload-sfw-preview>No SFW image selected</div>
            <input id="gallery-image-sfw-file" type="file"/>
            <div data-upload-nsfw-preview>No NSFW image selected</div>
            <input id="gallery-image-nsfw-file" type="file"/>
            <input id="gallery-image-sfw-artist" type="text"/>
            <input id="gallery-image-nsfw-artist" type="text"/>
            <button data-close-upload-modal type="button">Cancel</button>
            <button type="submit">Add Image</button>
        </form>
    </dialog>
    <dialog id="bulk-upload-modal">
        <form id="bulk-upload-form">
            <input id="bulk-gallery-image-files" type="file" multiple/>
            <div id="bulk-upload-list"></div>
            <button data-close-bulk-upload-modal type="button">Cancel</button>
            <button type="submit">Add Images</button>
        </form>
    </dialog>
    <dialog id="bulk-upload-progress-modal">
        <p id="bulk-upload-progress-summary">Preparing upload</p>
        <progress id="bulk-upload-progress-bar" max="100" value="0"></progress>
        <p id="bulk-upload-progress-detail">Waiting to upload</p>
        <button hidden id="bulk-upload-progress-close" type="button">Close</button>
    </dialog>
    <dialog id="gallery-tag-modal">
        <form id="gallery-tag-form">
            <input id="gallery-tag-name" type="text"/>
            <button data-close-gallery-tag-modal type="button">Cancel</button>
            <button type="submit">Add Tab</button>
        </form>
    </dialog>
    <dialog id="rename-gallery-tag-modal">
        <form id="rename-gallery-tag-form">
            <input id="rename-gallery-tag-name" type="text"/>
            <button data-close-rename-gallery-tag-modal type="button">Cancel</button>
            <button type="submit">Rename Tab</button>
        </form>
    </dialog>
    <dialog id="delete-gallery-tag-modal">
        <button data-cancel-delete-gallery-tag type="button">Cancel</button>
        <button data-confirm-delete-gallery-tag type="button">Delete Tab</button>
    </dialog>
    <dialog id="delete-media-modal">
        <button data-cancel-delete-media type="button">Cancel</button>
        <button data-confirm-delete-media type="button">Delete Media</button>
    </dialog>
    <dialog id="edit-image-artist-modal">
        <form id="edit-image-artist-form">
            <div data-edit-sfw-preview>No SFW image uploaded</div>
            <input id="edit-gallery-image-sfw-file" type="file"/>
            <button data-remove-edit-sfw type="button">Remove SFW Image</button>
            <div data-edit-nsfw-preview>No NSFW image uploaded</div>
            <input id="edit-gallery-image-nsfw-file" type="file"/>
            <button data-remove-edit-nsfw type="button">Remove NSFW Image</button>
            <input id="edit-gallery-image-sfw-artist" type="text"/>
            <input id="edit-gallery-image-nsfw-artist" type="text"/>
            <button data-close-edit-artist-modal type="button">Cancel</button>
            <button type="submit">Save Image</button>
        </form>
    </dialog>
    <dialog id="delete-character-modal">
        <form id="delete-character-form">
            <input id="delete-character-confirm-name" type="text"/>
            <input id="delete-confirm-permanent" type="checkbox"/>
            <input id="delete-confirm-final" type="checkbox"/>
            <button data-close-delete-modal type="button">Cancel</button>
            <button disabled id="confirm-delete-character" type="submit">Delete Character</button>
        </form>
    </dialog>
    <div data-character-settings-toast-region></div>
</main>
</body></html>`

function revisionOf(media: TestMedia): string {
    return JSON.stringify([media.sfwImageKey, media.nsfwImageKey, media.sfwArtist, media.nsfwArtist])
}

function mediaItem(id: string, overrides: Partial<TestMedia> = {}): TestMedia {
    return {
        id,
        nsfwArtist: '',
        nsfwBlurContentType: 'image/webp',
        nsfwBlurImageKey: null,
        nsfwContentType: null,
        nsfwHeight: null,
        nsfwImageKey: null,
        nsfwImageUrl: null,
        nsfwPreviewAnimated: false,
        nsfwPreviewContentType: 'image/webp',
        nsfwPreviewHeight: null,
        nsfwPreviewImageKey: null,
        nsfwPreviewImageUrl: null,
        nsfwPreviewWidth: null,
        nsfwWidth: null,
        sfwArtist: '',
        sfwContentType: 'image/png',
        sfwHeight: 600,
        sfwImageKey: `${id}-sfw`,
        sfwImageUrl: `https://media.test/${id}-sfw.png`,
        sfwPreviewAnimated: false,
        sfwPreviewContentType: 'image/webp',
        sfwPreviewHeight: 300,
        sfwPreviewImageKey: `${id}-preview`,
        sfwPreviewImageUrl: `https://media.test/${id}-preview.webp`,
        sfwPreviewWidth: 150,
        sfwWidth: 800,
        ...overrides,
    }
}

function tab(
    id: string,
    name: string,
    rows: Array<Partial<TestTab['rows'][number]> & {mediaIds: string[]}>,
    overrides: Partial<TestTab> = {},
): TestTab {
    return {
        id,
        name,
        rows: rows.map((row, index) => ({
            id: row.id ?? `${id}-row-${index}`,
            mediaIds: row.mediaIds,
            forceFullWidth: row.forceFullWidth ?? false,
        })),
        ...overrides,
    }
}

function baseOptions(overrides: Partial<TestOptions> = {}): TestOptions {
    return {
        character: {id: 'c1', userId: 'u1', name: 'Raz', profileImageKey: 'profile.webp', description: ''},
        characterProfileBaseUrl: '/u/demo/',
        csrfToken: 'csrf-1',
        galleryChunkSize: 1024,
        galleryTabs: [],
        maxGalleryImagesPerRow: 5,
        media: [],
        ...overrides,
    }
}

let dispose: (() => void) | null = null

function jsonResponse(body: unknown, init: {ok?: boolean; status?: number} = {}) {
    const {ok = true, status = 200} = init
    return {ok, status, json: async () => body}
}

function createHarness(markup = pageMarkup): Harness {
    const parsed = parseHTML(markup) as unknown as {document: Document; window: DomWindow}
    const {document: rawDocument, window: domWindow} = parsed
    const document = rawDocument as Document & {elementFromPoint: (x: number, y: number) => Element | null}

    const harness: Harness = {
        bitmapClose: vi.fn(),
        bitmapFails: false,
        bitmapHeight: 100,
        bitmapWidth: 100,
        cropperInstances: [],
        document,
        fetchMock: undefined as unknown as Harness['fetchMock'],
        pointTarget: null,
        timeouts: new Map(),
        toBlobValue: new Blob(['crop'], {type: 'image/png'}),
        trackOptions: null,
        window: domWindow,
        xhrRequests: [],
        queueXhr: (reply) => {
            xhrReplies.push(reply)
        },
    }

    // Dialog and form behaviour that linkedom does not implement.
    for (const dialog of Array.from(document.querySelectorAll('dialog'))) {
        const element = dialog as unknown as {open: boolean; showModal: () => void; close: () => void}
        element.open = false
        element.showModal = () => {
            element.open = true
        }
        element.close = () => {
            element.open = false
            dialog.dispatchEvent(new domWindow.Event('close'))
        }
    }
    for (const form of Array.from(document.querySelectorAll('form'))) {
        const element = form as unknown as {reset: () => void}
        element.reset = () => {}
    }
    for (const input of Array.from(document.querySelectorAll('input'))) {
        const element = input as unknown as {focus: () => void}
        element.focus = () => {}
    }

    document.elementFromPoint = vi.fn(() => harness.pointTarget)

    const xhrReplies: XhrReply[] = []
    class FakeXhr {
        status = 200
        responseText = '{"part":"ok"}'
        upload: FakeXhrInstance['upload'] = {onprogress: null}
        onload: FakeXhrInstance['onload'] = null
        onerror: FakeXhrInstance['onerror'] = null
        onabort: FakeXhrInstance['onabort'] = null
        ontimeout: FakeXhrInstance['ontimeout'] = null
        withCredentials = false
        timeout = 0
        sentChunks: unknown[] = []
        open = vi.fn()
        setRequestHeader = vi.fn()
        send(chunk: unknown) {
            const instance = this as unknown as FakeXhrInstance
            this.sentChunks.push(chunk)
            const url = this.open.mock.calls[0]?.[1] ?? ''
            harness.xhrRequests.push({chunk, url: String(url), xhr: instance})
            const reply = xhrReplies.shift()
            if (reply) {
                reply(instance)
                return
            }
            instance.onload?.()
        }
    }

    const fetchMock = vi.fn(async (url: string, options: {method?: string} = {}) => {
        for (const route of fetchMock.routes) {
            if (route.method === (options.method || 'GET') && url.startsWith(route.url)) {
                return route.response(options)
            }
        }
        return jsonResponse({})
    }) as unknown as Harness['fetchMock']
    fetchMock.routes = []
    harness.fetchMock = fetchMock

    class FakeCropper {
        destroyed = false
        selectionChanges: number[][] = []
        selectionListeners: Array<(event: {detail: Record<string, number>; preventDefault: () => void}) => void> = []
        constructor() {
            harness.cropperInstances.push(this as unknown as FakeCropperInstance)
        }
        destroy() {
            this.destroyed = true
        }
        getCropperCanvas() {
            return {getBoundingClientRect: () => ({left: 0, top: 0, width: this.canvasWidth(), height: this.canvasHeight()})}
        }
        getCropperImage() {
            return {
                getBoundingClientRect: () => ({left: 0, top: 0, width: this.canvasWidth(), height: this.canvasHeight()}),
                $ready: async () => ({}),
            }
        }
        getCropperSelection() {
            return {
                addEventListener: (
                    _type: string,
                    listener: (event: {detail: Record<string, number>; preventDefault: () => void}) => void,
                ) => {
                    this.selectionListeners.push(listener)
                },
                $change: (x: number, y: number, width: number, height: number, ratio: number) => {
                    this.selectionChanges.push([x, y, width, height, ratio])
                },
                $toCanvas: async (options: {beforeDraw: (context: Record<string, unknown>) => void}) => {
                    options.beforeDraw({})
                    return {
                        toBlob: (callback: (blob: Blob | null) => void) => callback(harness.toBlobValue),
                    }
                },
            }
        }
        canvasWidth() {
            return cropperWidth
        }
        canvasHeight() {
            return cropperHeight
        }
    }
    const cropperWidth = 200
    const cropperHeight = 300

    let nextTimeoutId = 1
    domWindow.setTimeout = (callback: () => void, ms: number) => {
        const id = nextTimeoutId
        nextTimeoutId += 1
        harness.timeouts.set(id, {callback, ms})
        return id
    }
    domWindow.clearTimeout = (id: number) => {
        harness.timeouts.delete(id)
    }
    domWindow.innerHeight = 800
    domWindow.scrollBy = vi.fn()
    domWindow.location = {assign: vi.fn()}

    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
    vi.stubGlobal('window', domWindow)
    // linkedom's window proxies unknown properties to the process-wide global
    // object, so the page-level bridge and Upload Center slots must be
    // cleared per harness to simulate a fresh window.
    Reflect.deleteProperty(globalThis, 'myocLateGalleryMedia')
    Reflect.deleteProperty(globalThis, 'myocUploadCenter')
    vi.stubGlobal('document', rawDocument)
    vi.stubGlobal('Element', (domWindow as unknown as {Element: unknown}).Element)
    vi.stubGlobal('navigator', {onLine: true, userAgent: 'test-agent'})
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
        callback()
        return 0
    })
    vi.stubGlobal(
        'createImageBitmap',
        vi.fn(async () => {
            if (harness.bitmapFails) throw new Error('decode boom')
            return {
                width: harness.bitmapWidth,
                height: harness.bitmapHeight,
                close: harness.bitmapClose,
            }
        }),
    )
    vi.stubGlobal('Cropper', FakeCropper)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    return harness
}

function start(options: Partial<TestOptions> = {}, markup = pageMarkup): Harness {
    const harness = createHarness(markup)
    dispose = initCharacterSettings(baseOptions(options))
    return harness
}

function required<T>(value: T | null | undefined, label: string): T {
    if (value == null) throw new Error(`Missing ${label}`)
    return value
}

function byId(harness: Harness, id: string): HTMLElement {
    return required(harness.document.getElementById(id), id)
}

function query(harness: Harness, selector: string): HTMLElement {
    return required(harness.document.querySelector(selector) as HTMLElement | null, selector)
}

function all(harness: Harness, selector: string): HTMLElement[] {
    return Array.from(harness.document.querySelectorAll(selector)) as HTMLElement[]
}

type Field = HTMLElement & {checked: boolean; files?: File[]; hidden?: boolean; value: string}

function fieldById(harness: Harness, id: string): Field {
    return byId(harness, id) as unknown as Field
}

function dialogState(harness: Harness, id: string): {close: () => void; open: boolean} {
    return byId(harness, id) as unknown as {close: () => void; open: boolean}
}

function dispatch(harness: Harness, target: EventTarget, type: string, properties: Record<string, unknown> = {}) {
    const event = new harness.window.Event(type, {bubbles: true, cancelable: true})
    Object.assign(event, properties)
    target.dispatchEvent(event)
    return event
}

function onFetch(harness: Harness, method: string, url: string, response: unknown | (() => unknown)) {
    harness.fetchMock.routes.push({
        method,
        response: typeof response === 'function' ? (response as () => unknown) : () => response,
        url,
    })
}

function callsFor(harness: Harness, method: string, urlPart: string) {
    return harness.fetchMock.mock.calls.filter(
        (entry) => (entry[1] as {method?: string})?.method === method && String(entry[0]).includes(urlPart),
    )
}

function lastBody(harness: Harness, method: string, urlPart: string): Record<string, unknown> {
    const call = callsFor(harness, method, urlPart).at(-1)
    const body = (call?.[1] as {body?: string})?.body
    return body ? (JSON.parse(body) as Record<string, unknown>) : {}
}

function toastTexts(harness: Harness): string[] {
    const region = harness.document.querySelector('[data-character-settings-toast-region]')
    if (!region) return []
    return Array.from(region.children).map((node) => node.textContent || '')
}

// showAlert dismisses toasts on a 3600ms timer; settling must not erase them.
const TOAST_DISMISS_MS = 3600

function drainTimers(harness: Harness) {
    const ready = [...harness.timeouts.entries()].filter(([, timer]) => timer.ms !== TOAST_DISMISS_MS)
    for (const [id, timer] of ready) {
        harness.timeouts.delete(id)
        timer.callback()
    }
}

async function flush() {
    for (let index = 0; index < 60; index += 1) {
        await Promise.resolve()
    }
}

async function settle(harness: Harness) {
    for (let index = 0; index < 8; index += 1) {
        await flush()
        drainTimers(harness)
    }
    await flush()
}

function imageFile(name = 'image.png', bytes = new Uint8Array([1, 2, 3]), type = 'image/png') {
    return new File([bytes], name, {type})
}

function setFiles(input: Field, files: File[] | null) {
    input.files = files ?? undefined
}

function rowsIn(harness: Harness): HTMLElement[] {
    return Array.from(byId(harness, 'gallery-rows').children) as HTMLElement[]
}

function poolItems(harness: Harness): HTMLElement[] {
    return Array.from(byId(harness, 'all-media-pool').children) as HTMLElement[]
}

function tabButtons(harness: Harness): HTMLElement[] {
    return Array.from(byId(harness, 'gallery-tag-tabs').children) as HTMLElement[]
}

function dropzones(harness: Harness): HTMLElement[] {
    return all(harness, '[data-dropzone]')
}

function mediaInRow(harness: Harness, rowIndex: number): string[] {
    const shell = rowsIn(harness)[rowIndex]
    const preview = required(shell?.querySelector('[data-dropzone]'), 'dropzone')
    return Array.from(preview.querySelectorAll('[data-media-id]')).map((item) => (item as HTMLElement).dataset.mediaId ?? '')
}

function giveRect(element: HTMLElement, rect: Partial<DOMRect>) {
    element.getBoundingClientRect = () =>
        ({bottom: 0, height: 0, left: 0, right: 0, top: 0, width: 0, x: 0, y: 0, toJSON: () => ({}), ...rect}) as DOMRect
}

afterEach(() => {
    dispose?.()
    dispose = null
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

describe('rendering', () => {
    it('renders media, tabs, and the active tab panel from initial data', () => {
        const harness = start({
            media: [
                mediaItem('m1'),
                mediaItem('m2', {nsfwImageKey: 'x', nsfwImageUrl: 'https://media.test/x.png', sfwImageKey: null, sfwImageUrl: null}),
            ],
            galleryTabs: [tab('t1', 'Poses', [{mediaIds: ['m1']}]), tab('t2', 'Faces', [{mediaIds: ['m2']}])],
        })

        expect(byId(harness, 'all-media-count').textContent).toBe('2 media')
        expect(poolItems(harness)).toHaveLength(2)
        expect(tabButtons(harness).map((node) => node.textContent)).toEqual(['Poses', 'Faces', '+'])
        expect(tabButtons(harness)[0]?.className).toContain('tab-active')
        expect(byId(harness, 'active-gallery-tag-title').textContent).toBe('Poses')
        expect(byId(harness, 'active-gallery-tag-meta').textContent).toBe('1 row / 1 images')
        expect(mediaInRow(harness, 0)).toEqual(['m1'])
        expect(byId(harness, 'save-character-settings').hasAttribute('disabled')).toBe(false)
        expect((byId(harness, 'save-character-settings-warning') as HTMLElement).hidden).toBe(true)
    })

    it('creates a default tab when no gallery tabs exist', () => {
        const harness = start()

        expect(tabButtons(harness).map((node) => node.textContent)).toEqual(['Default', '+'])
        expect(byId(harness, 'active-gallery-tag-title').textContent).toBe('Default')
        expect(mediaInRow(harness, 0)).toEqual([])
        expect(query(harness, '.gallery-row-empty').textContent).toBe('Drop images here')
        expect(byId(harness, 'save-character-settings').hasAttribute('disabled')).toBe(false)
    })

    it('shows validation warnings and disables saving when media is unplaced', () => {
        const harness = start({
            media: [mediaItem('m1'), mediaItem('m2')],
            galleryTabs: [tab('t1', 'Poses', [{mediaIds: ['m1']}]), tab('t2', 'Empty', [{mediaIds: []}])],
        })

        const warning = byId(harness, 'save-character-settings-warning') as HTMLElement
        expect(warning.hidden).toBe(false)
        expect(warning.textContent).toContain('Place all media on at least one gallery tab before saving.')
        expect(warning.textContent).toContain('Every tab needs at least one image before saving.')
        expect(warning.textContent).toContain('Remove empty rows before saving.')
        expect(byId(harness, 'save-character-settings').hasAttribute('disabled')).toBe(true)
    })

    it('flags rows over the per-row image limit', () => {
        const media = Array.from({length: 6}, (_unused, index) => mediaItem(`m${index + 1}`))
        const harness = start({
            media,
            galleryTabs: [tab('t1', 'Poses', [{mediaIds: media.map((item) => item.id)}])],
        })

        expect(byId(harness, 'save-character-settings-warning').textContent).toContain('Rows can contain at most 5 images.')
        expect(query(harness, '.badge').className).toContain('badge-error')
    })

    it('skips row media ids that are missing from the library and normalizes initial layouts', () => {
        const harness = start({
            media: [mediaItem('m1'), mediaItem('m2')],
            galleryTabs: [
                {
                    id: 't1',
                    name: '',
                    rows: [
                        {id: 'r1', mediaIds: ['ghost'], forceFullWidth: false},
                        {id: 'r2', mediaIds: ['m2'], forceFullWidth: true},
                    ],
                },
                {id: 't2', name: 'No rows', rows: []},
            ],
        })

        expect(mediaInRow(harness, 0)).toEqual([])
        expect(byId(harness, 'active-gallery-tag-title').textContent).toBe('Default')
        // The ghost reference is dropped at mount, leaving the first row empty and not
        // force-width; the last row keeps the forced layout from its stored flag.
        expect(dropzones(harness)[0]?.className).not.toContain('row-force-full-width')
        expect(dropzones(harness)[1]?.className).toContain('row-force-full-width')
        // Switch to the tab without rows to see the auto-created empty row.
        dispatch(harness, required(tabButtons(harness)[1], 'element'), 'click')
        expect(mediaInRow(harness, 0)).toEqual([])
    })

    it('labels pool usage and rating badges', () => {
        const harness = start({
            media: [
                mediaItem('shared'),
                mediaItem('solo', {nsfwImageKey: 'n', nsfwImageUrl: 'https://media.test/n.png'}),
                mediaItem('unused', {
                    sfwImageKey: null,
                    sfwImageUrl: null,
                    nsfwImageKey: 'only-nsfw',
                    nsfwImageUrl: 'https://media.test/only.png',
                }),
            ],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['shared', 'solo']}]), tab('t2', 'B', [{mediaIds: ['shared']}])],
        })

        const usage = poolItems(harness).map((item) => item.lastElementChild?.textContent)
        expect(usage).toEqual(['Used on 2 tabs', 'Used on 1 tab', 'not used'])
        const badges = poolItems(harness).map((item) => item.querySelector('span')?.textContent)
        expect(badges).toEqual(['SFW', '18+ with SFW', '18+'])
        expect(poolItems(harness)[2]?.querySelector('img')?.getAttribute('src')).toBe('https://media.test/only.png')
    })

    it('falls back to 1x1 dimensions when media has no stored size', () => {
        const harness = start({
            media: [
                mediaItem('tiny', {
                    sfwPreviewImageUrl: null,
                    sfwPreviewWidth: null,
                    sfwPreviewHeight: null,
                    sfwWidth: 0,
                    sfwHeight: 0,
                }),
            ],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['tiny']}])],
        })

        const thumb = required(all(harness, '.gallery-row-media')[0], 'row thumb')
        expect(thumb.style.getPropertyValue('--media-width')).toBe('1')
    })
})

describe('gallery tabs', () => {
    it('adds a tab from the tag modal and normalizes the name', () => {
        const harness = start()
        const focusSpy = vi.spyOn(fieldById(harness, 'gallery-tag-name') as unknown as {focus: () => void}, 'focus')

        dispatch(harness, required(tabButtons(harness)[1], 'element'), 'click')
        expect(dialogState(harness, 'gallery-tag-modal').open).toBe(true)
        expect(focusSpy).toHaveBeenCalled()

        fieldById(harness, 'gallery-tag-name').value = '   Trip   2026   extra text that should be cut off entirely  '
        dispatch(harness, byId(harness, 'gallery-tag-form'), 'submit')

        expect(dialogState(harness, 'gallery-tag-modal').open).toBe(false)
        expect(tabButtons(harness).map((node) => node.textContent)).toEqual(['Default', 'Trip 2026 extra text that should', '+'])
        expect(byId(harness, 'active-gallery-tag-title').textContent).toBe('Trip 2026 extra text that should')
    })

    it('ignores an empty tab name', () => {
        const harness = start()
        dispatch(harness, required(tabButtons(harness)[1], 'element'), 'click')
        fieldById(harness, 'gallery-tag-name').value = '   '
        dispatch(harness, byId(harness, 'gallery-tag-form'), 'submit')
        expect(tabButtons(harness)).toHaveLength(2)
        expect(dialogState(harness, 'gallery-tag-modal').open).toBe(true)
    })

    it('ignores clicks on the tab bar background', () => {
        const harness = start()
        dispatch(harness, byId(harness, 'gallery-tag-tabs'), 'click')
        expect(tabButtons(harness).map((node) => node.textContent)).toEqual(['Default', '+'])
    })

    it('activates the clicked tab', () => {
        const harness = start({
            media: [mediaItem('m1'), mediaItem('m2')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}]), tab('t2', 'B', [{mediaIds: ['m2']}])],
        })

        dispatch(harness, required(tabButtons(harness)[1], 'element'), 'click')
        expect(byId(harness, 'active-gallery-tag-title').textContent).toBe('B')
        expect(tabButtons(harness)[1]?.className).toContain('tab-active')
    })

    it('moves tabs and ignores movement at the edges', () => {
        const harness = start({
            media: [mediaItem('m1'), mediaItem('m2'), mediaItem('m3')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}]), tab('t2', 'B', [{mediaIds: ['m2']}]), tab('t3', 'C', [{mediaIds: ['m3']}])],
        })
        dispatch(harness, required(tabButtons(harness)[1], 'element'), 'click')

        // Left edge and right edge clicks stay put.
        dispatch(harness, required(tabButtons(harness)[0], 'element'), 'click')
        dispatch(harness, byId(harness, 'move-active-gallery-tab-left'), 'click')
        expect(tabButtons(harness).map((node) => node.textContent)).toEqual(['A', 'B', 'C', '+'])

        dispatch(harness, required(tabButtons(harness)[2], 'element'), 'click')
        dispatch(harness, byId(harness, 'move-active-gallery-tab-right'), 'click')
        expect(tabButtons(harness).map((node) => node.textContent)).toEqual(['A', 'B', 'C', '+'])

        dispatch(harness, required(tabButtons(harness)[1], 'element'), 'click')
        dispatch(harness, byId(harness, 'move-active-gallery-tab-left'), 'click')
        expect(tabButtons(harness).map((node) => node.textContent)).toEqual(['B', 'A', 'C', '+'])
        dispatch(harness, byId(harness, 'move-active-gallery-tab-right'), 'click')
        dispatch(harness, byId(harness, 'move-active-gallery-tab-right'), 'click')
        expect(tabButtons(harness).map((node) => node.textContent)).toEqual(['A', 'C', 'B', '+'])
    })

    it('renames the active tab', () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])],
        })

        dispatch(harness, byId(harness, 'rename-active-gallery-tab'), 'click')
        expect(dialogState(harness, 'rename-gallery-tag-modal').open).toBe(true)
        expect(fieldById(harness, 'rename-gallery-tag-name').value).toBe('A')

        fieldById(harness, 'rename-gallery-tag-name').value = '  Renamed  '
        dispatch(harness, byId(harness, 'rename-gallery-tag-form'), 'submit')
        expect(tabButtons(harness)[0]?.textContent).toBe('Renamed')

        // Submitting after the modal closed has no layout to rename.
        dialogState(harness, 'rename-gallery-tag-modal').close()
        dispatch(harness, byId(harness, 'rename-gallery-tag-form'), 'submit')
        expect(tabButtons(harness)[0]?.textContent).toBe('Renamed')
    })

    it('keeps the only tab and deletes confirmed tabs', () => {
        const harness = start({
            media: [mediaItem('m1'), mediaItem('m2')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}]), tab('t2', 'B', [{mediaIds: ['m2']}])],
        })

        // Delete button disabled with a single tab cannot open the modal.
        dispatch(harness, byId(harness, 'delete-active-gallery-tab'), 'click')
        expect(dialogState(harness, 'delete-gallery-tag-modal').open).toBe(true)
        dispatch(harness, query(harness, '[data-cancel-delete-gallery-tag]'), 'click')
        expect(dialogState(harness, 'delete-gallery-tag-modal').open).toBe(false)

        dispatch(harness, byId(harness, 'delete-active-gallery-tab'), 'click')
        dispatch(harness, query(harness, '[data-confirm-delete-gallery-tag]'), 'click')
        expect(tabButtons(harness).map((node) => node.textContent)).toEqual(['B', '+'])
        expect(byId(harness, 'active-gallery-tag-title').textContent).toBe('B')

        // A confirm click without a pending tab does nothing.
        dispatch(harness, query(harness, '[data-confirm-delete-gallery-tag]'), 'click')
        expect(tabButtons(harness)).toHaveLength(2)

        // With one tab left, the delete button refuses to open the modal.
        dispatch(harness, byId(harness, 'delete-active-gallery-tab'), 'click')
        expect(dialogState(harness, 'delete-gallery-tag-modal').open).toBe(false)
    })
})

describe('gallery rows', () => {
    function rowHarness(harness: Harness) {
        return harness
    }

    it('inserts, moves, and deletes rows', () => {
        const harness = rowHarness(
            start({
                media: [mediaItem('m1'), mediaItem('m2')],
                galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}, {mediaIds: ['m2']}])],
            }),
        )

        const insertButtons = all(harness, '[data-insert-row]')
        dispatch(harness, required(insertButtons[0], 'element'), 'click')
        expect(rowsIn(harness)).toHaveLength(3)
        expect(mediaInRow(harness, 0)).toEqual([])

        dispatch(harness, required(all(harness, '[data-insert-row]')[5], 'element'), 'click')
        expect(rowsIn(harness)).toHaveLength(4)

        // Move the first row up (disabled) and the last row down (disabled).
        dispatch(harness, required(all(harness, '[data-move-row="-1"]')[0], 'element'), 'click')
        expect(mediaInRow(harness, 0)).toEqual([])
        dispatch(harness, required(all(harness, '[data-move-row="1"]').at(-1), 'element'), 'click')
        expect(mediaInRow(harness, 3)).toEqual([])

        // Move row 1 (m1) up.
        dispatch(harness, required(all(harness, '[data-move-row="-1"]')[1], 'element'), 'click')
        expect(mediaInRow(harness, 0)).toEqual(['m1'])

        // Delete the second row (now the empty one that was first).
        dispatch(harness, required(all(harness, '[data-delete-row]')[1], 'element'), 'click')
        expect(rowsIn(harness)).toHaveLength(3)

        // With a single row the delete button stays disabled.
        const single = start({media: [mediaItem('m1')], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])]})
        dispatch(single, required(all(single, '[data-delete-row]')[0], 'element'), 'click')
        expect(rowsIn(single)).toHaveLength(1)
    })

    it('removes images from rows and toggles the forced width flag', () => {
        const harness = start({
            media: [mediaItem('m1'), mediaItem('m2')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1', 'm2']}])],
        })

        dispatch(harness, required(all(harness, '[data-remove-row-image]')[0], 'remove row image'), 'click')
        expect(mediaInRow(harness, 0)).toEqual(['m2'])

        const toggle = required(query(harness, '[data-toggle-force-full-width]'), 'toggle') as unknown as Field
        toggle.checked = true
        dispatch(harness, toggle, 'change')
        expect(dropzones(harness)[0]?.className).toContain('row-force-full-width')

        // The change re-renders the gallery, so query the fresh checkbox.
        const refreshed = required(query(harness, '[data-toggle-force-full-width]'), 'toggle') as unknown as Field
        expect(refreshed.checked).toBe(true)
        refreshed.checked = false
        dispatch(harness, refreshed, 'change')
        expect(dropzones(harness)[0]?.className).not.toContain('row-force-full-width')
    })

    it('keeps force-width toggles on single-image rows only', () => {
        const harness = start({
            media: [mediaItem('m1'), mediaItem('m2')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}, {mediaIds: ['m2']}])],
        })

        // The first row is forced by position; only the last row shows the checkbox.
        expect(all(harness, '[data-toggle-force-full-width]')).toHaveLength(1)
        const toggle = required(query(harness, '[data-toggle-force-full-width]'), 'toggle') as unknown as Field
        toggle.checked = true
        dispatch(harness, toggle, 'change')
        expect(dropzones(harness)[1]?.className).toContain('row-force-full-width')
    })

    it('ignores change events outside the force-width toggle', () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])],
        })
        dispatch(harness, byId(harness, 'gallery-rows'), 'change')
        expect(mediaInRow(harness, 0)).toEqual(['m1'])
    })

    it('ignores plain clicks inside the row area', () => {
        const harness = placedHarness([mediaItem('m1')])
        dispatch(harness, required(all(harness, '.gallery-row-media')[0], 'row thumb'), 'click')
        dispatch(harness, byId(harness, 'gallery-rows'), 'click')
        expect(mediaInRow(harness, 0)).toEqual(['m1'])
    })
})

describe('media pool interactions', () => {
    it('opens the delete dialog and removes media after confirmation', async () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])],
        })
        onFetch(harness, 'DELETE', '/api/characters/c1/media/m1', jsonResponse({}, {status: 204}))

        dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-remove-image]'), 'remove image'), 'click')
        expect(dialogState(harness, 'delete-media-modal').open).toBe(true)
        dispatch(harness, query(harness, '[data-cancel-delete-media]'), 'click')
        expect(dialogState(harness, 'delete-media-modal').open).toBe(false)

        dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-remove-image]'), 'remove image'), 'click')
        dispatch(harness, query(harness, '[data-confirm-delete-media]'), 'click')
        await settle(harness)

        expect(poolItems(harness)).toHaveLength(0)
        expect(mediaInRow(harness, 0)).toEqual([])
        expect(dialogState(harness, 'delete-media-modal').open).toBe(false)
    })

    it('removes media from a live successor when a pending delete is confirmed', async () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])],
        })
        let settleDelete: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'DELETE',
            '/api/characters/c1/media/m1',
            () =>
                new Promise((resolve) => {
                    settleDelete = resolve
                }),
        )

        dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-remove-image]'), 'remove image'), 'click')
        dispatch(harness, query(harness, '[data-confirm-delete-media]'), 'click')
        await flush()

        dispose?.()
        dispose = null
        // A replacement mounts from a server pass rendered before the deletion.
        dispose = initCharacterSettings(baseOptions({media: [mediaItem('m1')], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])]}))
        expect(poolItems(harness)).toHaveLength(1)

        // The predecessor's delete is confirmed now; the live successor must
        // drop the deleted media from its pool and layouts.
        settleDelete?.(jsonResponse({}, {status: 204}))
        await settle(harness)

        expect(poolItems(harness)).toHaveLength(0)
        expect(mediaInRow(harness, 0)).toEqual([])
    })

    it('drops media whose deletion was confirmed before a stale-snapshot controller mounted', async () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])],
        })
        onFetch(harness, 'DELETE', '/api/characters/c1/media/m1', jsonResponse({}, {status: 204}))

        dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-remove-image]'), 'remove image'), 'click')
        dispatch(harness, query(harness, '[data-confirm-delete-media]'), 'click')
        await settle(harness)

        dispose?.()
        dispose = null
        // A replacement mounts from a server pass that still lists the deleted media.
        dispose = initCharacterSettings(baseOptions({media: [mediaItem('m1')], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])]}))

        expect(poolItems(harness)).toHaveLength(0)
        expect(mediaInRow(harness, 0)).toEqual([])
    })

    it('keeps a disposed media delete from rewriting the reused gallery', async () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])],
        })
        let settleDelete: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'DELETE',
            '/api/characters/c1/media/m1',
            () =>
                new Promise((resolve) => {
                    settleDelete = resolve
                }),
        )

        dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-remove-image]'), 'remove image'), 'click')
        dispatch(harness, query(harness, '[data-confirm-delete-media]'), 'click')
        await flush()

        dispose?.()
        dispose = null
        // The replacement places different media; the stale delete must not re-render
        // the old controller's layout over it.
        dispose = initCharacterSettings(baseOptions({media: [mediaItem('mx')], galleryTabs: [tab('t1', 'A', [{mediaIds: ['mx']}])]}))

        settleDelete?.(jsonResponse({}, {status: 204}))
        await settle(harness)

        expect(mediaInRow(harness, 0)).toEqual(['mx'])
        expect(toastTexts(harness)).toEqual([])
        expect(dialogState(harness, 'delete-media-modal').open).toBe(false)
    })

    it('reports nothing when a media delete fails after disposal', async () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])],
        })
        let failDelete: ((reason: unknown) => void) | undefined
        onFetch(
            harness,
            'DELETE',
            '/api/characters/c1/media/m1',
            () =>
                new Promise((_resolve, reject) => {
                    failDelete = reject
                }),
        )

        dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-remove-image]'), 'remove image'), 'click')
        dispatch(harness, query(harness, '[data-confirm-delete-media]'), 'click')
        await flush()

        dispose?.()
        dispose = null
        failDelete?.(new Error('Media is referenced'))
        await flush()

        expect(toastTexts(harness)).toEqual([])
    })

    it('removes the item the delete was started for, not the current dialog target', async () => {
        const harness = start({
            media: [mediaItem('m1'), mediaItem('m2')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1', 'm2']}])],
        })
        let settleDelete: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'DELETE',
            '/api/characters/c1/media/m1',
            () =>
                new Promise((resolve) => {
                    settleDelete = resolve
                }),
        )

        dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-remove-image]'), 'remove image'), 'click')
        dispatch(harness, query(harness, '[data-confirm-delete-media]'), 'click')
        await flush()

        // The delete dialog is reopened for another item while the first request is in flight.
        dispatch(harness, required(poolItems(harness)[1]?.querySelector('[data-remove-image]'), 'remove image'), 'click')

        settleDelete?.(jsonResponse({}, {status: 204}))
        await settle(harness)

        expect(mediaInRow(harness, 0)).toEqual(['m2'])
        // The dialog still targets the second item, so it stays open.
        expect(dialogState(harness, 'delete-media-modal').open).toBe(true)
    })

    it('shows an alert when media deletion fails', async () => {
        const harness = start({media: [mediaItem('m1')], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])]})
        onFetch(harness, 'DELETE', '/api/characters/c1/media/m1', jsonResponse({error: 'Media is in use'}, {ok: false, status: 409}))

        dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-remove-image]'), 'remove image'), 'click')
        dispatch(harness, query(harness, '[data-confirm-delete-media]'), 'click')
        // Flush microtasks only: settling would run the toast dismiss timer.
        await flush()

        expect(toastTexts(harness)).toContain('Media is in use')
        expect(poolItems(harness)).toHaveLength(1)
    })

    it('ignores pool clicks without media and stale edit clicks', () => {
        const harness = start({media: [mediaItem('m1')], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])]})

        dispatch(harness, byId(harness, 'all-media-pool'), 'click')
        expect(dialogState(harness, 'delete-media-modal').open).toBe(false)

        // A click on the pool item itself matches neither action button.
        dispatch(harness, required(poolItems(harness)[0], 'element'), 'click')
        expect(dialogState(harness, 'delete-media-modal').open).toBe(false)
        expect(dialogState(harness, 'edit-image-artist-modal').open).toBe(false)

        const ghost = harness.document.createElement('div')
        ghost.dataset.mediaId = 'ghost'
        const editButton = harness.document.createElement('button')
        editButton.dataset.editImageArtist = ''
        ghost.appendChild(editButton)
        byId(harness, 'all-media-pool').appendChild(ghost)
        dispatch(harness, editButton, 'click')
        expect(dialogState(harness, 'edit-image-artist-modal').open).toBe(false)

        dispatch(harness, query(harness, '[data-confirm-delete-media]'), 'click')
    })

    it('opens the edit dialog with stored credits and previews', () => {
        const harness = start({
            media: [
                mediaItem('m1', {
                    sfwArtist: 'SFW Artist',
                    nsfwArtist: 'NSFW Artist',
                    nsfwImageKey: 'n',
                    nsfwImageUrl: 'https://media.test/n.png',
                }),
            ],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])],
        })

        dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-edit-image-artist]'), 'edit button'), 'click')

        expect(dialogState(harness, 'edit-image-artist-modal').open).toBe(true)
        expect(fieldById(harness, 'edit-gallery-image-sfw-artist').value).toBe('SFW Artist')
        expect(fieldById(harness, 'edit-gallery-image-nsfw-artist').value).toBe('NSFW Artist')
        expect(query(harness, '[data-edit-sfw-preview]').querySelector('img')?.getAttribute('src')).toBe(
            'https://media.test/m1-preview.webp',
        )
        expect(query(harness, '[data-edit-nsfw-preview]').querySelector('img')?.getAttribute('src')).toBe('https://media.test/n.png')
    })
})
describe('gallery drag and drop', () => {
    function beginDrag(harness: Harness, source: HTMLElement, pointerId = 7) {
        dispatch(harness, source, 'pointerdown', {pointerId, clientX: 10, clientY: 300})
    }

    function dragTo(harness: Harness, x: number, y: number, pointerId = 7) {
        dispatch(harness, harness.window, 'pointermove', {pointerId, clientX: x, clientY: y})
    }

    function endDrag(harness: Harness, x: number, y: number, pointerId = 7) {
        dispatch(harness, harness.window, 'pointerup', {pointerId, clientX: x, clientY: y})
    }

    it('clears the drag ghost and body state when disposed mid-drag', () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: []}])],
        })
        beginDrag(harness, required(poolItems(harness)[0], 'element'))
        harness.pointTarget = required(dropzones(harness)[0], 'element')
        dragTo(harness, 120, 320)
        expect(harness.document.querySelector('.gallery-drag-ghost')).not.toBeNull()

        dispose?.()
        dispose = null

        expect(harness.document.querySelector('.gallery-drag-ghost')).toBeNull()
        expect((harness.document.body as HTMLElement).className).not.toContain('gallery-is-dragging')
    })

    it('drags a pool image into the active row', () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: []}])],
        })

        beginDrag(harness, required(poolItems(harness)[0], 'element'))
        harness.pointTarget = required(dropzones(harness)[0], 'element')
        dragTo(harness, 120, 320)

        expect(harness.document.querySelector('.gallery-drag-ghost')).not.toBeNull()
        expect(dropzones(harness)[0]?.className).toContain('drop-active')
        expect((harness.document.body as HTMLElement).className).toContain('gallery-is-dragging')

        endDrag(harness, 120, 320)
        expect(mediaInRow(harness, 0)).toEqual(['m1'])
        expect(harness.document.querySelector('.gallery-drag-ghost')).toBeNull()
        expect(poolItems(harness)[0]?.dataset.galleryDraggable).toBe('false')
    })

    it('ignores movement below the drag threshold', () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: []}])],
        })

        beginDrag(harness, required(poolItems(harness)[0], 'element'))
        dragTo(harness, 12, 302)
        expect(harness.document.querySelector('.gallery-drag-ghost')).toBeNull()
        endDrag(harness, 12, 302)
        expect(mediaInRow(harness, 0)).toEqual([])
    })

    it('ignores non-primary buttons, interactive targets, and plain containers', () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: []}])],
        })

        dispatch(harness, required(poolItems(harness)[0], 'element'), 'pointerdown', {pointerId: 1, clientX: 10, clientY: 300, button: 1})
        dragTo(harness, 120, 320, 1)
        expect(harness.document.querySelector('.gallery-drag-ghost')).toBeNull()

        const editButton = required(poolItems(harness)[0]?.querySelector('[data-edit-image-artist]'), 'edit button')
        dispatch(harness, editButton, 'pointerdown', {pointerId: 2, clientX: 10, clientY: 300})
        dragTo(harness, 120, 320, 2)
        expect(harness.document.querySelector('.gallery-drag-ghost')).toBeNull()

        dispatch(harness, byId(harness, 'all-media-pool'), 'pointerdown', {pointerId: 3, clientX: 10, clientY: 300})
        dragTo(harness, 120, 320, 3)
        expect(harness.document.querySelector('.gallery-drag-ghost')).toBeNull()
    })

    it('does not start a drag for pool items already used in the active tab', () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])],
        })

        expect(poolItems(harness)[0]?.dataset.galleryDraggable).toBe('false')
        beginDrag(harness, required(poolItems(harness)[0], 'element'))
        dragTo(harness, 120, 320)
        expect(harness.document.querySelector('.gallery-drag-ghost')).toBeNull()
    })

    it('moves media between rows', () => {
        const harness = start({
            media: [mediaItem('m1'), mediaItem('m2')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}, {mediaIds: ['m2']}])],
        })

        const source = required(all(harness, '.gallery-row-media')[0], 'row thumb')
        beginDrag(harness, source)
        harness.pointTarget = required(dropzones(harness)[1], 'element')
        dragTo(harness, 120, 420)
        endDrag(harness, 120, 420)

        expect(mediaInRow(harness, 0)).toEqual([])
        expect(mediaInRow(harness, 1)).toEqual(['m2', 'm1'])
    })

    it('reorders media within the same row using the drop index', () => {
        const harness = start({
            media: [mediaItem('m1'), mediaItem('m2')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1', 'm2']}])],
        })

        const thumbs = all(harness, '.gallery-row-media')
        giveRect(required(thumbs[0], 'element'), {left: 0, width: 400})
        const second = required(thumbs[1], 'element')
        beginDrag(harness, second)
        harness.pointTarget = required(dropzones(harness)[0], 'element')
        // x=100 lands on the left half of the first image, so the marker sits at index 0.
        dragTo(harness, 100, 320)
        endDrag(harness, 100, 320)

        expect(mediaInRow(harness, 0)).toEqual(['m2', 'm1'])
    })

    it('refuses drops into full rows', () => {
        const media = Array.from({length: 6}, (_unused, index) => mediaItem(`m${index + 1}`))
        const harness = start({
            media,
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1', 'm2', 'm3', 'm4', 'm5']}, {mediaIds: ['m6']}])],
        })

        const thumbs = all(harness, '.gallery-row-media')
        beginDrag(harness, required(thumbs[5], 'element'))
        harness.pointTarget = required(dropzones(harness)[0], 'element')
        dragTo(harness, 120, 320)
        endDrag(harness, 120, 320)

        expect(toastTexts(harness)).toContain('Rows can contain at most 5 images.')
        expect(mediaInRow(harness, 0)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5'])
        expect(mediaInRow(harness, 1)).toEqual(['m6'])
    })

    it('clears the drop target when the pointer leaves every dropzone', () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: []}])],
        })

        beginDrag(harness, required(poolItems(harness)[0], 'element'))
        harness.pointTarget = required(dropzones(harness)[0], 'element')
        dragTo(harness, 120, 320)
        expect(dropzones(harness)[0]?.className).toContain('drop-active')

        harness.pointTarget = null
        dragTo(harness, 120, 520)
        expect(dropzones(harness)[0]?.className).not.toContain('drop-active')

        endDrag(harness, 120, 520)
        expect(mediaInRow(harness, 0)).toEqual([])
    })

    it('ignores drags of media missing from the library', () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: []}])],
        })

        const ghost = harness.document.createElement('div')
        ghost.className = 'media-pool-item'
        ghost.dataset.mediaId = 'ghost'
        ghost.dataset.galleryDraggable = 'true'
        ghost.dataset.gallerySource = 'pool'
        const image = harness.document.createElement('img')
        ghost.appendChild(image)
        byId(harness, 'all-media-pool').appendChild(ghost)

        beginDrag(harness, ghost)
        harness.pointTarget = required(dropzones(harness)[0], 'element')
        dragTo(harness, 120, 320)
        endDrag(harness, 120, 320)

        expect(mediaInRow(harness, 0)).toEqual([])
    })

    it('cleans up on pointercancel without moving media', () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: []}])],
        })

        beginDrag(harness, required(poolItems(harness)[0], 'element'))
        harness.pointTarget = required(dropzones(harness)[0], 'element')
        dragTo(harness, 120, 320)
        // The pointer left the dropzone before the cancel, so no drop is pending.
        harness.pointTarget = null
        dragTo(harness, 120, 520)
        dispatch(harness, harness.window, 'pointercancel', {pointerId: 7, clientX: 120, clientY: 520})

        expect(harness.document.querySelector('.gallery-drag-ghost')).toBeNull()
        expect(mediaInRow(harness, 0)).toEqual([])
    })

    it('ignores pointer events for other pointers', () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: []}])],
        })

        beginDrag(harness, required(poolItems(harness)[0], 'element'), 7)
        dispatch(harness, harness.window, 'pointermove', {pointerId: 8, clientX: 120, clientY: 320})
        dispatch(harness, harness.window, 'pointerup', {pointerId: 8, clientX: 120, clientY: 320})
        expect(harness.document.querySelector('.gallery-drag-ghost')).toBeNull()

        // The real pointer still works afterwards.
        harness.pointTarget = required(dropzones(harness)[0], 'element')
        dragTo(harness, 120, 320, 7)
        endDrag(harness, 120, 320, 7)
        expect(mediaInRow(harness, 0)).toEqual(['m1'])
    })

    it('scrolls the page near viewport edges during a drag', () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: []}])],
        })

        beginDrag(harness, required(poolItems(harness)[0], 'element'))
        dragTo(harness, 120, 10)
        expect(harness.window.scrollBy.mock.calls.at(-1)?.[1]).toBeLessThan(0)
        dragTo(harness, 120, 790)
        expect(harness.window.scrollBy.mock.calls.at(-1)?.[1]).toBeGreaterThan(0)
        dragTo(harness, 120, 400)
        endDrag(harness, 120, 400)
    })

    it('prevents native HTML5 drags on gallery items', () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: []}])],
        })

        const event = dispatch(harness, required(poolItems(harness)[0], 'element'), 'dragstart')
        expect(event.defaultPrevented).toBe(true)

        const outside = dispatch(harness, byId(harness, 'gallery-rows'), 'dragstart')
        expect(outside.defaultPrevented).toBe(false)
    })
})

function queueXhrStatus(harness: Harness, status: number, responseText: string, times = 1) {
    for (let index = 0; index < times; index += 1) {
        harness.queueXhr((xhr) => {
            xhr.status = status
            xhr.responseText = responseText
            xhr.onload?.()
        })
    }
}

function queueXhrEvent(harness: Harness, event: 'onerror' | 'onabort' | 'ontimeout', times = 1) {
    for (let index = 0; index < times; index += 1) {
        harness.queueXhr((xhr) => {
            xhr[event]?.({type: event.slice(2)})
        })
    }
}

function routeChunkedUpload(harness: Harness, mediaId = 'm9', overrides: {chunkSize?: number} = {}) {
    onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () =>
        jsonResponse({
            mediaId,
            uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: overrides.chunkSize ?? 1024}},
        }),
    )
    onFetch(harness, 'POST', '/api/characters/c1/media/chunked/complete', () => jsonResponse({media: mediaItem(mediaId)}))
    onFetch(harness, 'DELETE', '/api/characters/c1/media/chunked', jsonResponse({aborted: true}))
}

function submitButton(form: HTMLElement): HTMLElement {
    return required(form.querySelector('button[type="submit"]'), 'submit button')
}

describe('single gallery upload', () => {
    it('uploads an image through the modal and places it in the active tab', async () => {
        const harness = start()
        routeChunkedUpload(harness)

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, fieldById(harness, 'gallery-image-sfw-file'), 'change')
        expect(query(harness, '[data-upload-sfw-preview]').querySelector('img')?.getAttribute('src')).toBe('blob:preview')
        fieldById(harness, 'gallery-image-sfw-artist').value = 'Bob'

        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        expect(harness.xhrRequests[0]?.url).toContain(
            '/api/characters/c1/media/chunked/m9/sfw/up-sfw/1?imageKey=key-sfw&contentType=image%2Fpng',
        )
        const completeBody = lastBody(harness, 'POST', '/media/chunked/complete')
        expect(completeBody).toMatchObject({mediaId: 'm9', sfwArtist: 'Bob', nsfwArtist: ''})
        expect(completeBody.sfwUpload).toMatchObject({uploadId: 'up-sfw', imageKey: 'key-sfw', contentType: 'image/png'})
        expect(mediaInRow(harness, 0)).toEqual(['m9'])
        expect(dialogState(harness, 'upload-image-modal').open).toBe(false)
        expect(toastTexts(harness)).toContain('Image uploaded. Save changes to persist gallery placement.')
        const button = submitButton(byId(harness, 'upload-image-form'))
        expect(button.textContent).toBe('Add Image')
        expect(button.className).not.toContain('loading')
    })

    it('starts a fresh row when the last row is full', async () => {
        const media = Array.from({length: 5}, (_unused, index) => mediaItem(`m${index + 1}`))
        const harness = start({
            media,
            galleryTabs: [tab('t1', 'A', [{mediaIds: media.map((item) => item.id)}])],
        })
        routeChunkedUpload(harness)

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        expect(rowsIn(harness)).toHaveLength(2)
        expect(mediaInRow(harness, 1)).toEqual(['m9'])
    })

    it('rejects files that are not supported images', async () => {
        const harness = start()
        const cases: Array<[File, string]> = [
            [
                imageFile('notes.txt', new Uint8Array([1]), 'text/plain'),
                'Choose an image file. PNG, JPG, WebP, GIF, and AVIF are accepted.',
            ],
            [imageFile('icon.svg', new Uint8Array([1]), 'image/svg+xml'), 'Choose a PNG, JPG, WebP, GIF, or AVIF image.'],
        ]
        for (const [file, message] of cases) {
            setFiles(fieldById(harness, 'gallery-image-sfw-file'), [file])
            dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
            await flush()
            expect(toastTexts(harness).at(-1)).toBe(message)
        }
        expect(harness.fetchMock.routes).toHaveLength(0)
    })

    it('rejects oversized files by byte size and pixel count', async () => {
        const harness = start()

        const huge = imageFile()
        Object.defineProperty(huge, 'size', {value: 201 * 1024 * 1024})
        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [huge])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()
        expect(toastTexts(harness).at(-1)).toBe('Gallery images must be 200 MB or smaller.')

        harness.bitmapWidth = 20000
        harness.bitmapHeight = 20000
        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()
        expect(toastTexts(harness).at(-1)).toBe('Gallery images must be 200,000,000 pixels or smaller.')
        expect(harness.bitmapClose).toHaveBeenCalled()
    })

    it('continues with server-side validation when decoding fails', async () => {
        const harness = start()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        harness.bitmapFails = true
        routeChunkedUpload(harness)

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        expect(mediaInRow(harness, 0)).toEqual(['m9'])
    })

    it('requires at least one file', async () => {
        const harness = start()
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()
        expect(toastTexts(harness)).toContain('At least one image is required.')
    })

    it('reports a rejected chunk and aborts the upload session', async () => {
        const harness = start()
        routeChunkedUpload(harness)
        queueXhrStatus(harness, 400, '{"error":"Chunk rejected"}')
        dispatch(harness, byId(harness, 'upload-media-button'), 'click')

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        expect(toastTexts(harness)).toContain('Chunk rejected')
        expect(callsFor(harness, 'DELETE', '/media/chunked/m9/sfw/up-sfw')).toHaveLength(1)
        expect(dialogState(harness, 'upload-image-modal').open).toBe(true)
    })

    it('retries a transient chunk failure and completes', async () => {
        const harness = start()
        routeChunkedUpload(harness)
        queueXhrEvent(harness, 'onerror')

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await settle(harness)

        expect(harness.xhrRequests).toHaveLength(2)
        expect(mediaInRow(harness, 0)).toEqual(['m9'])
    })

    it('gives up after three failed chunk attempts', async () => {
        const harness = start()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        routeChunkedUpload(harness)
        queueXhrEvent(harness, 'onerror', 3)

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await settle(harness)

        expect(harness.xhrRequests).toHaveLength(3)
        expect(toastTexts(harness)).toContain('Uploading SFW chunk 1 failed: Network request failed')
        expect(callsFor(harness, 'DELETE', '/media/chunked/m9/sfw/up-sfw')).toHaveLength(1)
    })

    it('reports aborted chunk requests', async () => {
        const harness = start()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        routeChunkedUpload(harness)
        queueXhrEvent(harness, 'onabort', 3)

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await settle(harness)

        expect(toastTexts(harness).at(-1)).toContain('Upload request was aborted')
    })

    it('retries timed out chunk requests', async () => {
        const harness = start()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        routeChunkedUpload(harness)
        queueXhrEvent(harness, 'ontimeout')

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await settle(harness)

        expect(harness.xhrRequests).toHaveLength(2)
        expect(mediaInRow(harness, 0)).toEqual(['m9'])
    })

    it('uploads every chunk of a multi-chunk file and formats progress', async () => {
        const harness = start()
        routeChunkedUpload(harness, 'm9', {chunkSize: 1024})

        const big = imageFile('big.png', new Uint8Array(1200))
        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [big])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        expect(harness.xhrRequests).toHaveLength(2)
        expect(harness.xhrRequests[0]?.url).toContain('/up-sfw/1?')
        expect(harness.xhrRequests[1]?.url).toContain('/up-sfw/2?')
        const completeBody = lastBody(harness, 'POST', '/media/chunked/complete')
        expect((completeBody.sfwUpload as {parts: unknown[]}).parts).toHaveLength(2)
    })

    it('reports a server error on a chunk with an unknown response body', async () => {
        const harness = start()
        routeChunkedUpload(harness)
        queueXhrStatus(harness, 503, 'gateway blew up', 3)

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await settle(harness)

        expect(harness.xhrRequests).toHaveLength(3)
        expect(toastTexts(harness).at(-1)).toContain('Request failed with status 503')
    })

    it('routes async job results through the upload center', async () => {
        const harness = start()
        const track = vi.fn((_result: unknown, options: TrackOptions) => {
            harness.trackOptions = options
        })
        harness.window.myocUploadCenter = {track}

        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () =>
            jsonResponse({mediaId: 'm9', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024}}}),
        )
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/complete', () => jsonResponse({job: {id: 'job-1'}}))

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        expect(track).toHaveBeenCalled()
        required(harness.trackOptions, 'track options').onReady({media: mediaItem('m9')})
        await flush()
        expect(mediaInRow(harness, 0)).toEqual(['m9'])
    })

    it('reports upload center failures for gallery jobs', async () => {
        const harness = start()
        harness.window.myocUploadCenter = {
            track: (_result: unknown, options: TrackOptions) => {
                harness.trackOptions = options
            },
        }
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () =>
            jsonResponse({mediaId: 'm9', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024}}}),
        )
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/complete', () => jsonResponse({job: {id: 'job-1'}}))

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        required(harness.trackOptions, 'track options').onFailed(new Error('Processor offline'))
        await flush()
        expect(toastTexts(harness).at(-1)).toBe('Processor offline')
    })

    it('shows nothing when a gallery job completes after disposal', async () => {
        const harness = start()
        harness.window.myocUploadCenter = {
            track: (_result: unknown, options: TrackOptions) => {
                harness.trackOptions = options
            },
        }
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () =>
            jsonResponse({mediaId: 'm9', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024}}}),
        )
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/complete', () => jsonResponse({job: {id: 'job-1'}}))

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        required(harness.trackOptions, 'track options').onReady({media: mediaItem('m9')})
        await flush()

        expect(mediaInRow(harness, 0)).toEqual([])
        expect(toastTexts(harness)).not.toContain('Image uploaded. Save changes to persist gallery placement.')
        expect(submitButton(byId(harness, 'upload-image-form')).className).toContain('loading')

        // A replacement mount must not inherit the loading button.
        dispose = initCharacterSettings(baseOptions())
        expect(submitButton(byId(harness, 'upload-image-form')).hasAttribute('disabled')).toBe(false)
        expect(submitButton(byId(harness, 'upload-image-form')).classList.contains('loading')).toBe(false)
    })

    it('reports nothing when a gallery job fails after disposal', async () => {
        const harness = start()
        harness.window.myocUploadCenter = {
            track: (_result: unknown, options: TrackOptions) => {
                harness.trackOptions = options
            },
        }
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () =>
            jsonResponse({mediaId: 'm9', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024}}}),
        )
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/complete', () => jsonResponse({job: {id: 'job-1'}}))

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        required(harness.trackOptions, 'track options').onFailed(new Error('Processor offline'))
        await flush()

        expect(toastTexts(harness)).toEqual([])
    })

    it('rejects job results without media', async () => {
        const harness = start()
        harness.window.myocUploadCenter = {
            track: (_result: unknown, options: TrackOptions) => {
                harness.trackOptions = options
            },
        }
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () =>
            jsonResponse({mediaId: 'm9', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024}}}),
        )
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/complete', () => jsonResponse({job: {id: 'job-1'}}))

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        required(harness.trackOptions, 'track options').onReady({})
        await flush()
        expect(toastTexts(harness).at(-1)).toBe('The completed upload did not include media.')
    })

    it('fails when the upload session cannot be initialized', async () => {
        const harness = start()
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () =>
            jsonResponse({mediaId: 'm9', uploads: {}}, {ok: false, status: 400}),
        )

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        expect(toastTexts(harness).at(-1)).toContain('Starting upload session failed')
    })

    it('aborts the nsfw session when the sfw chunk fails mid-flight', async () => {
        const harness = start()
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () =>
            jsonResponse({
                mediaId: 'm9',
                uploads: {
                    sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024},
                    nsfw: {uploadId: 'up-nsfw', imageKey: 'key-nsfw', chunkSize: 1024},
                },
            }),
        )
        onFetch(harness, 'DELETE', '/api/characters/c1/media/chunked', jsonResponse({aborted: true}))
        queueXhrStatus(harness, 400, '{"error":"Nope"}')

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        setFiles(fieldById(harness, 'gallery-image-nsfw-file'), [imageFile('n.png')])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        expect(callsFor(harness, 'DELETE', '/media/chunked/m9/sfw/up-sfw')).toHaveLength(1)
        expect(callsFor(harness, 'DELETE', '/media/chunked/m9/nsfw/up-nsfw')).toHaveLength(1)
    })
})

describe('bulk gallery upload', () => {
    function filesField(harness: Harness): Field {
        return fieldById(harness, 'bulk-gallery-image-files')
    }

    it('lists the selected images and uploads each one', async () => {
        const harness = start()
        let completed = 0
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () => {
            completed += 1
            return jsonResponse({
                mediaId: `bulk${completed}`,
                uploads: {
                    sfw: {uploadId: `up-${completed}`, imageKey: `key-${completed}`, chunkSize: 1024},
                    nsfw: {uploadId: `nup-${completed}`, imageKey: `nkey-${completed}`, chunkSize: 1024},
                },
            })
        })
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/complete', () => jsonResponse({media: mediaItem(`bulk${completed}`)}))

        setFiles(filesField(harness), [imageFile('a.png'), imageFile('b.png'), imageFile('notes.txt', new Uint8Array([1]), 'text/plain')])
        dispatch(harness, filesField(harness), 'change')

        const items = Array.from(byId(harness, 'bulk-upload-list').children)
        expect(items).toHaveLength(2)
        expect(items[0]?.querySelector('img')?.getAttribute('alt')).toBe('a.png')

        const artistInput = required(query(harness, '[data-bulk-artist-input="1"]'), 'artist input') as unknown as Field
        artistInput.value = 'Ann'
        const nsfwInput = required(query(harness, '[data-bulk-nsfw-input="1"]'), 'nsfw input') as unknown as Field
        nsfwInput.checked = true

        dispatch(harness, byId(harness, 'bulk-upload-form'), 'submit')
        await settle(harness)

        expect(poolItems(harness)).toHaveLength(2)
        const first = lastBody(harness, 'POST', '/media/chunked/complete')
        expect(first).toMatchObject({nsfwArtist: 'Ann', sfwArtist: ''})
        expect(first.nsfwUpload).toBeDefined()
        expect(byId(harness, 'bulk-upload-progress-summary').textContent).toBe('Uploaded 2 images')
        expect((byId(harness, 'bulk-upload-progress-close') as HTMLElement).hidden).toBe(false)
        expect(dialogState(harness, 'bulk-upload-modal').open).toBe(false)
    })

    it('stops at the first failing file', async () => {
        const harness = start()
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () => jsonResponse({error: 'Nope'}, {ok: false, status: 400}))

        setFiles(filesField(harness), [imageFile(), imageFile('b.png')])
        dispatch(harness, filesField(harness), 'change')
        dispatch(harness, byId(harness, 'bulk-upload-form'), 'submit')
        await flush()

        expect(byId(harness, 'bulk-upload-progress-summary').textContent).toBe('Bulk upload stopped at image 1 of 2')
        expect(byId(harness, 'bulk-upload-progress-bar').className).toContain('progress-error')
        expect(byId(harness, 'bulk-upload-progress-detail').textContent).toBe('image.png — Starting upload session failed: Nope')
        expect(toastTexts(harness)).toContain('Starting upload session failed: Nope')

        // Resubmitting reuses the open progress modal.
        dispatch(harness, byId(harness, 'bulk-upload-form'), 'submit')
        await flush()
        expect(dialogState(harness, 'bulk-upload-progress-modal').open).toBe(true)
    })

    it('stops bulk progress and completion writes when disposed mid-upload', async () => {
        const harness = start()
        routeChunkedUpload(harness, 'bulk1', {chunkSize: 1024})
        let heldChunk: FakeXhrInstance | undefined
        harness.queueXhr((xhr) => {
            heldChunk = xhr
        })

        setFiles(filesField(harness), [imageFile('big.png', new Uint8Array(1200))])
        dispatch(harness, filesField(harness), 'change')
        dispatch(harness, byId(harness, 'bulk-upload-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        required(heldChunk, 'held chunk').onload?.()
        await settle(harness)

        expect(byId(harness, 'bulk-upload-progress-summary').textContent).toBe('Starting image 1 of 1')
        expect(toastTexts(harness)).not.toContain('Bulk upload complete. Save changes to persist gallery placement.')
        expect(submitButton(byId(harness, 'bulk-upload-form')).className).toContain('loading')
    })

    it('skips the remaining files when disposed during a bulk upload', async () => {
        const harness = start()
        let inits = 0
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () => {
            inits += 1
            return jsonResponse({
                mediaId: `bulk${inits}`,
                uploads: {sfw: {uploadId: `up-${inits}`, imageKey: `key-${inits}`, chunkSize: 1024}},
            })
        })
        let settleComplete: ((value: unknown) => void) | undefined
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/complete', () =>
            inits === 1
                ? new Promise((resolve) => {
                      settleComplete = resolve
                  })
                : jsonResponse({media: mediaItem(`bulk${inits}`)}),
        )

        setFiles(filesField(harness), [imageFile('a.png'), imageFile('b.png')])
        dispatch(harness, filesField(harness), 'change')
        dispatch(harness, byId(harness, 'bulk-upload-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        settleComplete?.(jsonResponse({media: mediaItem('bulk1')}))
        await settle(harness)

        expect(inits).toBe(1)
        expect(toastTexts(harness)).toEqual([])
        expect(submitButton(byId(harness, 'bulk-upload-form')).className).toContain('loading')
    })

    it('re-enables reused upload controls when a replacement editor mounts', async () => {
        const harness = start()
        routeChunkedUpload(harness, 'bulk1', {chunkSize: 1024})
        let heldChunk: FakeXhrInstance | undefined
        harness.queueXhr((xhr) => {
            heldChunk = xhr
        })

        dispatch(harness, byId(harness, 'upload-media-button'), 'click')
        dispatch(harness, required(query(harness, '[data-add-gallery-tag]'), 'add tag'), 'click')
        setFiles(filesField(harness), [imageFile('big.png', new Uint8Array(1200))])
        dispatch(harness, filesField(harness), 'change')
        dispatch(harness, byId(harness, 'bulk-upload-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        dispose = initCharacterSettings(baseOptions())

        expect(submitButton(byId(harness, 'bulk-upload-form')).hasAttribute('disabled')).toBe(false)
        expect(submitButton(byId(harness, 'bulk-upload-form')).classList.contains('loading')).toBe(false)
        expect(dialogState(harness, 'bulk-upload-progress-modal').open).toBe(false)
        expect(dialogState(harness, 'upload-image-modal').open).toBe(false)
        expect(dialogState(harness, 'gallery-tag-modal').open).toBe(false)

        required(heldChunk, 'held chunk').onload?.()
        await settle(harness)

        // The replacement can start its own upload session.
        setFiles(filesField(harness), [imageFile('again.png')])
        dispatch(harness, filesField(harness), 'change')
        dispatch(harness, byId(harness, 'bulk-upload-form'), 'submit')
        await settle(harness)

        expect(callsFor(harness, 'POST', '/api/characters/c1/media/chunked/init')).toHaveLength(2)
    })

    it('reports nothing when a bulk upload fails after disposal', async () => {
        const harness = start()
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () =>
            jsonResponse({mediaId: 'bulk1', uploads: {sfw: {uploadId: 'up-1', imageKey: 'key-1', chunkSize: 1024}}}),
        )
        let settleComplete: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'POST',
            '/api/characters/c1/media/chunked/complete',
            () =>
                new Promise((resolve) => {
                    settleComplete = resolve
                }),
        )

        setFiles(filesField(harness), [imageFile()])
        dispatch(harness, filesField(harness), 'change')
        dispatch(harness, byId(harness, 'bulk-upload-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        settleComplete?.(jsonResponse({error: 'Nope'}, {ok: false, status: 400}))
        await flush()

        expect(toastTexts(harness)).toEqual([])
        // The guarded catch never reaches the stopped-at-image state.
        expect(byId(harness, 'bulk-upload-progress-summary').textContent).toBe('Finalizing image 1 of 1')
    })

    it('uses the message alone when the failing file has no name', async () => {
        const harness = start()
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () => jsonResponse({error: 'Nope'}, {ok: false, status: 400}))

        setFiles(filesField(harness), [imageFile('')])
        dispatch(harness, filesField(harness), 'change')
        dispatch(harness, byId(harness, 'bulk-upload-form'), 'submit')
        await flush()

        expect(byId(harness, 'bulk-upload-progress-detail').textContent).toBe('Starting upload session failed: Nope')
    })

    it('requires at least one image file', async () => {
        const harness = start()
        dispatch(harness, byId(harness, 'bulk-upload-form'), 'submit')
        await flush()
        expect(toastTexts(harness)).toContain('Choose at least one image file.')

        setFiles(filesField(harness), [imageFile('notes.txt', new Uint8Array([1]), 'text/plain')])
        dispatch(harness, filesField(harness), 'change')
        dispatch(harness, byId(harness, 'bulk-upload-form'), 'submit')
        await flush()
        expect(toastTexts(harness).at(-1)).toBe('Choose at least one image file.')
    })

    it('closes the progress modal from its close button', () => {
        const harness = start()
        dispatch(harness, byId(harness, 'bulk-upload-progress-close'), 'click')
        expect(dialogState(harness, 'bulk-upload-progress-modal').open).toBe(false)
    })
})

function placedHarness(harnessMedia: TestMedia[], tabName = 'A'): Harness {
    return start({
        media: harnessMedia,
        galleryTabs: [tab('t1', tabName, [{mediaIds: harnessMedia.map((item) => item.id)}])],
    })
}

function openEditModal(harness: Harness) {
    dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-edit-image-artist]'), 'edit button'), 'click')
}

describe('edit media dialog', () => {
    it('saves artist credits without starting an upload session', async () => {
        const harness = placedHarness([mediaItem('m1', {sfwArtist: 'SFW Artist'})])
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/complete', () =>
            jsonResponse({media: mediaItem('m1', {sfwArtist: 'New Artist'})}),
        )

        openEditModal(harness)
        fieldById(harness, 'edit-gallery-image-sfw-artist').value = 'New Artist'
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        expect(callsFor(harness, 'POST', '/chunked/init')).toHaveLength(0)
        expect(lastBody(harness, 'POST', '/media/m1/chunked/complete')).toMatchObject({
            sfwArtist: 'New Artist',
            nsfwArtist: '',
            removeSfw: false,
            removeNsfw: false,
        })
        expect(dialogState(harness, 'edit-image-artist-modal').open).toBe(false)
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('New Artist')
    })

    it('toggles the rating removal previews and payload flags', async () => {
        const harness = placedHarness([mediaItem('m1', {nsfwImageKey: 'n', nsfwImageUrl: 'https://media.test/n.png'})])
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/complete', () => jsonResponse({media: mediaItem('m1')}))

        openEditModal(harness)

        dispatch(harness, query(harness, '[data-remove-edit-sfw]'), 'click')
        expect(query(harness, '[data-edit-sfw-preview]').textContent).toContain('SFW image will be removed')
        dispatch(harness, query(harness, '[data-remove-edit-sfw]'), 'click')
        expect(query(harness, '[data-edit-sfw-preview]').querySelector('img')).not.toBeNull()

        dispatch(harness, query(harness, '[data-remove-edit-nsfw]'), 'click')
        expect(query(harness, '[data-edit-nsfw-preview]').textContent).toContain('NSFW image will be removed')
        dispatch(harness, query(harness, '[data-remove-edit-nsfw]'), 'click')
        expect(query(harness, '[data-edit-nsfw-preview]').querySelector('img')).not.toBeNull()
        dispatch(harness, query(harness, '[data-remove-edit-nsfw]'), 'click')

        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        expect(lastBody(harness, 'POST', '/media/m1/chunked/complete')).toMatchObject({removeSfw: false, removeNsfw: true})
    })

    it('replaces the SFW image through the chunked flow', async () => {
        const harness = placedHarness([mediaItem('m1')])
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/init', () =>
            jsonResponse({mediaId: 'm1', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024}}}),
        )
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/complete', () =>
            jsonResponse({media: mediaItem('m1', {sfwArtist: 'Replaced'})}),
        )

        openEditModal(harness)
        setFiles(fieldById(harness, 'edit-gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, fieldById(harness, 'edit-gallery-image-sfw-file'), 'change')
        expect(query(harness, '[data-edit-sfw-preview]').querySelector('img')?.getAttribute('src')).toBe('blob:preview')

        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        expect(harness.xhrRequests[0]?.url).toContain('/api/characters/c1/media/chunked/m1/sfw/up-sfw/1?')
        const body = lastBody(harness, 'POST', '/media/m1/chunked/complete')
        expect(body.sfwUpload).toMatchObject({uploadId: 'up-sfw', imageKey: 'key-sfw'})
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Replaced')
    })

    it('keeps replacing the captured media when the edit dialog closes mid-flight', async () => {
        const harness = placedHarness([mediaItem('m1')])
        let settleInit: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'POST',
            '/api/characters/c1/media/m1/chunked/init',
            () =>
                new Promise((resolve) => {
                    settleInit = resolve
                }),
        )
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/complete', () =>
            jsonResponse({media: mediaItem('m1', {sfwArtist: 'Replaced'})}),
        )

        openEditModal(harness)
        setFiles(fieldById(harness, 'edit-gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, fieldById(harness, 'edit-gallery-image-sfw-file'), 'change')
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        // The user closes the reused dialog while the session request is pending;
        // its close handler clears the live target id.
        dispatch(harness, query(harness, '[data-close-edit-artist-modal]'), 'click')

        settleInit?.(jsonResponse({mediaId: 'm1', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024}}}))
        await settle(harness)

        expect(harness.xhrRequests[0]?.url).toContain('/api/characters/c1/media/chunked/m1/sfw/up-sfw/1?')
        expect(lastBody(harness, 'POST', '/media/m1/chunked/complete')).toMatchObject({sfwArtist: ''})
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Replaced')
    })

    it('aborts the replacement session when a chunk fails', async () => {
        const harness = placedHarness([mediaItem('m1')])
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/init', () =>
            jsonResponse({mediaId: 'm1', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024}}}),
        )
        onFetch(harness, 'DELETE', '/api/characters/c1/media/chunked', jsonResponse({aborted: true}))
        queueXhrStatus(harness, 400, '{"error":"Chunk rejected"}')

        openEditModal(harness)
        setFiles(fieldById(harness, 'edit-gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        expect(toastTexts(harness)).toContain('Chunk rejected')
        expect(callsFor(harness, 'DELETE', '/media/chunked/m1/sfw/up-sfw')).toHaveLength(1)
    })

    it('reports replacement completion failures', async () => {
        const harness = placedHarness([mediaItem('m1')])
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/complete', () =>
            jsonResponse({error: 'Media is busy'}, {ok: false, status: 409}),
        )

        openEditModal(harness)
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        expect(toastTexts(harness)).toContain('Finalizing replacement upload failed: Media is busy')
        expect(dialogState(harness, 'edit-image-artist-modal').open).toBe(true)
    })

    it('releases the staged parts when the server rejects a superseded replacement', async () => {
        const harness = placedHarness([mediaItem('m1')])
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/init', () =>
            jsonResponse({mediaId: 'm1', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024}}}),
        )
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/complete', () =>
            jsonResponse({error: 'The image changed while you were uploading. Reload and try again.'}, {ok: false, status: 409}),
        )
        onFetch(harness, 'DELETE', '/api/characters/c1/media/chunked', jsonResponse({aborted: true}))

        openEditModal(harness)
        setFiles(fieldById(harness, 'edit-gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, fieldById(harness, 'edit-gallery-image-sfw-file'), 'change')
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await settle(harness)

        expect(callsFor(harness, 'DELETE', '/api/characters/c1/media/chunked/m1/sfw/up-sfw')).toHaveLength(1)
        expect(toastTexts(harness)).toContain(
            'Finalizing replacement upload failed: The image changed while you were uploading. Reload and try again.',
        )
    })

    it('leaves staged parts to bucket cleanup when a completion fails for another reason', async () => {
        const harness = placedHarness([mediaItem('m1')])
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/init', () =>
            jsonResponse({mediaId: 'm1', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024}}}),
        )
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/complete', () =>
            jsonResponse({error: 'Media is busy'}, {ok: false, status: 500}),
        )
        onFetch(harness, 'DELETE', '/api/characters/c1/media/chunked', jsonResponse({aborted: true}))

        openEditModal(harness)
        setFiles(fieldById(harness, 'edit-gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, fieldById(harness, 'edit-gallery-image-sfw-file'), 'change')
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await settle(harness)

        expect(callsFor(harness, 'DELETE', '/api/characters/c1/media/chunked/m1/sfw/up-sfw')).toHaveLength(0)
        expect(toastTexts(harness)).toContain('Finalizing replacement upload failed: Media is busy')
    })

    it('hands a replacement committed between disposal and remount to the successor', async () => {
        const harness = placedHarness([mediaItem('m1')])
        let settleComplete: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'POST',
            '/api/characters/c1/media/m1/chunked/complete',
            () =>
                new Promise((resolve) => {
                    settleComplete = resolve
                }),
        )

        openEditModal(harness)
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        // Revalidation with no media rebinds the same gallery controls.
        dispose = initCharacterSettings(baseOptions())
        expect(submitButton(byId(harness, 'edit-image-artist-form')).hasAttribute('disabled')).toBe(false)
        expect(dialogState(harness, 'edit-image-artist-modal').open).toBe(false)

        settleComplete?.(jsonResponse({media: mediaItem('m1', {sfwArtist: 'Replaced'})}))
        await flush()

        // The committed record is adopted through the bridge and placed in the
        // successor's auto-created default tab; the dead controller touched
        // nothing else.
        expect(poolItems(harness)).toHaveLength(1)
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Replaced')
        expect(toastTexts(harness)).toEqual([])
    })

    it('reports nothing when a replacement save fails after disposal', async () => {
        const harness = placedHarness([mediaItem('m1')])
        let failComplete: ((reason: unknown) => void) | undefined
        onFetch(
            harness,
            'POST',
            '/api/characters/c1/media/m1/chunked/complete',
            () =>
                new Promise((_resolve, reject) => {
                    failComplete = reject
                }),
        )

        openEditModal(harness)
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        failComplete?.(new Error('Media is busy'))
        await flush()

        expect(toastTexts(harness)).toEqual([])
    })

    it('keeps replacement credits captured before the upload session starts', async () => {
        const harness = placedHarness([mediaItem('m1')])
        let settleInit: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'POST',
            '/api/characters/c1/media/m1/chunked/init',
            () =>
                new Promise((resolve) => {
                    settleInit = resolve
                }),
        )
        let settleComplete: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'POST',
            '/api/characters/c1/media/m1/chunked/complete',
            () =>
                new Promise((resolve) => {
                    settleComplete = resolve
                }),
        )

        openEditModal(harness)
        fieldById(harness, 'edit-gallery-image-sfw-artist').value = 'Ann'
        setFiles(fieldById(harness, 'edit-gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, fieldById(harness, 'edit-gallery-image-sfw-file'), 'change')
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        // Revalidation mounts a replacement, which closes and resets the reused dialog.
        dispose?.()
        dispose = null
        dispose = initCharacterSettings(baseOptions())
        // linkedom's form.reset() is a no-op; model the browser reset.
        fieldById(harness, 'edit-gallery-image-sfw-artist').value = ''

        settleInit?.(jsonResponse({mediaId: 'm1', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024}}}))
        await settle(harness)

        expect(lastBody(harness, 'POST', '/media/m1/chunked/complete')).toMatchObject({
            sfwArtist: 'Ann',
            expectedMediaRevision: JSON.stringify(['m1-sfw', null, '', '']),
        })
        settleComplete?.(jsonResponse({media: mediaItem('m1')}))
        await flush()
    })
})

describe('profile image cropper', () => {
    async function loadProfile(harness: Harness, file: File) {
        setFiles(fieldById(harness, 'character-profile-photo'), [file])
        dispatch(harness, fieldById(harness, 'character-profile-photo'), 'change')
        await flush()
    }

    function routeSave(harness: Harness) {
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {description: '', name: 'Raz'}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
    }

    it('crops the selected image and uploads it on save', async () => {
        const harness = start()
        await loadProfile(harness, imageFile())

        expect(harness.cropperInstances).toHaveLength(1)
        expect(query(harness, '[data-character-profile-cropper]').className).not.toContain('hidden')
        // Canvas is 200x300, so the square selection is 200 tall centred vertically.
        expect(harness.cropperInstances[0]?.selectionChanges.at(-1)).toEqual([0, 50, 200, 200, 1])

        harness.window.myocUploadCenter = {
            track: (_result: unknown, options: TrackOptions) => {
                harness.trackOptions = options
            },
        }
        routeSave(harness)

        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await flush()

        expect(callsFor(harness, 'POST', '/api/image-uploads')).toHaveLength(1)
        const options = required(harness.trackOptions, 'track options')
        options.onReady({url: 'https://cdn.test/p.png', key: 'profile-k'})
        await settle(harness)

        const preview = query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}
        expect(preview.src.startsWith('https://cdn.test/p.png?v=')).toBe(true)
        expect(toastTexts(harness)).toContain('Character settings saved.')
        expect(toastTexts(harness)).toContain('Profile image updated.')
        expect(fieldById(harness, 'character-profile-photo').value).toBe('')
        expect(query(harness, '[data-character-profile-cropper]').className).toContain('hidden')
    })

    it('ignores job results without a url and reports failures', async () => {
        const harness = start()
        await loadProfile(harness, imageFile())
        harness.window.myocUploadCenter = {
            track: (_result: unknown, options: TrackOptions) => {
                harness.trackOptions = options
            },
        }
        routeSave(harness)

        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await flush()

        const options = required(harness.trackOptions, 'track options')
        options.onReady({key: 'profile-k'})
        const preview = query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}
        expect(preview.src).toBe('/profile.webp')

        options.onFailed(new Error('Processor offline'))
        expect(toastTexts(harness)).toContain('Processor offline')

        options.onFailed(new Error(''))
        expect(toastTexts(harness)).toContain('Profile image could not be processed.')
    })

    it('rejects non-image profile files', async () => {
        const harness = start()
        await loadProfile(harness, imageFile('notes.txt', new Uint8Array([1]), 'text/plain'))

        expect(toastTexts(harness)).toContain('Choose an image file.')
        expect(fieldById(harness, 'character-profile-photo').value).toBe('')
        expect(harness.cropperInstances).toHaveLength(0)
    })

    it('stays silent when the profile load fails after disposal', async () => {
        const harness = start()
        vi.stubGlobal('Cropper', {})
        setFiles(fieldById(harness, 'character-profile-photo'), [imageFile()])
        dispatch(harness, fieldById(harness, 'character-profile-photo'), 'change')

        dispose?.()
        dispose = null
        await flush()

        // Without the guard the catch shows 'Profile image editor could not load...'.
        expect(toastTexts(harness)).toEqual([])
    })

    it('reports a missing cropper library and refuses to save without a crop', async () => {
        const harness = start()
        vi.stubGlobal('Cropper', {})
        await loadProfile(harness, imageFile())

        expect(toastTexts(harness)).toContain('Profile image editor could not load. Refresh and try again.')

        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await flush()
        expect(toastTexts(harness)).toContain('Choose a profile image first.')
        expect(callsFor(harness, 'PATCH', '/api/characters/c1')).toHaveLength(0)
    })

    it('reports when the cropped canvas produces no blob', async () => {
        const harness = start()
        harness.toBlobValue = null
        await loadProfile(harness, imageFile())
        routeSave(harness)

        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await flush()

        expect(toastTexts(harness)).toContain('Could not prepare profile image.')
        expect(callsFor(harness, 'PATCH', '/api/characters/c1')).toHaveLength(0)
    })
})

describe('character settings save', () => {
    it('blocks saving while gallery validation fails', async () => {
        const harness = start({media: [mediaItem('m1')], galleryTabs: [tab('t1', 'A', [{mediaIds: []}])]})

        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await flush()

        expect(toastTexts(harness)).toContain('Place all media on at least one gallery tab before saving.')
        expect(callsFor(harness, 'PATCH', '/api/characters/c1')).toHaveLength(0)
    })

    it('saves character details and the gallery layout', async () => {
        const harness = placedHarness([mediaItem('m1')])
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Razin', description: 'Hi there'}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))

        fieldById(harness, 'character-name').value = 'Razin'
        fieldById(harness, 'character-description').value = 'Hi there'
        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await flush()

        expect(lastBody(harness, 'PATCH', '/api/characters/c1')).toEqual({name: 'Razin', description: 'Hi there'})
        expect(query(harness, '[data-character-title]').textContent).toBe('Razin')
        expect((query(harness, '[data-character-view-link]') as unknown as {href: string}).href).toBe('/u/demo/Razin')
        expect(lastBody(harness, 'PUT', '/gallery')).toEqual({
            tabs: [{id: 't1', name: 'A', rows: [{id: 't1-row-0', mediaIds: ['m1'], forceFullWidth: false}]}],
        })
        expect(toastTexts(harness)).toContain('Character settings saved.')
        expect(byId(harness, 'save-character-settings').hasAttribute('disabled')).toBe(false)
    })

    it('shows the server error when saving fails', async () => {
        const harness = placedHarness([mediaItem('m1')])
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({error: 'Nope'}, {ok: false, status: 400}))

        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await flush()

        expect(toastTexts(harness)).toContain('Nope')
        expect(byId(harness, 'save-character-settings').hasAttribute('disabled')).toBe(false)
    })

    it('skips the profile image post when navigation disposes the crop', async () => {
        const harness = start()
        setFiles(fieldById(harness, 'character-profile-photo'), [imageFile()])
        dispatch(harness, fieldById(harness, 'character-profile-photo'), 'change')
        await flush()

        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        // Client-side navigation removes the editor and its Upload Center while
        // the crop is still exporting its canvas.
        dispose?.()
        dispose = null
        await settle(harness)

        // No monitor can follow the job, so nothing is posted.
        expect(callsFor(harness, 'POST', '/api/image-uploads')).toHaveLength(0)
    })

    async function startPendingProfileUpload(harness: Harness) {
        setFiles(fieldById(harness, 'character-profile-photo'), [imageFile()])
        dispatch(harness, fieldById(harness, 'character-profile-photo'), 'change')
        await flush()
        harness.window.myocUploadCenter = {
            track: (_result: unknown, options: TrackOptions) => {
                harness.trackOptions = options
            },
        }
        let settleUpload: ((value: unknown) => void) | undefined
        const pending = () =>
            new Promise((resolve) => {
                settleUpload = resolve
            })
        // Routes match first-registered, so a second upload re-arms the route
        // instead of registering one that no request would reach.
        const route = harness.fetchMock.routes.find((entry) => entry.method === 'POST' && entry.url === '/api/image-uploads')
        if (route) {
            route.response = pending
        } else {
            onFetch(harness, 'POST', '/api/image-uploads', pending)
        }
        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await flush()
        return (response: unknown) => settleUpload?.(response)
    }

    it('binds the save payload before the profile upload finishes', async () => {
        const harness = start()
        const settleUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))

        // Client-side navigation can replace the fields while the upload is pending.
        fieldById(harness, 'character-name').value = 'Other'
        settleUpload(jsonResponse({jobId: 'j1'}))
        await flush()

        expect(lastBody(harness, 'PATCH', '/api/characters/c1')).toEqual({name: 'Raz', description: ''})
    })

    it('aborts the details and gallery saves when disposed during the profile upload', async () => {
        const harness = start()
        const settleUpload = await startPendingProfileUpload(harness)

        // linkedom keeps a synthetic .files array when the value is cleared, so
        // spy on the value setter: the disposed continuation must not reset it.
        const profileInput = fieldById(harness, 'character-profile-photo')
        const valueWrites: string[] = []
        let profileValue = profileInput.value
        Object.defineProperty(profileInput, 'value', {
            configurable: true,
            get: () => profileValue,
            set: (next: string) => {
                valueWrites.push(next)
                profileValue = next
            },
        })

        dispose?.()
        dispose = null
        // A replacement selection on the reused input must survive the old upload.
        setFiles(profileInput, [imageFile('new.png')])
        settleUpload(jsonResponse({jobId: 'j1'}))
        await flush()

        expect(callsFor(harness, 'PATCH', '/api/characters/c1')).toHaveLength(0)
        expect(callsFor(harness, 'PUT', '/api/characters/c1/gallery')).toHaveLength(0)
        expect(valueWrites).toEqual([])

        const options = required(harness.trackOptions, 'track options')
        options.onReady({url: 'https://cdn.test/p.png', key: 'profile-k'})
        options.onFailed(new Error('Processor offline'))
        expect(toastTexts(harness)).toEqual([])
        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toBe('/profile.webp')
    })

    it('hands a portrait that turns ready after revalidation to the mounted editor', async () => {
        const harness = start()
        const settleUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        settleUpload(jsonResponse({jobId: 'j1'}))
        await flush()

        // Same-character revalidation: the editor remounts, the Upload Center
        // stays mounted and keeps reporting the job.
        dispose?.()
        dispose = null
        const options = required(harness.trackOptions, 'track options')
        // The job turns ready while no controller is live: the committed
        // portrait queues instead of touching the torn-down editor.
        options.onReady({url: 'https://cdn.test/p2.png', key: 'profile-2'})
        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toBe('/profile.webp')
        // A portrait queued for another character must not touch this page.
        const bridge = required(
            (harness.window as unknown as {myocLateGalleryMedia?: {profiles: Array<unknown>}}).myocLateGalleryMedia,
            'late media bridge',
        )
        bridge.profiles.push({characterId: 'other', key: 'profile-x', url: 'https://cdn.test/x.png'})

        // The server still holds the queued portrait: the check confirms it.
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => jsonResponse({key: 'profile-2'}))
        dispose = initCharacterSettings(baseOptions())
        await settle(harness)
        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toContain(
            'https://cdn.test/p2.png?v=',
        )

        // The successor's own portrait job updates the preview through the live
        // path: the job committed, so the witness now reports its key.
        const settleSecond = await startPendingProfileUpload(harness)
        settleSecond(jsonResponse({jobId: 'j2'}))
        await flush()
        const witness = required(
            harness.fetchMock.routes.find((entry) => entry.method === 'GET' && entry.url === '/api/characters/c1/portrait'),
            'portrait witness route',
        )
        witness.response = () => jsonResponse({key: 'profile-3'})
        required(harness.trackOptions, 'second track options').onReady({url: 'https://cdn.test/p3.png', key: 'profile-3'})
        await settle(harness)
        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toContain(
            'https://cdn.test/p3.png?v=',
        )
    })

    it('skips a late portrait whose ready notification was superseded by a newer commit', async () => {
        const harness = start()
        const settleUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        settleUpload(jsonResponse({jobId: 'j1'}))
        await flush()

        dispose?.()
        dispose = null
        // The successor's server pass loaded a portrait that committed after the
        // pending job: its key is no longer the one that job replaced.
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => jsonResponse({key: 'profile-2'}))
        dispose = initCharacterSettings(
            baseOptions({character: {id: 'c1', userId: 'u1', name: 'Raz', profileImageKey: 'profile-2', description: ''}}),
        )
        required(harness.trackOptions, 'track options').onReady({url: 'https://cdn.test/stale.png', key: 'profile-1'})
        await settle(harness)

        // The server still holds the successor's portrait: the notification is
        // genuinely superseded and stays rejected.
        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toBe('/profile.webp')
    })

    it('adopts a late portrait the server confirms as the current one', async () => {
        const harness = start()
        const settleUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        settleUpload(jsonResponse({jobId: 'j1'}))
        await flush()

        dispose?.()
        dispose = null
        // Another portrait committed and the successor's server pass loaded it,
        // but this job commits last: the server holds its key.
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => jsonResponse({key: 'profile-1'}))
        dispose = initCharacterSettings(
            baseOptions({character: {id: 'c1', userId: 'u1', name: 'Raz', profileImageKey: 'profile-2', description: ''}}),
        )
        required(harness.trackOptions, 'track options').onReady({url: 'https://cdn.test/a.png', key: 'profile-1'})
        await settle(harness)

        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toContain(
            'https://cdn.test/a.png?v=',
        )
    })

    it('keeps its portrait when the portrait re-check fails', async () => {
        const harness = start()
        const settleUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        settleUpload(jsonResponse({jobId: 'j1'}))
        await flush()

        dispose?.()
        dispose = null
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => jsonResponse({error: 'nope'}, {ok: false, status: 500}))
        dispose = initCharacterSettings(
            baseOptions({character: {id: 'c1', userId: 'u1', name: 'Raz', profileImageKey: 'profile-2', description: ''}}),
        )
        required(harness.trackOptions, 'track options').onReady({url: 'https://cdn.test/a.png', key: 'profile-1'})
        await settle(harness)

        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toBe('/profile.webp')
    })

    it('runs a late re-check and a live notification one at a time and ends on the newest commit', async () => {
        const harness = start()
        const settleUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        settleUpload(jsonResponse({jobId: 'j1'}))
        await flush()

        dispose?.()
        dispose = null
        let resolveRecheck: ((value: unknown) => void) | undefined
        let recheckCalls = 0
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => {
            recheckCalls += 1
            if (recheckCalls === 1) {
                // The late check reads the server while the successor's own
                // job has not committed yet: the late portrait is current.
                return new Promise((resolve) => {
                    resolveRecheck = resolve
                })
            }
            // The successor's job committed while the late check was in
            // flight: the witness now reports the newest commit.
            return jsonResponse({key: 'profile-3'})
        })
        dispose = initCharacterSettings(
            baseOptions({character: {id: 'c1', userId: 'u1', name: 'Raz', profileImageKey: 'profile-2', description: ''}}),
        )
        required(harness.trackOptions, 'track options').onReady({url: 'https://cdn.test/a.png', key: 'profile-1'})
        await settle(harness)

        // The successor saves its own portrait while the re-check is pending.
        const settleSecond = await startPendingProfileUpload(harness)
        settleSecond(jsonResponse({jobId: 'j2'}))
        await flush()
        required(harness.trackOptions, 'second track options').onReady({url: 'https://cdn.test/p3.png', key: 'profile-3'})
        resolveRecheck?.(jsonResponse({key: 'profile-1'}))
        await settle(harness)

        // The checks run one at a time: the late one adopts its confirmed
        // portrait, then the live one is checked against what the late one
        // left behind and adopts the newest commit.
        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toContain(
            'https://cdn.test/p3.png?v=',
        )
    })

    it('applies live portrait notifications in commit order, not arrival order', async () => {
        const harness = start()
        const settleFirstUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        settleFirstUpload(jsonResponse({jobId: 'j1'}))
        await flush()
        const firstOptions = required(harness.trackOptions, 'first track options')
        const settleSecondUpload = await startPendingProfileUpload(harness)
        settleSecondUpload(jsonResponse({jobId: 'j2'}))
        await flush()
        const secondOptions = required(harness.trackOptions, 'second track options')

        // The jobs committed second-then-first and the Upload Center's
        // concurrent polling reports the newest first: the older job's live
        // notification must not replace the confirmed newer portrait.
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => jsonResponse({key: 'profile-2'}))
        secondOptions.onReady({url: 'https://cdn.test/b.png', key: 'profile-2'})
        firstOptions.onReady({url: 'https://cdn.test/a.png', key: 'profile-1'})
        await settle(harness)

        const src = (query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src
        expect(src).toContain('https://cdn.test/b.png?v=')
        expect(src).not.toContain('a.png')
    })

    it('shows the live portrait once the server confirms it', async () => {
        const harness = start()
        const settleUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => jsonResponse({key: 'profile-k'}))
        settleUpload(jsonResponse({jobId: 'j1'}))
        await flush()

        required(harness.trackOptions, 'track options').onReady({url: 'https://cdn.test/p.png', key: 'profile-k'})
        await settle(harness)

        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toContain(
            'https://cdn.test/p.png?v=',
        )
        expect(toastTexts(harness)).toContain('Profile image updated.')
    })

    it('shows the live portrait when the freshness check fails', async () => {
        const harness = start()
        const settleUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => jsonResponse({error: 'boom'}, {ok: false, status: 500}))
        settleUpload(jsonResponse({jobId: 'j1'}))
        await flush()

        // Without a usable server answer the live path still shows the
        // Upload Center's confirmed result, as it did before the witness route.
        required(harness.trackOptions, 'track options').onReady({url: 'https://cdn.test/p.png', key: 'profile-k'})
        await settle(harness)

        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toContain(
            'https://cdn.test/p.png?v=',
        )
        expect(toastTexts(harness)).toContain('Profile image updated.')
    })

    it('skips the live fallback when a newer portrait already applied', async () => {
        const harness = start()
        const settleFirstUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        settleFirstUpload(jsonResponse({jobId: 'j1'}))
        await flush()
        const firstOptions = required(harness.trackOptions, 'first track options')
        const settleSecondUpload = await startPendingProfileUpload(harness)
        settleSecondUpload(jsonResponse({jobId: 'j2'}))
        await flush()
        const secondOptions = required(harness.trackOptions, 'second track options')

        // Both jobs replaced the same portrait. The newer job's check is
        // confirmed and applies; the older job's check then gets no usable
        // answer, and its fallback must not undo the applied newer portrait.
        let recheckCalls = 0
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => {
            recheckCalls += 1
            if (recheckCalls === 1) return jsonResponse({key: 'profile-2'})
            return jsonResponse({error: 'boom'}, {ok: false, status: 500})
        })
        secondOptions.onReady({url: 'https://cdn.test/b.png', key: 'profile-2'})
        firstOptions.onReady({url: 'https://cdn.test/a.png', key: 'profile-1'})
        await settle(harness)

        const src = (query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src
        expect(src).toContain('https://cdn.test/b.png?v=')
        expect(src).not.toContain('a.png')
    })

    it('re-checks a live portrait whose server check failed after the page moved', async () => {
        const harness = start()
        const settleFirstUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        settleFirstUpload(jsonResponse({jobId: 'j1'}))
        await flush()
        const firstOptions = required(harness.trackOptions, 'first track options')
        const settleSecondUpload = await startPendingProfileUpload(harness)
        settleSecondUpload(jsonResponse({jobId: 'j2'}))
        await flush()
        const secondOptions = required(harness.trackOptions, 'second track options')

        // Both jobs replaced the same portrait. The first job commits and its
        // check confirms; the second job commits later, but its check gets no
        // usable answer while the page already moved on. The mismatch does
        // not prove the second job was superseded, so its notification is
        // re-checked: when the witness answers again it names the second
        // job's portrait, and the page advances to it.
        let recheckCalls = 0
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => {
            recheckCalls += 1
            if (recheckCalls === 1) return jsonResponse({key: 'profile-1'})
            if (recheckCalls === 2) return jsonResponse({error: 'boom'}, {ok: false, status: 500})
            return jsonResponse({key: 'profile-2'})
        })
        firstOptions.onReady({url: 'https://cdn.test/a.png', key: 'profile-1'})
        secondOptions.onReady({url: 'https://cdn.test/b.png', key: 'profile-2'})
        await settle(harness)

        const src = (query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src
        expect(src).toContain('https://cdn.test/b.png?v=')
        expect(src).not.toContain('a.png')
        // The user waited on both uploads: the live apply and the confirmed
        // retry each report the update.
        expect(toastTexts(harness).filter((text) => text === 'Profile image updated.')).toHaveLength(2)
    })

    it('keeps a handed-over live portrait notification retryable for the successor', async () => {
        const harness = start()
        const settleUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        settleUpload(jsonResponse({jobId: 'j1'}))
        await flush()
        const options = required(harness.trackOptions, 'track options')

        // The live check goes in flight, and the page revalidates before its
        // answer lands: the disposed controller hands the notification to the
        // successor, and the notification must keep its bounded retries.
        let resolveFirst: ((value: unknown) => void) | undefined
        let recheckCalls = 0
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => {
            recheckCalls += 1
            if (recheckCalls === 1) {
                return new Promise((resolve) => {
                    resolveFirst = resolve
                })
            }
            if (recheckCalls === 2) return jsonResponse({error: 'boom'}, {ok: false, status: 500})
            return jsonResponse({key: 'profile-1'})
        })
        options.onReady({url: 'https://cdn.test/a.png', key: 'profile-1'})
        await flush()
        dispose?.()
        dispose = null
        dispose = initCharacterSettings(baseOptions())
        resolveFirst?.(jsonResponse({error: 'boom'}, {ok: false, status: 500}))
        await settle(harness)

        // The successor's own check failed too; the handed-over live
        // notification was re-checked, the witness confirmed it, and the page
        // shows the committed portrait.
        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toContain(
            'https://cdn.test/a.png?v=',
        )
    })

    it('stops re-checking a portrait notification after its retries run out', async () => {
        const harness = start()
        const settleFirstUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        settleFirstUpload(jsonResponse({jobId: 'j1'}))
        await flush()
        const firstOptions = required(harness.trackOptions, 'first track options')
        const settleSecondUpload = await startPendingProfileUpload(harness)
        settleSecondUpload(jsonResponse({jobId: 'j2'}))
        await flush()
        const secondOptions = required(harness.trackOptions, 'second track options')

        // The witness never answers. The first job's failed check still shows
        // its portrait (the page had not moved); the second job's undecided
        // notification is re-checked twice and then dropped, so a dead server
        // cannot produce endless retries.
        let witnessCalls = 0
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => {
            witnessCalls += 1
            return jsonResponse({error: 'boom'}, {ok: false, status: 500})
        })
        firstOptions.onReady({url: 'https://cdn.test/a.png', key: 'profile-1'})
        secondOptions.onReady({url: 'https://cdn.test/b.png', key: 'profile-2'})
        await settle(harness)

        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toContain(
            'https://cdn.test/a.png?v=',
        )
        expect(witnessCalls).toBe(4)
    })

    it('keeps the preview when the server reports no portrait', async () => {
        const harness = start()
        const settleUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => jsonResponse({key: null}))
        settleUpload(jsonResponse({jobId: 'j1'}))
        await flush()

        // The server answered: its portrait (none) is not this job's, so the
        // notification is genuinely superseded and nothing moves the page.
        required(harness.trackOptions, 'track options').onReady({url: 'https://cdn.test/p.png', key: 'profile-k'})
        await settle(harness)

        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toBe('/profile.webp')
        expect(toastTexts(harness)).not.toContain('Profile image updated.')
    })

    it('applies the live portrait through the fallback when the freshness check stalls', async () => {
        const harness = start()
        const settleUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        onFetch(
            harness,
            'GET',
            '/api/characters/c1/portrait',
            (request: {signal?: AbortSignal}) =>
                new Promise((_resolve, reject) => {
                    request.signal?.addEventListener('abort', () => reject(new Error('Request aborted')))
                }),
        )
        settleUpload(jsonResponse({jobId: 'j1'}))
        await flush()

        // The witness request never answers; the deadline aborts it, and the
        // live path falls back to the Upload Center's confirmed result
        // instead of hanging the chain behind it.
        required(harness.trackOptions, 'track options').onReady({url: 'https://cdn.test/p.png', key: 'profile-k'})
        await settle(harness)

        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toContain(
            'https://cdn.test/p.png?v=',
        )
        expect(toastTexts(harness)).toContain('Profile image updated.')
    })

    it('hands a portrait re-check that lands after the editor remounted to the successor', async () => {
        const harness = start()
        const settleUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        settleUpload(jsonResponse({jobId: 'j1'}))
        await flush()

        dispose?.()
        dispose = null
        let resolveRecheck: ((value: unknown) => void) | undefined
        let recheckCalls = 0
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => {
            recheckCalls += 1
            if (recheckCalls === 1) {
                return new Promise((resolve) => {
                    resolveRecheck = resolve
                })
            }
            return jsonResponse({key: 'profile-1'})
        })
        const firstSuccessor = initCharacterSettings(
            baseOptions({character: {id: 'c1', userId: 'u1', name: 'Raz', profileImageKey: 'profile-2', description: ''}}),
        )
        required(harness.trackOptions, 'track options').onReady({url: 'https://cdn.test/a.png', key: 'profile-1'})
        await settle(harness)
        firstSuccessor()
        dispose = initCharacterSettings(
            baseOptions({character: {id: 'c1', userId: 'u1', name: 'Raz', profileImageKey: 'profile-2', description: ''}}),
        )
        // The first successor's check lands while it is already gone: the
        // notification is handed to the new controller, which runs its own
        // freshness check and adopts the confirmed portrait.
        resolveRecheck?.(jsonResponse({key: 'profile-1'}))
        await settle(harness)

        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toContain(
            'https://cdn.test/a.png?v=',
        )
    })

    it('reconciles a matching late portrait against the server before applying it', async () => {
        const harness = start()
        const settleUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        settleUpload(jsonResponse({jobId: 'j1'}))
        await flush()

        dispose?.()
        dispose = null
        // The successor's server pass still shows the portrait the job
        // replaced, so the captured key matches again — but the server has
        // since committed a different portrait. The match is not proof.
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => jsonResponse({key: 'profile-9'}))
        dispose = initCharacterSettings(baseOptions())
        required(harness.trackOptions, 'track options').onReady({url: 'https://cdn.test/a.png', key: 'profile-1'})
        await settle(harness)

        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toBe('/profile.webp')
    })

    it('applies two late portrait notifications one at a time', async () => {
        const harness = start()
        const settleFirstUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        settleFirstUpload(jsonResponse({jobId: 'j1'}))
        await flush()
        const firstOptions = required(harness.trackOptions, 'first track options')
        const settleSecondUpload = await startPendingProfileUpload(harness)
        settleSecondUpload(jsonResponse({jobId: 'j2'}))
        await flush()
        const secondOptions = required(harness.trackOptions, 'second track options')

        dispose?.()
        dispose = null
        // Both jobs started while the page held the same portrait, so both
        // captured it. Their checks run one at a time: the first answer
        // moves the page, and the second is checked against what the first
        // left behind.
        let recheckCalls = 0
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => {
            recheckCalls += 1
            return jsonResponse({key: recheckCalls === 1 ? 'profile-1' : 'profile-2'})
        })
        dispose = initCharacterSettings(baseOptions())
        firstOptions.onReady({url: 'https://cdn.test/a.png', key: 'profile-1'})
        secondOptions.onReady({url: 'https://cdn.test/b.png', key: 'profile-2'})
        await settle(harness)

        const src = (query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src
        expect(src).toContain('https://cdn.test/b.png?v=')
        expect(src).not.toContain('a.png')
    })

    it('applies the confirmed portrait when notifications arrive out of commit order', async () => {
        const harness = start()
        const settleFirstUpload = await startPendingProfileUpload(harness)
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        settleFirstUpload(jsonResponse({jobId: 'j1'}))
        await flush()
        const firstOptions = required(harness.trackOptions, 'first track options')
        const settleSecondUpload = await startPendingProfileUpload(harness)
        settleSecondUpload(jsonResponse({jobId: 'j2'}))
        await flush()
        const secondOptions = required(harness.trackOptions, 'second track options')

        dispose?.()
        dispose = null
        // The jobs committed second-then-first, but the Upload Center's
        // concurrent polling reports the newest commit first and both reads
        // see it: the newest notification must still land, and the older one
        // must not undo it.
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => jsonResponse({key: 'profile-2'}))
        dispose = initCharacterSettings(baseOptions())
        secondOptions.onReady({url: 'https://cdn.test/b.png', key: 'profile-2'})
        firstOptions.onReady({url: 'https://cdn.test/a.png', key: 'profile-1'})
        await settle(harness)

        const src = (query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src
        expect(src).toContain('https://cdn.test/b.png?v=')
        expect(src).not.toContain('a.png')
    })

    it('keeps the portrait check chain alive when a re-handoff flush throws', async () => {
        const harness = start()
        onFetch(harness, 'GET', '/api/characters/c1/portrait', () => jsonResponse({key: 'profile-2'}))
        const bridge = required(
            (
                harness.window as unknown as {
                    myocLateGalleryMedia?: {profiles: Array<unknown>; flush?: (() => void) | null}
                }
            ).myocLateGalleryMedia,
            'late media bridge',
        )
        // Two notifications drain into one serialized chain: the first check
        // goes in flight and the second queues behind it.
        bridge.profiles.push({characterId: 'c1', key: 'profile-1', url: 'https://cdn.test/a.png', basedOn: 'profile.webp'})
        bridge.profiles.push({characterId: 'c1', key: 'profile-2', url: 'https://cdn.test/b.png', basedOn: 'profile.webp'})
        bridge.flush?.()
        // The page revalidates before the checks' responses are processed:
        // both checks now land on the disposed controller, and the
        // re-handoff flush the current controller registered fails.
        dispose?.()
        dispose = null
        const successor = initCharacterSettings(baseOptions())
        const realFlush = bridge.flush
        bridge.flush = () => {
            throw new Error('flush failed')
        }
        await settle(harness)

        // The throwing flush must not poison the chain: both notifications
        // stay handed over, and the next real flush applies the confirmed
        // newest portrait.
        expect(bridge.profiles).toHaveLength(2)
        bridge.flush = realFlush
        bridge.flush?.()
        await settle(harness)
        expect((query(harness, '[data-character-profile-image-preview]') as unknown as {src: string}).src).toContain(
            'https://cdn.test/b.png?v=',
        )
        successor()
    })

    it('reports nothing when the details save fails after disposal', async () => {
        const harness = placedHarness([mediaItem('m1')])
        let failPatch: ((reason: unknown) => void) | undefined
        onFetch(
            harness,
            'PATCH',
            '/api/characters/c1',
            () =>
                new Promise((_resolve, reject) => {
                    failPatch = reject
                }),
        )

        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        failPatch?.(new Error('navigation'))
        await flush()

        expect(toastTexts(harness)).toEqual([])
    })

    it('aborts the success notice when disposed during the gallery save', async () => {
        const harness = placedHarness([mediaItem('m1')])
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Razin', description: ''}}))
        let settleGallery: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'PUT',
            '/api/characters/c1/gallery',
            () =>
                new Promise((resolve) => {
                    settleGallery = resolve
                }),
        )

        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        settleGallery?.(jsonResponse({}))
        await flush()

        expect(toastTexts(harness)).not.toContain('Character settings saved.')
    })

    it('rebinds the settings form exactly once after revalidation', async () => {
        const harness = start()
        setFiles(fieldById(harness, 'character-profile-photo'), [imageFile()])
        dispatch(harness, fieldById(harness, 'character-profile-photo'), 'change')
        await flush()

        dispose?.()
        dispose = null
        dispose = initCharacterSettings(baseOptions())

        setFiles(fieldById(harness, 'character-profile-photo'), [imageFile('second.png')])
        dispatch(harness, fieldById(harness, 'character-profile-photo'), 'change')
        await flush()

        harness.window.myocUploadCenter = {track: (_result: unknown, _options: TrackOptions) => {}}
        onFetch(harness, 'POST', '/api/image-uploads', () => jsonResponse({jobId: 'j1'}))
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {name: 'Raz', description: ''}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))

        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await flush()

        expect(callsFor(harness, 'POST', '/api/image-uploads')).toHaveLength(1)
        expect(toastTexts(harness)).not.toContain('Choose a profile image first.')
    })

    it('aborts the gallery save when disposed during the details save', async () => {
        const harness = placedHarness([mediaItem('m1')])
        let settlePatch: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'PATCH',
            '/api/characters/c1',
            () =>
                new Promise((resolve) => {
                    settlePatch = resolve
                }),
        )
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))

        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        settlePatch?.(jsonResponse({character: {name: 'Razin', description: ''}}))
        await flush()

        expect(callsFor(harness, 'PUT', '/api/characters/c1/gallery')).toHaveLength(0)
        expect(toastTexts(harness)).not.toContain('Character settings saved.')
    })

    it('re-enables the save button when a replacement editor binds the reused controls', async () => {
        const harness = placedHarness([mediaItem('m1')])
        let settlePatch: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'PATCH',
            '/api/characters/c1',
            () =>
                new Promise((resolve) => {
                    settlePatch = resolve
                }),
        )
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))

        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await flush()
        expect(byId(harness, 'save-character-settings').hasAttribute('disabled')).toBe(true)

        dispose?.()
        dispose = null
        dispose = initCharacterSettings(baseOptions())

        expect(byId(harness, 'save-character-settings').hasAttribute('disabled')).toBe(false)

        // The old save settles into the disposed controller and stays silent.
        settlePatch?.(jsonResponse({character: {name: 'Razin', description: ''}}))
        await flush()

        expect(toastTexts(harness)).not.toContain('Character settings saved.')
        expect(byId(harness, 'save-character-settings').hasAttribute('disabled')).toBe(false)
    })

    it('keeps the save button disabled when a replacement mount has validation errors', async () => {
        const harness = placedHarness([mediaItem('m1')])
        let settlePatch: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'PATCH',
            '/api/characters/c1',
            () =>
                new Promise((resolve) => {
                    settlePatch = resolve
                }),
        )
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))

        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        // Reuse the same controls with unplaced media: validation keeps the button disabled.
        dispose = initCharacterSettings(baseOptions({media: [mediaItem('m1')], galleryTabs: [tab('t1', 'A', [{mediaIds: []}])]}))

        expect(byId(harness, 'save-character-settings').hasAttribute('disabled')).toBe(true)
        expect(byId(harness, 'save-character-settings').classList.contains('loading')).toBe(false)
        settlePatch?.(jsonResponse({character: {name: 'Razin', description: ''}}))
        await flush()
    })
})

describe('character deletion', () => {
    function armDeletion(harness: Harness, name: string) {
        dispatch(harness, byId(harness, 'delete-character-button'), 'click')
        fieldById(harness, 'delete-character-confirm-name').value = name
        ;(fieldById(harness, 'delete-confirm-permanent') as unknown as Field).checked = true
        ;(fieldById(harness, 'delete-confirm-final') as unknown as Field).checked = true
        dispatch(harness, byId(harness, 'delete-character-form'), 'input')
    }

    it('keeps the confirm button disabled until every check matches', () => {
        const harness = start()
        expect(dialogState(harness, 'delete-character-modal').open).toBe(false)

        armDeletion(harness, 'raz')
        expect(dialogState(harness, 'delete-character-modal').open).toBe(true)
        expect(byId(harness, 'confirm-delete-character').hasAttribute('disabled')).toBe(false)

        fieldById(harness, 'delete-character-confirm-name').value = 'Other'
        dispatch(harness, byId(harness, 'delete-character-form'), 'change')
        expect(byId(harness, 'confirm-delete-character').hasAttribute('disabled')).toBe(true)

        fieldById(harness, 'delete-character-confirm-name').value = 'RAZ'
        ;(fieldById(harness, 'delete-confirm-final') as unknown as Field).checked = false
        dispatch(harness, byId(harness, 'delete-character-form'), 'change')
        expect(byId(harness, 'confirm-delete-character').hasAttribute('disabled')).toBe(true)
    })

    it('deletes the character and redirects to the roster', async () => {
        const harness = start()
        onFetch(harness, 'DELETE', '/api/characters/c1', () => jsonResponse({deleted: true}))

        armDeletion(harness, 'raz')
        dispatch(harness, byId(harness, 'delete-character-form'), 'submit')
        await flush()

        expect(lastBody(harness, 'DELETE', '/api/characters/c1')).toEqual({confirmName: 'raz', permanent: true})
        expect(harness.window.location.assign).toHaveBeenCalledWith('/characters')
    })

    it('shows an error when deletion fails', async () => {
        const harness = start()
        onFetch(harness, 'DELETE', '/api/characters/c1', () => jsonResponse({error: 'Cannot delete'}, {ok: false, status: 400}))

        armDeletion(harness, 'raz')
        dispatch(harness, byId(harness, 'delete-character-form'), 'submit')
        await flush()

        expect(toastTexts(harness)).toContain('Cannot delete')
        expect(byId(harness, 'confirm-delete-character').hasAttribute('disabled')).toBe(false)
        expect(harness.window.location.assign).not.toHaveBeenCalled()
    })

    it('does not navigate or report when a character delete settles after disposal', async () => {
        const harness = start()
        let settleDelete: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'DELETE',
            '/api/characters/c1',
            () =>
                new Promise((resolve) => {
                    settleDelete = resolve
                }),
        )

        armDeletion(harness, 'raz')
        dispatch(harness, byId(harness, 'delete-character-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        settleDelete?.(jsonResponse({deleted: true}))
        await flush()

        expect(harness.window.location.assign).not.toHaveBeenCalled()
        expect(toastTexts(harness)).toEqual([])

        // A replacement mount clears the loading state and the open confirm dialog
        // the stale delete left behind.
        dispose = initCharacterSettings(baseOptions())
        expect(byId(harness, 'confirm-delete-character').hasAttribute('disabled')).toBe(false)
        expect(byId(harness, 'confirm-delete-character').classList.contains('loading')).toBe(false)
        expect(dialogState(harness, 'delete-character-modal').open).toBe(false)
    })

    it('reports nothing when a character delete fails after disposal', async () => {
        const harness = start()
        let failDelete: ((reason: unknown) => void) | undefined
        onFetch(
            harness,
            'DELETE',
            '/api/characters/c1',
            () =>
                new Promise((_resolve, reject) => {
                    failDelete = reject
                }),
        )

        armDeletion(harness, 'raz')
        dispatch(harness, byId(harness, 'delete-character-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        failDelete?.(new Error('Network down'))
        await flush()

        expect(toastTexts(harness)).toEqual([])
    })
})

describe('dispose', () => {
    it('removes window listeners and tears down the cropper', async () => {
        const harness = start({media: [mediaItem('m1')], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])]})

        setFiles(fieldById(harness, 'character-profile-photo'), [imageFile()])
        dispatch(harness, fieldById(harness, 'character-profile-photo'), 'change')
        await flush()
        expect(harness.cropperInstances).toHaveLength(1)

        required(dispose, 'dispose')()
        dispose = null

        expect(harness.cropperInstances[0]?.destroyed).toBe(true)
        expect(vi.mocked(URL.revokeObjectURL)).toHaveBeenCalledWith('blob:preview')

        // Pointer listeners are gone, so no drag can start anymore.
        dispatch(harness, required(poolItems(harness)[0], 'element'), 'pointerdown', {pointerId: 9, clientX: 10, clientY: 300})
        dispatch(harness, harness.window, 'pointermove', {pointerId: 9, clientX: 120, clientY: 320})
        expect(harness.document.querySelector('.gallery-drag-ghost')).toBeNull()
    })
})

function dismissToasts(harness: Harness) {
    const ready = [...harness.timeouts.entries()].filter(([, timer]) => timer.ms === TOAST_DISMISS_MS)
    for (const [id, timer] of ready) {
        harness.timeouts.delete(id)
        timer.callback()
    }
}

describe('upload diagnostics and transport edges', () => {
    it('dismisses toasts when their timer fires', async () => {
        const harness = start({media: [mediaItem('m1')], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])]})
        onFetch(harness, 'DELETE', '/api/characters/c1/media/m1', jsonResponse({error: 'Media is in use'}, {ok: false, status: 409}))

        dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-remove-image]'), 'remove image'), 'click')
        dispatch(harness, query(harness, '[data-confirm-delete-media]'), 'click')
        await flush()
        expect(toastTexts(harness)).toContain('Media is in use')

        dismissToasts(harness)
        expect(toastTexts(harness)).toHaveLength(0)
    })

    it('wraps network failures with the request label', async () => {
        const harness = start()
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () => {
            throw new Error('offline')
        })

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        expect(toastTexts(harness)).toContain('Starting upload session failed: offline')
    })

    it('falls back to a generic message when a network error has none', async () => {
        const harness = placedHarness([mediaItem('m1')])
        onFetch(harness, 'PATCH', '/api/characters/c1', () => {
            throw new Error('')
        })

        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await flush()

        expect(toastTexts(harness)).toContain('Network request failed')
    })

    it('records navigator connection details in chunk failure diagnostics', async () => {
        const harness = start()
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        vi.stubGlobal('navigator', {
            onLine: false,
            userAgent: 'test-agent',
            connection: {type: 'wifi', effectiveType: '4g', downlink: 10, rtt: 50, saveData: false},
        })
        routeChunkedUpload(harness)
        queueXhrEvent(harness, 'onerror')

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await settle(harness)

        const diagnostics = warn.mock.calls.find((call) => call[0] === 'Chunk upload network failure')?.[1] as Record<string, unknown>
        expect(diagnostics).toMatchObject({
            online: false,
            connectionType: 'wifi',
            effectiveType: '4g',
            downlinkMbps: 10,
            rttMs: 50,
            saveData: false,
            eventType: 'error',
            errorName: 'Error',
        })
        expect(mediaInRow(harness, 0)).toEqual(['m9'])
    })

    it('forwards upload progress events to the progress callback', async () => {
        const harness = start()
        routeChunkedUpload(harness, 'm9', {chunkSize: 1024})
        harness.queueXhr((xhr) => {
            xhr.upload.onprogress?.({lengthComputable: false, loaded: 10, total: 100})
            xhr.upload.onprogress?.({lengthComputable: true, loaded: 10, total: 0})
            xhr.upload.onprogress?.({lengthComputable: true, loaded: 10, total: 100})
            xhr.onload?.()
        })

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        expect(mediaInRow(harness, 0)).toEqual(['m9'])
    })

    it('accepts chunk responses with an empty body', async () => {
        const harness = start()
        routeChunkedUpload(harness)
        queueXhrStatus(harness, 200, '')

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        const body = lastBody(harness, 'POST', '/media/chunked/complete')
        expect((body.sfwUpload as {parts: unknown[]}).parts).toEqual([null])
    })

    it('falls back to the page chunk size and reports missing sessions', async () => {
        const harness = start()
        let attempts = 0
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () => {
            attempts += 1
            if (attempts === 1) return jsonResponse({mediaId: 'm9', uploads: {}})
            return jsonResponse({mediaId: 'm9', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw'}}})
        })
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/complete', () => jsonResponse({media: mediaItem('m9')}))

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()
        expect(toastTexts(harness)).toContain('Upload could not be initialized.')

        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()
        expect(harness.xhrRequests[0]?.url).toContain('/up-sfw/1?')
        expect(mediaInRow(harness, 0)).toEqual(['m9'])
    })

    it('logs abort failures without masking the original error', async () => {
        const harness = start()
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
        routeChunkedUpload(harness)
        harness.fetchMock.routes = harness.fetchMock.routes.filter((route) => route.method !== 'DELETE')
        onFetch(harness, 'DELETE', '/api/characters/c1/media/chunked', () => {
            throw new Error('abort channel down')
        })
        queueXhrStatus(harness, 400, '{"error":"Chunk rejected"}')

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        expect(toastTexts(harness)).toContain('Chunk rejected')
        expect(warn.mock.calls.some((call) => String(call[0]).includes('Unable to abort chunked gallery upload'))).toBe(true)
    })

    it('rejects gallery job results whose failure has no message', async () => {
        const harness = start()
        harness.window.myocUploadCenter = {
            track: (_result: unknown, options: TrackOptions) => {
                harness.trackOptions = options
            },
        }
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () =>
            jsonResponse({mediaId: 'm9', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024}}}),
        )
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/complete', () => jsonResponse({job: {id: 'job-1'}}))

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        required(harness.trackOptions, 'track options').onFailed(new Error(''))
        await flush()
        expect(toastTexts(harness)).toContain('Gallery image could not be processed.')
    })
})

describe('bulk upload extras', () => {
    it('opens the bulk modal from its button and tolerates empty selections', () => {
        const harness = start()
        dispatch(harness, byId(harness, 'bulk-upload-images'), 'click')
        expect(dialogState(harness, 'bulk-upload-modal').open).toBe(true)

        dispatch(harness, filesField(harness), 'change')
        expect(Array.from(byId(harness, 'bulk-upload-list').children)).toHaveLength(0)
    })

    it('uploads through the upload center job flow and shows processing state', async () => {
        const harness = start()
        const jobOptions: TrackOptions[] = []
        harness.window.myocUploadCenter = {
            track: (_result: unknown, options: TrackOptions) => {
                jobOptions.push(options)
            },
        }
        let counter = 0
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () => {
            counter += 1
            return jsonResponse({
                mediaId: `bulk${counter}`,
                uploads: {sfw: {uploadId: `up-${counter}`, imageKey: `key-${counter}`, chunkSize: 1024}},
            })
        })
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/complete', () => jsonResponse({job: {id: `job-${counter}`}}))

        setFiles(filesField(harness), [imageFile('a.png', new Uint8Array(1200)), imageFile('b.png')])
        dispatch(harness, filesField(harness), 'change')
        dispatch(harness, byId(harness, 'bulk-upload-form'), 'submit')
        await flush()

        expect(byId(harness, 'bulk-upload-progress-summary').textContent).toBe('Processing image 1 of 2')
        const first = required(jobOptions[0], 'first job options')
        first.onReady({media: mediaItem('bulk1')})
        await flush()
        expect(byId(harness, 'bulk-upload-progress-summary').textContent).toBe('Processing image 2 of 2')

        const second = required(jobOptions[1], 'second job options')
        second.onReady({media: mediaItem('bulk2')})
        await flush()

        expect(byId(harness, 'bulk-upload-progress-summary').textContent).toBe('Uploaded 2 images')
        expect(poolItems(harness)).toHaveLength(2)
    })

    it('keeps artist fields optional when the list markup is cleared', async () => {
        const harness = start()
        let counter = 0
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () => {
            counter += 1
            return jsonResponse({
                mediaId: `bulk${counter}`,
                uploads: {
                    sfw: {uploadId: `up-${counter}`, imageKey: `key-${counter}`, chunkSize: 1024},
                    nsfw: {uploadId: `nup-${counter}`, imageKey: `nkey-${counter}`, chunkSize: 1024},
                },
            })
        })
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/complete', () => jsonResponse({media: mediaItem(`bulk${counter}`)}))

        setFiles(filesField(harness), [imageFile('a.png'), imageFile('b.png')])
        dispatch(harness, filesField(harness), 'change')

        const nsfwInput = required(query(harness, '[data-bulk-nsfw-input="0"]'), 'nsfw input') as unknown as Field
        nsfwInput.checked = true
        all(harness, '[data-bulk-artist-input]').forEach((input) => {
            input.remove()
        })

        dispatch(harness, byId(harness, 'bulk-upload-form'), 'submit')
        await settle(harness)

        const bodies = callsFor(harness, 'POST', '/media/chunked/complete').map((call) =>
            JSON.parse(String((call[1] as {body: string}).body)),
        )
        expect(bodies[0]).toMatchObject({nsfwArtist: '', sfwArtist: ''})
        expect(bodies[1]).toMatchObject({sfwArtist: '', nsfwArtist: ''})
    })
})

function filesField(harness: Harness): Field {
    return fieldById(harness, 'bulk-gallery-image-files')
}

describe('late gallery media', () => {
    it('keeps a credits round-trip save over a delayed response that recreates its revision', async () => {
        const harness = placedHarness([mediaItem('m1', {sfwArtist: 'Old'}), mediaItem('m2')])
        // The page and its Upload Center stay mounted; only the editor revalidates.
        harness.window.myocUploadCenter = {track: vi.fn()}
        let settleFirst: ((value: unknown) => void) | undefined
        let predecessorSave = true
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/complete', () => {
            if (predecessorSave) {
                predecessorSave = false
                return new Promise((resolve) => {
                    settleFirst = resolve
                })
            }
            return jsonResponse({media: mediaItem('m1', {sfwArtist: 'Old'})})
        })

        // The predecessor saves replacement credits for m1; the commit lands
        // while the response is still pending.
        openEditModal(harness)
        fieldById(harness, 'edit-gallery-image-sfw-artist').value = 'Replaced'
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        // The successor's server pass includes the pending save's commit.
        dispose = initCharacterSettings(
            baseOptions({
                media: [mediaItem('m1', {sfwArtist: 'Replaced'}), mediaItem('m2')],
                galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1', 'm2']}])],
            }),
        )
        // An unrelated save on another item, then the owner restores m1's
        // original credits, recreating the revision tuple the pending response
        // was based on.
        onFetch(harness, 'POST', '/api/characters/c1/media/m2/chunked/complete', () =>
            jsonResponse({media: mediaItem('m2', {sfwArtist: 'Author'})}),
        )
        dispatch(harness, required(poolItems(harness)[1]?.querySelector('[data-edit-image-artist]'), 'edit button'), 'click')
        fieldById(harness, 'edit-gallery-image-sfw-artist').value = 'Author'
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await settle(harness)

        openEditModal(harness)
        fieldById(harness, 'edit-gallery-image-sfw-artist').value = 'Old'
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await settle(harness)
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Old')

        // The delayed response says it replaced the revision the restore
        // recreated, and the tuple check matches — but this page already
        // committed a save that replaced the response's own revision, so the
        // delayed record is an ancestor of local state and must not be adopted.
        onFetch(harness, 'GET', '/api/characters/c1/media/m1/revision', () =>
            jsonResponse({revision: revisionOf(mediaItem('m1', {sfwArtist: 'Old'}))}),
        )
        settleFirst?.(jsonResponse({media: mediaItem('m1', {sfwArtist: 'Replaced'})}))
        await settle(harness)
        // The server no longer holds the delayed record's revision: it is the
        // ancestor the local history described, so the page keeps its own save.
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Old')
    })

    async function lateResponseAfterCreditsRoundTrip(): Promise<{harness: Harness; settleLate: (artist: string) => void}> {
        const harness = placedHarness([mediaItem('m1', {sfwArtist: 'Old'})])
        // The page and its Upload Center stay mounted; only the editor revalidates.
        harness.window.myocUploadCenter = {track: vi.fn()}
        let settleFirst: ((value: unknown) => void) | undefined
        const completes = [
            () =>
                new Promise((resolve) => {
                    settleFirst = resolve
                }),
            () => jsonResponse({media: mediaItem('m1', {sfwArtist: 'Old'})}),
            () => jsonResponse({media: mediaItem('m1', {sfwArtist: 'Now'})}),
        ]
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/complete', () =>
            required(completes.shift() ?? completes[2], 'completion response')(),
        )

        // The predecessor saves replacement credits for m1; the commit lands
        // while the response is still pending.
        openEditModal(harness)
        fieldById(harness, 'edit-gallery-image-sfw-artist').value = 'Replaced'
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        // The successor's server pass includes the pending save's commit.
        dispose = initCharacterSettings(
            baseOptions({media: [mediaItem('m1', {sfwArtist: 'Replaced'})], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])]}),
        )
        // The owner restores m1's original credits, recreating the revision
        // tuple the pending response was based on.
        openEditModal(harness)
        fieldById(harness, 'edit-gallery-image-sfw-artist').value = 'Old'
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await settle(harness)
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Old')

        return {harness, settleLate: (artist: string) => settleFirst?.(jsonResponse({media: mediaItem('m1', {sfwArtist: artist})}))}
    }

    it('adopts a late response the server confirms as the current revision', async () => {
        const {harness, settleLate} = await lateResponseAfterCreditsRoundTrip()
        // The delayed save was the newest commit after all: a later save made
        // the same credits transition again, and the local history cannot tell
        // the two commits apart. The server can.
        onFetch(harness, 'GET', '/api/characters/c1/media/m1/revision', () =>
            jsonResponse({revision: revisionOf(mediaItem('m1', {sfwArtist: 'Replaced'}))}),
        )
        settleLate('Replaced')
        await settle(harness)
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Replaced')
    })

    it('keeps its own record when the revision re-check fails', async () => {
        const {harness, settleLate} = await lateResponseAfterCreditsRoundTrip()
        onFetch(harness, 'GET', '/api/characters/c1/media/m1/revision', () => jsonResponse({error: 'nope'}, {ok: false, status: 500}))
        settleLate('Replaced')
        await settle(harness)
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Old')
    })

    it('discards a revision re-check whose local record changed while it was in flight', async () => {
        const {harness, settleLate} = await lateResponseAfterCreditsRoundTrip()
        let resolveRecheck: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'GET',
            '/api/characters/c1/media/m1/revision',
            () =>
                new Promise((resolve) => {
                    resolveRecheck = resolve
                }),
        )
        settleLate('Replaced')
        await settle(harness)
        // The owner saves again while the re-check is pending; the re-check's
        // answer belongs to a record the page no longer holds.
        openEditModal(harness)
        fieldById(harness, 'edit-gallery-image-sfw-artist').value = 'Now'
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await settle(harness)
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Now')
        resolveRecheck?.(jsonResponse({revision: revisionOf(mediaItem('m1', {sfwArtist: 'Replaced'}))}))
        await settle(harness)
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Now')
    })

    it('hands a revision re-check that lands after the editor remounted to the successor', async () => {
        const {harness, settleLate} = await lateResponseAfterCreditsRoundTrip()
        let resolveRecheck: ((value: unknown) => void) | undefined
        let recheckCalls = 0
        onFetch(harness, 'GET', '/api/characters/c1/media/m1/revision', () => {
            recheckCalls += 1
            if (recheckCalls === 1) {
                return new Promise((resolve) => {
                    resolveRecheck = resolve
                })
            }
            return jsonResponse({revision: revisionOf(mediaItem('m1', {sfwArtist: 'Replaced'}))})
        })
        settleLate('Replaced')
        await settle(harness)
        dispose?.()
        dispose = null
        dispose = initCharacterSettings(
            baseOptions({media: [mediaItem('m1', {sfwArtist: 'Old'})], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])]}),
        )
        // The first successor is gone when its check lands: the entry is
        // handed to the new controller, which runs its own check and adopts
        // the confirmed record.
        resolveRecheck?.(jsonResponse({revision: revisionOf(mediaItem('m1', {sfwArtist: 'Replaced'}))}))
        await settle(harness)
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Replaced')
    })

    it("adopts a late replacement that postdates this page's record", async () => {
        const harness = placedHarness([mediaItem('m1', {sfwArtist: 'Old'})])
        harness.window.myocUploadCenter = {track: vi.fn()}
        let settleDelayed: ((value: unknown) => void) | undefined
        const completes = [
            () => jsonResponse({media: mediaItem('m1', {sfwArtist: 'Mid'})}),
            () =>
                new Promise((resolve) => {
                    settleDelayed = resolve
                }),
        ]
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/complete', () => required(completes.shift(), 'completion response')())

        // The owner saves twice: the first save is acknowledged, the second
        // save's response is still pending when the page hands over.
        openEditModal(harness)
        fieldById(harness, 'edit-gallery-image-sfw-artist').value = 'Mid'
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await settle(harness)
        openEditModal(harness)
        fieldById(harness, 'edit-gallery-image-sfw-artist').value = 'New'
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        // A revalidation whose server pass read the media before either
        // commit mounts the page: its record predates the delayed response.
        onFetch(harness, 'GET', '/api/characters/c1/media/m1/revision', () =>
            jsonResponse({revision: revisionOf(mediaItem('m1', {sfwArtist: 'New'}))}),
        )
        dispose = initCharacterSettings(
            baseOptions({media: [mediaItem('m1', {sfwArtist: 'Old'})], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])]}),
        )
        settleDelayed?.(jsonResponse({media: mediaItem('m1', {sfwArtist: 'New'})}))
        await settle(harness)

        // The local mismatch here means the page is behind, not ahead: the
        // server confirms the delayed record as current, so it is adopted.
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('New')
    })

    it('serializes media revision re-checks so the newest commit is adopted', async () => {
        const harness = placedHarness([mediaItem('m1', {sfwArtist: 'Old'})])
        // Two delayed replacement records for one media id reach the mounted
        // page in one flush: the first commit's record and, chained on it,
        // the newest commit's record. The page holds neither revision.
        const bridge = required(
            (
                harness.window as unknown as {
                    myocLateGalleryMedia?: {
                        queue: Array<{characterId: string; media: unknown; basedOn: string | null}>
                        flush?: (() => void) | null
                    }
                }
            ).myocLateGalleryMedia,
            'late media bridge',
        )
        let resolveMid: ((value: unknown) => void) | undefined
        let resolveNew: ((value: unknown) => void) | undefined
        let recheckCalls = 0
        onFetch(harness, 'GET', '/api/characters/c1/media/m1/revision', () => {
            recheckCalls += 1
            return new Promise((resolve) => {
                if (recheckCalls === 1) resolveMid = resolve
                else resolveNew = resolve
            })
        })
        bridge.queue.push({
            characterId: 'c1',
            media: mediaItem('m1', {sfwArtist: 'Mid'}),
            basedOn: revisionOf(mediaItem('m1', {sfwArtist: 'Before'})),
        })
        bridge.queue.push({
            characterId: 'c1',
            media: mediaItem('m1', {sfwArtist: 'New'}),
            basedOn: revisionOf(mediaItem('m1', {sfwArtist: 'Mid'})),
        })
        bridge.flush?.()
        await settle(harness)

        // The first check reads the server at the first commit and adopts it;
        // the second check then starts against what the first left behind and
        // adopts the newest commit. Overlapping checks would instead leave
        // the page on the first commit: the second answer's identity guard
        // would reject it after the first adoption replaced the record.
        resolveMid?.(jsonResponse({revision: revisionOf(mediaItem('m1', {sfwArtist: 'Mid'}))}))
        await settle(harness)
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Mid')
        resolveNew?.(jsonResponse({revision: revisionOf(mediaItem('m1', {sfwArtist: 'New'}))}))
        await settle(harness)
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('New')
    })

    it('does not adopt a queued media re-check after the media was deleted', async () => {
        const harness = placedHarness([mediaItem('m1', {sfwArtist: 'Old'})])
        const bridge = required(
            (
                harness.window as unknown as {
                    myocLateGalleryMedia?: {
                        queue: Array<{characterId: string; media: unknown; basedOn: string | null}>
                        flush?: (() => void) | null
                    }
                }
            ).myocLateGalleryMedia,
            'late media bridge',
        )
        let resolveMid: ((value: unknown) => void) | undefined
        let resolveNew: ((value: unknown) => void) | undefined
        let recheckCalls = 0
        onFetch(harness, 'GET', '/api/characters/c1/media/m1/revision', () => {
            recheckCalls += 1
            return new Promise((resolve) => {
                if (recheckCalls === 1) resolveMid = resolve
                else resolveNew = resolve
            })
        })
        bridge.queue.push({
            characterId: 'c1',
            media: mediaItem('m1', {sfwArtist: 'Mid'}),
            basedOn: revisionOf(mediaItem('m1', {sfwArtist: 'Before'})),
        })
        bridge.queue.push({
            characterId: 'c1',
            media: mediaItem('m1', {sfwArtist: 'New'}),
            basedOn: revisionOf(mediaItem('m1', {sfwArtist: 'Mid'})),
        })
        bridge.flush?.()
        await settle(harness)

        // The owner confirms a delete while the first check is in flight; it
        // is confirmed after the first adoption and before the second check
        // starts, so the second check begins against a deleted record.
        let settleDelete: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'DELETE',
            '/api/characters/c1/media/m1',
            () =>
                new Promise((resolve) => {
                    settleDelete = resolve
                }),
        )
        dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-remove-image]'), 'remove image'), 'click')
        dispatch(harness, query(harness, '[data-confirm-delete-media]'), 'click')
        await flush()
        resolveMid?.(jsonResponse({revision: revisionOf(mediaItem('m1', {sfwArtist: 'Mid'}))}))
        settleDelete?.(jsonResponse({}, {status: 204}))
        await settle(harness)
        expect(poolItems(harness)).toHaveLength(0)

        // The second check's answer must not resurrect the deleted record.
        resolveNew?.(jsonResponse({revision: revisionOf(mediaItem('m1', {sfwArtist: 'New'}))}))
        await settle(harness)
        expect(poolItems(harness)).toHaveLength(0)
    })

    it('adopts the newest media revision when late notifications arrive out of commit order', async () => {
        const harness = placedHarness([mediaItem('m1', {sfwArtist: 'Old'})])
        // The newest commit's record is flushed first, and both reads return
        // the newest revision: the matching answer must land even though its
        // check was issued first.
        const bridge = required(
            (
                harness.window as unknown as {
                    myocLateGalleryMedia?: {
                        queue: Array<{characterId: string; media: unknown; basedOn: string | null}>
                        flush?: (() => void) | null
                    }
                }
            ).myocLateGalleryMedia,
            'late media bridge',
        )
        onFetch(harness, 'GET', '/api/characters/c1/media/m1/revision', () =>
            jsonResponse({revision: revisionOf(mediaItem('m1', {sfwArtist: 'New'}))}),
        )
        bridge.queue.push({
            characterId: 'c1',
            media: mediaItem('m1', {sfwArtist: 'New'}),
            basedOn: revisionOf(mediaItem('m1', {sfwArtist: 'Mid'})),
        })
        bridge.queue.push({
            characterId: 'c1',
            media: mediaItem('m1', {sfwArtist: 'Mid'}),
            basedOn: revisionOf(mediaItem('m1', {sfwArtist: 'Before'})),
        })
        bridge.flush?.()
        await settle(harness)

        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('New')
    })

    it('keeps later media revision checks moving when one stalls', async () => {
        const harness = placedHarness([mediaItem('m1', {sfwArtist: 'Old'})])
        const bridge = required(
            (
                harness.window as unknown as {
                    myocLateGalleryMedia?: {
                        queue: Array<{characterId: string; media: unknown; basedOn: string | null}>
                        flush?: (() => void) | null
                    }
                }
            ).myocLateGalleryMedia,
            'late media bridge',
        )
        let recheckCalls = 0
        onFetch(harness, 'GET', '/api/characters/c1/media/m1/revision', (request: {signal?: AbortSignal}) => {
            recheckCalls += 1
            if (recheckCalls === 1) {
                return new Promise((_resolve, reject) => {
                    request.signal?.addEventListener('abort', () => reject(new Error('Request aborted')))
                })
            }
            return jsonResponse({revision: revisionOf(mediaItem('m1', {sfwArtist: 'New'}))})
        })
        bridge.queue.push({
            characterId: 'c1',
            media: mediaItem('m1', {sfwArtist: 'Mid'}),
            basedOn: revisionOf(mediaItem('m1', {sfwArtist: 'Before'})),
        })
        bridge.queue.push({
            characterId: 'c1',
            media: mediaItem('m1', {sfwArtist: 'New'}),
            basedOn: revisionOf(mediaItem('m1', {sfwArtist: 'Mid'})),
        })
        bridge.flush?.()
        await settle(harness)

        // The stalled first check is cut off by its deadline and leaves the
        // record alone; the second check then runs and adopts the newest
        // commit instead of waiting on the stalled connection forever.
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('New')
    })

    it('keeps a deleted media record deleted when its revision re-check lands', async () => {
        const {harness, settleLate} = await lateResponseAfterCreditsRoundTrip()
        let resolveRecheck: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'GET',
            '/api/characters/c1/media/m1/revision',
            () =>
                new Promise((resolve) => {
                    resolveRecheck = resolve
                }),
        )
        settleLate('Replaced')
        await settle(harness)

        // The owner deletes the media while the re-check is in flight.
        let settleDelete: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'DELETE',
            '/api/characters/c1/media/m1',
            () =>
                new Promise((resolve) => {
                    settleDelete = resolve
                }),
        )
        dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-remove-image]'), 'remove image'), 'click')
        dispatch(harness, query(harness, '[data-confirm-delete-media]'), 'click')
        await flush()
        settleDelete?.(jsonResponse({}, {status: 204}))
        await settle(harness)
        expect(poolItems(harness)).toHaveLength(0)

        // The re-check's answer must not resurrect the deleted record.
        resolveRecheck?.(jsonResponse({revision: revisionOf(mediaItem('m1', {sfwArtist: 'Replaced'}))}))
        await settle(harness)
        expect(poolItems(harness)).toHaveLength(0)
    })

    it('binds an open edit draft to the revision it displayed', async () => {
        const harness = placedHarness([mediaItem('m1', {sfwArtist: 'Old'})])
        // The page and its Upload Center stay mounted; only the editor revalidates.
        harness.window.myocUploadCenter = {track: vi.fn()}
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/init', () =>
            jsonResponse({mediaId: 'm1', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024}}}),
        )
        let settleComplete: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'POST',
            '/api/characters/c1/media/m1/chunked/complete',
            () =>
                new Promise((resolve) => {
                    settleComplete = resolve
                }),
        )

        openEditModal(harness)
        setFiles(fieldById(harness, 'edit-gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, fieldById(harness, 'edit-gallery-image-sfw-file'), 'change')
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        dispose = initCharacterSettings(
            baseOptions({media: [mediaItem('m1', {sfwArtist: 'Old'})], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])]}),
        )
        // The successor opens its edit dialog on the pre-commit version.
        openEditModal(harness)

        // The predecessor's replacement commits while the dialog is open, and the
        // live controller adopts the committed record.
        settleComplete?.(jsonResponse({media: mediaItem('m1', {sfwArtist: 'Replaced', sfwImageKey: 'key-sfw'})}))
        await settle(harness)
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Replaced')

        // Submitting the still-open draft must bind to the version it displayed,
        // so the stale submission conflicts instead of overwriting the
        // committed credits with values the user never saw.
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/complete', () =>
            jsonResponse({media: mediaItem('m1', {sfwArtist: 'Draft'})}),
        )
        fieldById(harness, 'edit-gallery-image-sfw-artist').value = 'Draft'
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await settle(harness)

        expect(lastBody(harness, 'POST', '/media/m1/chunked/complete')).toMatchObject({
            expectedMediaRevision: revisionOf(mediaItem('m1', {sfwArtist: 'Old'})),
            sfwArtist: 'Draft',
        })
    })

    it('keeps a newer record when a queued replacement is based on an older revision', async () => {
        const harness = placedHarness([mediaItem('m1', {sfwArtist: 'Old'})])
        // The page and its Upload Center stay mounted; only the editor revalidates.
        harness.window.myocUploadCenter = {track: vi.fn()}
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/init', () =>
            jsonResponse({mediaId: 'm1', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024}}}),
        )
        let settleComplete: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'POST',
            '/api/characters/c1/media/m1/chunked/complete',
            () =>
                new Promise((resolve) => {
                    settleComplete = resolve
                }),
        )

        openEditModal(harness)
        setFiles(fieldById(harness, 'edit-gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, fieldById(harness, 'edit-gallery-image-sfw-file'), 'change')
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        // The successor's server pass is newer than the pending session's base:
        // the credits already differ from what that session replaced.
        dispose = initCharacterSettings(
            baseOptions({media: [mediaItem('m1', {sfwArtist: 'Newer'})], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])]}),
        )

        settleComplete?.(jsonResponse({media: mediaItem('m1', {sfwArtist: 'Replaced', sfwImageKey: 'key-sfw'})}))
        await settle(harness)

        // The delayed job result carries completion-time media; it must not roll
        // the newer record back to an older snapshot.
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Newer')
    })

    it('hands a replacement committed across revalidation to the live successor', async () => {
        const harness = placedHarness([mediaItem('m1', {sfwArtist: 'Old'})])
        // The page and its Upload Center stay mounted; only the editor revalidates.
        harness.window.myocUploadCenter = {track: vi.fn()}
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/init', () =>
            jsonResponse({mediaId: 'm1', uploads: {sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024}}}),
        )
        let settleComplete: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'POST',
            '/api/characters/c1/media/m1/chunked/complete',
            () =>
                new Promise((resolve) => {
                    settleComplete = resolve
                }),
        )

        openEditModal(harness)
        setFiles(fieldById(harness, 'edit-gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, fieldById(harness, 'edit-gallery-image-sfw-file'), 'change')
        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        // A replacement mounts from a server pass rendered before the commit.
        dispose = initCharacterSettings(
            baseOptions({media: [mediaItem('m1', {sfwArtist: 'Old'})], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1']}])]}),
        )
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Old')

        // The predecessor's replacement commits now.
        settleComplete?.(jsonResponse({media: mediaItem('m1', {sfwArtist: 'Replaced', sfwImageKey: 'key-sfw'})}))
        await settle(harness)

        // The live controller adopts the committed record: the thumb shows the
        // new credits and its next edit will send the committed revision.
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Replaced')
        openEditModal(harness)
        expect(fieldById(harness, 'edit-gallery-image-sfw-artist').value).toBe('Replaced')
    })

    it('releases staged uploads when the page navigates away before the final request', async () => {
        const harness = start()
        routeChunkedUpload(harness)
        let heldChunk: FakeXhrInstance | undefined
        harness.queueXhr((xhr) => {
            heldChunk = xhr
        })

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile('big.png', new Uint8Array(1200))])
        dispatch(harness, fieldById(harness, 'gallery-image-sfw-file'), 'change')
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        // Client-side navigation removes the editor and its Upload Center.
        dispose?.()
        dispose = null

        required(heldChunk, 'held chunk').onload?.()
        await settle(harness)

        // No monitor can follow an accepted job, so the session is released
        // instead of the final request accepting background work.
        expect(callsFor(harness, 'POST', '/media/chunked/complete')).toHaveLength(0)
        expect(callsFor(harness, 'DELETE', '/media/chunked/m9/sfw/up-sfw')).toHaveLength(1)
    })
    it('adopts gallery media that finishes after a replacement editor mounts', async () => {
        const harness = start()
        // The page and its Upload Center stay mounted; only the editor revalidates.
        harness.window.myocUploadCenter = {track: vi.fn()}
        routeChunkedUpload(harness)
        let heldChunk: FakeXhrInstance | undefined
        harness.queueXhr((xhr) => {
            heldChunk = xhr
        })

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile('big.png', new Uint8Array(1200))])
        dispatch(harness, fieldById(harness, 'gallery-image-sfw-file'), 'change')
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        // Same-character revalidation: the replacement mounts, then the old
        // controller's disposal must not release the successor's flush handler.
        const firstDispose = dispose
        dispose = null
        dispose = initCharacterSettings(baseOptions())
        firstDispose?.()

        required(heldChunk, 'held chunk').onload?.()
        await settle(harness)

        expect(mediaInRow(harness, 0)).toEqual(['m9'])

        // The replacement's gallery save now includes the adopted media.
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {description: '', name: 'Raz'}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await settle(harness)

        expect(JSON.stringify(lastBody(harness, 'PUT', '/api/characters/c1/gallery'))).toContain('"m9"')
    })

    it('adopts media that finished between disposal and remount and keeps other characters queued', async () => {
        const harness = start()
        // The page and its Upload Center stay mounted; only the editor revalidates.
        harness.window.myocUploadCenter = {track: vi.fn()}
        routeChunkedUpload(harness)
        let heldChunk: FakeXhrInstance | undefined
        harness.queueXhr((xhr) => {
            heldChunk = xhr
        })

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile('big.png', new Uint8Array(1200))])
        dispatch(harness, fieldById(harness, 'gallery-image-sfw-file'), 'change')
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        required(heldChunk, 'held chunk').onload?.()
        await settle(harness)

        // An entry for another character must stay queued for its own editor.
        const bridge = (harness.window as unknown as {myocLateGalleryMedia: {queue: Array<{characterId: string; media: unknown}>}})
            .myocLateGalleryMedia
        bridge.queue.push({characterId: 'other', media: mediaItem('z9')})

        dispose = initCharacterSettings(baseOptions())

        expect(mediaInRow(harness, 0)).toEqual(['m9'])
        expect(bridge.queue.map((entry) => entry.characterId)).toEqual(['other'])
    })

    it('adopts late media only once when the replacement already includes it', async () => {
        const harness = start()
        // The page and its Upload Center stay mounted; only the editor revalidates.
        harness.window.myocUploadCenter = {track: vi.fn()}
        routeChunkedUpload(harness)
        let heldChunk: FakeXhrInstance | undefined
        harness.queueXhr((xhr) => {
            heldChunk = xhr
        })

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile('big.png', new Uint8Array(1200))])
        dispatch(harness, fieldById(harness, 'gallery-image-sfw-file'), 'change')
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        required(heldChunk, 'held chunk').onload?.()
        await settle(harness)
        expect(callsFor(harness, 'POST', '/media/chunked/complete')).toHaveLength(1)

        dispose = initCharacterSettings(baseOptions({media: [mediaItem('m9')], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m9']}])]}))

        // The queued late result must not place the snapshot's media a second time.
        expect(mediaInRow(harness, 0)).toEqual(['m9'])
    })

    it('drops layout references the server pass has no media for', async () => {
        const harness = start({
            media: [mediaItem('m1')],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['m1', 'gone']}])],
        })

        expect(mediaInRow(harness, 0)).toEqual(['m1'])
        expect(poolItems(harness)).toHaveLength(1)

        // The gallery save the server receives references only known media.
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {description: '', name: 'Raz'}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await settle(harness)

        const body = JSON.stringify(lastBody(harness, 'PUT', '/api/characters/c1/gallery'))
        expect(body).toContain('m1')
        expect(body).not.toContain('gone')
    })

    it('does not re-add media deleted before the old upload result arrives', async () => {
        const harness = start()
        // The page and its Upload Center stay mounted; only the editor revalidates.
        harness.window.myocUploadCenter = {track: vi.fn()}
        routeChunkedUpload(harness)
        let heldChunk: FakeXhrInstance | undefined
        harness.queueXhr((xhr) => {
            heldChunk = xhr
        })

        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile('big.png', new Uint8Array(1200))])
        dispatch(harness, fieldById(harness, 'gallery-image-sfw-file'), 'change')
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        // The revalidation server pass already includes the new media.
        dispose = initCharacterSettings(baseOptions({media: [mediaItem('m9')], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m9']}])]}))

        // The user deletes it while the old controller's upload is still running.
        onFetch(harness, 'DELETE', '/api/characters/c1/media/m9', jsonResponse({}, {status: 204}))
        dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-remove-image]'), 'remove image'), 'click')
        dispatch(harness, query(harness, '[data-confirm-delete-media]'), 'click')
        await settle(harness)
        expect(poolItems(harness)).toHaveLength(0)

        required(heldChunk, 'held chunk').onload?.()
        await settle(harness)

        expect(mediaInRow(harness, 0)).toEqual([])
        expect(poolItems(harness)).toHaveLength(0)

        // The successor's gallery save still succeeds, and the layout the server
        // receives references nothing — not the deleted record the late result carried.
        onFetch(harness, 'PATCH', '/api/characters/c1', () => jsonResponse({character: {description: '', name: 'Raz'}}))
        onFetch(harness, 'PUT', '/api/characters/c1/gallery', () => jsonResponse({}))
        dispatch(harness, byId(harness, 'character-settings-form'), 'submit')
        await settle(harness)

        expect(toastTexts(harness)).toContain('Character settings saved.')
        expect(callsFor(harness, 'PUT', '/api/characters/c1/gallery')).toHaveLength(1)
        expect(JSON.stringify(lastBody(harness, 'PUT', '/api/characters/c1/gallery'))).not.toContain('m9')
    })

    it('rejects a late upload result for media a previous controller deleted', async () => {
        const harness = start()
        // The page and its Upload Center stay mounted; only the editor revalidates.
        harness.window.myocUploadCenter = {track: vi.fn()}
        routeChunkedUpload(harness)
        let heldChunk: FakeXhrInstance | undefined
        harness.queueXhr((xhr) => {
            heldChunk = xhr
        })

        // The first controller starts an upload that will finish late.
        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile('big.png', new Uint8Array(1200))])
        dispatch(harness, fieldById(harness, 'gallery-image-sfw-file'), 'change')
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        // The second controller sees the committed media and deletes it for good.
        dispose = initCharacterSettings(baseOptions({media: [mediaItem('m9')], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m9']}])]}))
        onFetch(harness, 'DELETE', '/api/characters/c1/media/m9', jsonResponse({}, {status: 204}))
        dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-remove-image]'), 'remove image'), 'click')
        dispatch(harness, query(harness, '[data-confirm-delete-media]'), 'click')
        await settle(harness)
        expect(poolItems(harness)).toHaveLength(0)

        dispose?.()
        dispose = null
        // A third controller mounts after the deletion; the server pass no longer lists it.
        dispose = initCharacterSettings(baseOptions({galleryTabs: [tab('t1', 'A', [{mediaIds: []}])]}))

        // The first controller's upload completes now. Its result must not
        // resurrect the deleted media in the new controller's draft.
        required(heldChunk, 'held chunk').onload?.()
        await settle(harness)

        expect(mediaInRow(harness, 0)).toEqual([])
        expect(poolItems(harness)).toHaveLength(0)
    })

    it('keeps the deletion marker when a revalidation replaces the controller during the delete request', async () => {
        const harness = start()
        // The page and its Upload Center stay mounted; only the editor revalidates.
        harness.window.myocUploadCenter = {track: vi.fn()}
        routeChunkedUpload(harness)
        let heldChunk: FakeXhrInstance | undefined
        harness.queueXhr((xhr) => {
            heldChunk = xhr
        })

        // The first controller starts an upload that will finish late.
        setFiles(fieldById(harness, 'gallery-image-sfw-file'), [imageFile('big.png', new Uint8Array(1200))])
        dispatch(harness, fieldById(harness, 'gallery-image-sfw-file'), 'change')
        dispatch(harness, byId(harness, 'upload-image-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        // The second controller deletes the committed media, but a revalidation
        // replaces it while the delete request is still in flight.
        dispose = initCharacterSettings(baseOptions({media: [mediaItem('m9')], galleryTabs: [tab('t1', 'A', [{mediaIds: ['m9']}])]}))
        let resolveDelete: ((response: ReturnType<typeof jsonResponse>) => void) | undefined
        onFetch(
            harness,
            'DELETE',
            '/api/characters/c1/media/m9',
            () =>
                new Promise((resolve) => {
                    resolveDelete = resolve
                }),
        )
        dispatch(harness, required(poolItems(harness)[0]?.querySelector('[data-remove-image]'), 'remove image'), 'click')
        dispatch(harness, query(harness, '[data-confirm-delete-media]'), 'click')
        await flush()

        dispose?.()
        dispose = null
        required(resolveDelete, 'delete resolver')(jsonResponse({}, {status: 204}))
        await settle(harness)

        // A third controller mounts after the deletion completed server-side.
        dispose = initCharacterSettings(baseOptions({galleryTabs: [tab('t1', 'A', [{mediaIds: []}])]}))

        // The first controller's upload completes now. The deletion the server
        // confirmed must stay rejected even though the confirming controller
        // was disposed mid-request.
        required(heldChunk, 'held chunk').onload?.()
        await settle(harness)

        expect(mediaInRow(harness, 0)).toEqual([])
        expect(poolItems(harness)).toHaveLength(0)
    })
})

describe('replacement without a media snapshot', () => {
    it('sends no expected revision when the target media is unknown at submit', async () => {
        const harness = placedHarness([mediaItem('m1')])
        onFetch(harness, 'POST', '/chunked/complete', () => jsonResponse({media: mediaItem('m1')}))

        openEditModal(harness)
        // Revalidation mounts a replacement controller, which closes the dialog and
        // clears its target; submitting the reused form now has no media snapshot.
        dispose?.()
        dispose = null
        dispose = initCharacterSettings(baseOptions())

        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await settle(harness)

        const body = lastBody(harness, 'POST', '/chunked/complete')
        expect(body).not.toHaveProperty('expectedMediaRevision')
    })
})

describe('edit dialog extras', () => {
    it('renders previews from original urls and handles missing media', async () => {
        const harness = placedHarness([
            mediaItem('m1', {
                sfwPreviewImageUrl: null,
                nsfwPreviewImageUrl: null,
                nsfwImageKey: 'n',
                nsfwImageUrl: 'https://media.test/n.png',
            }),
        ])

        openEditModal(harness)
        expect(query(harness, '[data-edit-sfw-preview]').querySelector('img')?.getAttribute('src')).toBe('https://media.test/m1-sfw.png')
        expect(query(harness, '[data-edit-nsfw-preview]').querySelector('img')?.getAttribute('src')).toBe('https://media.test/n.png')

        // Close the dialog, then click a removal toggle: the stale target has no media anymore.
        dispatch(harness, query(harness, '[data-close-edit-artist-modal]'), 'click')
        expect(dialogState(harness, 'edit-image-artist-modal').open).toBe(false)
        dispatch(harness, query(harness, '[data-remove-edit-sfw]'), 'click')
        expect(query(harness, '[data-edit-sfw-preview]').querySelector('img')?.getAttribute('src')).toBe('https://media.test/m1-sfw.png')
    })

    it('replaces both ratings through the chunked flow', async () => {
        const harness = placedHarness([mediaItem('m1')])
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/init', () =>
            jsonResponse({
                mediaId: 'm1',
                uploads: {
                    sfw: {uploadId: 'up-sfw', imageKey: 'key-sfw', chunkSize: 1024},
                    nsfw: {uploadId: 'up-nsfw', imageKey: 'key-nsfw', chunkSize: 1024},
                },
            }),
        )
        onFetch(harness, 'POST', '/api/characters/c1/media/m1/chunked/complete', () =>
            jsonResponse({media: mediaItem('m1', {sfwArtist: 'Both'})}),
        )

        openEditModal(harness)
        setFiles(fieldById(harness, 'edit-gallery-image-sfw-file'), [imageFile()])
        dispatch(harness, fieldById(harness, 'edit-gallery-image-sfw-file'), 'change')
        setFiles(fieldById(harness, 'edit-gallery-image-nsfw-file'), [imageFile('n.png')])
        dispatch(harness, fieldById(harness, 'edit-gallery-image-nsfw-file'), 'change')

        dispatch(harness, byId(harness, 'edit-image-artist-form'), 'submit')
        await flush()

        expect(harness.xhrRequests.map((request) => request.url)).toEqual([
            expect.stringContaining('/media/chunked/m1/sfw/up-sfw/1?'),
            expect.stringContaining('/media/chunked/m1/nsfw/up-nsfw/1?'),
        ])
        const body = lastBody(harness, 'POST', '/media/m1/chunked/complete')
        expect(body.sfwUpload).toBeDefined()
        expect(body.nsfwUpload).toBeDefined()
        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('alt')).toBe('Both')
    })
})

describe('page wiring extras', () => {
    it('renders the nsfw upload preview and rejects non-image previews', () => {
        const harness = start()

        setFiles(fieldById(harness, 'gallery-image-nsfw-file'), [imageFile('n.png')])
        dispatch(harness, fieldById(harness, 'gallery-image-nsfw-file'), 'change')
        expect(query(harness, '[data-upload-nsfw-preview]').querySelector('img')?.getAttribute('src')).toBe('blob:preview')

        setFiles(fieldById(harness, 'gallery-image-nsfw-file'), [imageFile('doc.pdf', new Uint8Array([1]), 'application/pdf')])
        dispatch(harness, fieldById(harness, 'gallery-image-nsfw-file'), 'change')
        expect(query(harness, '[data-upload-nsfw-preview]').textContent).toBe('No NSFW image selected')
    })

    it('closes dialogs from their cancel buttons', () => {
        const harness = start()

        dispatch(harness, byId(harness, 'upload-media-button'), 'click')
        dispatch(harness, query(harness, '[data-close-upload-modal]'), 'click')
        expect(dialogState(harness, 'upload-image-modal').open).toBe(false)

        dispatch(harness, byId(harness, 'bulk-upload-images'), 'click')
        dispatch(harness, query(harness, '[data-close-bulk-upload-modal]'), 'click')
        expect(dialogState(harness, 'bulk-upload-modal').open).toBe(false)

        dispatch(harness, required(tabButtons(harness)[1], 'element'), 'click')
        dispatch(harness, query(harness, '[data-close-gallery-tag-modal]'), 'click')
        expect(dialogState(harness, 'gallery-tag-modal').open).toBe(false)

        dispatch(harness, byId(harness, 'rename-active-gallery-tab'), 'click')
        dispatch(harness, query(harness, '[data-close-rename-gallery-tag-modal]'), 'click')
        expect(dialogState(harness, 'rename-gallery-tag-modal').open).toBe(false)

        dispatch(harness, byId(harness, 'delete-character-button'), 'click')
        dispatch(harness, query(harness, '[data-close-delete-modal]'), 'click')
        expect(dialogState(harness, 'delete-character-modal').open).toBe(false)
    })

    it('ignores force-width change events without a row shell or layout row', () => {
        const harness = placedHarness([mediaItem('m1')])

        const detached = harness.document.createElement('input')
        detached.dataset.toggleForceFullWidth = ''
        byId(harness, 'gallery-rows').appendChild(detached)
        dispatch(harness, detached, 'change')
        expect(mediaInRow(harness, 0)).toEqual(['m1'])

        const stale = rowsIn(harness)[0]?.querySelector('[data-toggle-force-full-width]') as unknown as Field | undefined
        void stale
        const rowShell = rowsIn(harness)[0]
        required(rowShell, 'row shell').dataset.galleryRow = '99'
        const toggle = required(rowShell?.querySelector('[data-toggle-force-full-width]'), 'toggle') as unknown as Field
        toggle.checked = true
        dispatch(harness, toggle, 'change')
        expect(mediaInRow(harness, 0)).toEqual(['m1'])
    })

    it('shows pool thumbs without any stored url', () => {
        const harness = start({
            media: [
                mediaItem('ghost', {
                    sfwImageKey: null,
                    sfwImageUrl: null,
                    sfwPreviewImageUrl: null,
                    nsfwImageKey: null,
                    nsfwImageUrl: null,
                    nsfwPreviewImageUrl: null,
                }),
            ],
            galleryTabs: [tab('t1', 'A', [{mediaIds: ['ghost']}])],
        })

        expect(poolItems(harness)[0]?.querySelector('img')?.getAttribute('src')).toBe('')

        openEditModal(harness)
        expect(query(harness, '[data-edit-sfw-preview]').textContent).toBe('No SFW image uploaded')
        expect(query(harness, '[data-edit-nsfw-preview]').textContent).toBe('No NSFW image uploaded')
    })

    it('resets the cropper when a second profile file is chosen', async () => {
        const harness = start()
        setFiles(fieldById(harness, 'character-profile-photo'), [imageFile()])
        dispatch(harness, fieldById(harness, 'character-profile-photo'), 'change')
        await flush()

        setFiles(fieldById(harness, 'character-profile-photo'), [imageFile('second.png')])
        dispatch(harness, fieldById(harness, 'character-profile-photo'), 'change')
        await flush()

        expect(harness.cropperInstances).toHaveLength(2)
        expect(harness.cropperInstances[0]?.destroyed).toBe(true)
        expect(vi.mocked(URL.revokeObjectURL)).toHaveBeenCalledWith('blob:preview')
    })

    it('ignores profile change events without a file', async () => {
        const harness = start()
        dispatch(harness, fieldById(harness, 'character-profile-photo'), 'change')
        await flush()

        expect(harness.cropperInstances).toHaveLength(0)
        expect(toastTexts(harness)).toHaveLength(0)
    })
})

describe('bulk upload progress plumbing', () => {
    it('shows retry notices and chunk progress inside the bulk modal', async () => {
        const harness = start()
        vi.spyOn(console, 'warn').mockImplementation(() => {})
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/init', () =>
            jsonResponse({mediaId: 'bulk1', uploads: {sfw: {uploadId: 'up-1', imageKey: 'key-1', chunkSize: 1024}}}),
        )
        onFetch(harness, 'POST', '/api/characters/c1/media/chunked/complete', () => jsonResponse({media: mediaItem('bulk1')}))
        queueXhrEvent(harness, 'onerror')
        harness.queueXhr((xhr) => {
            xhr.upload.onprogress?.({lengthComputable: true, loaded: 5, total: 0})
            xhr.upload.onprogress?.({lengthComputable: true, loaded: 5, total: 100})
            xhr.onload?.()
        })

        setFiles(filesField(harness), [imageFile('a.png')])
        dispatch(harness, filesField(harness), 'change')
        dispatch(harness, byId(harness, 'bulk-upload-form'), 'submit')
        await flush()
        expect(byId(harness, 'bulk-upload-progress-detail').textContent).toContain(
            'a.png - Uploading SFW chunk 1 failed, retrying 1 of 2: Uploading SFW chunk 1 failed: Network request failed',
        )
        await settle(harness)

        expect(harness.xhrRequests).toHaveLength(2)
        expect(byId(harness, 'bulk-upload-progress-detail').textContent).toBe('Bulk upload complete')
        expect(poolItems(harness)).toHaveLength(1)
    })
})
