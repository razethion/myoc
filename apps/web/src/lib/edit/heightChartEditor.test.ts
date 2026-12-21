import {parseHTML} from 'linkedom'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {initHeightChartEditor} from './heightChartEditor.mjs'

type FakeImageInstance = {
    src: string
    onload: null | (() => void)
    onerror: null | (() => void)
    naturalWidth: number
    naturalHeight: number
}

type DomWindow = EventTarget & {
    Event: typeof Event
    requestAnimationFrame?: (callback: () => void) => number
}

type Harness = {
    alphaData: (width: number, height: number) => Uint8ClampedArray
    canvasContext: {drawImage: () => void; getImageData: (x: number, y: number, w: number, h: number) => {data: Uint8ClampedArray}} | null
    canvasThrows: boolean
    document: Document
    fetchMock: ReturnType<typeof vi.fn> & {routes: Array<{method: string; url: string; response: () => unknown}>}
    imageFails: boolean
    imageHeight: number
    imageWidth: number
    images: FakeImageInstance[]
    timeouts: Map<number, () => void>
    window: DomWindow
}

const pageMarkup = `<!doctype html><html><body>
    <button id="save-height-chart" type="button"></button>
    <strong id="height-chart-status"></strong>
    <div id="height-chart-plot"></div>
    <input id="height-chart-image" type="file"/>
    <button id="remove-height-chart-image" type="button"></button>
    <input id="height-feet" type="number"/>
    <input id="height-inches" type="number"/>
    <input id="height-meters" type="number"/>
    <section id="height-chart-calibration"></section>
    <div id="height-chart-calibration-frame"></div>
    <output id="head-marker-value"></output>
    <output id="foot-marker-label">Foot</output>
    <output id="foot-marker-value"></output>
    <output id="nametag-marker-value"></output>
    <input id="head-marker" data-height-marker="top" type="range"/>
    <input id="foot-marker" data-height-marker="bottom" max="100" type="range"/>
    <input id="nametag-marker" data-nametag-marker type="range"/>
    <input id="cropped-feet-toggle" data-cropped-feet type="checkbox"/>
    <div data-height-chart-toast-region></div>
</body></html>`

const sparseMarkup = `<!doctype html><html><body>
    <button id="save-height-chart" type="button"></button>
    <div id="height-chart-plot"></div>
    <input id="height-chart-image" type="file"/>
    <button id="remove-height-chart-image" type="button"></button>
    <input id="height-feet" type="number"/>
    <input id="height-inches" type="number"/>
    <input id="height-meters" type="number"/>
    <div id="height-chart-calibration-frame">
        <div data-marker="top"></div>
    </div>
    <output id="head-marker-value"></output>
    <output id="foot-marker-label">Foot</output>
    <output id="foot-marker-value"></output>
    <output id="nametag-marker-value"></output>
    <input id="head-marker" data-height-marker="top" type="range"/>
    <input id="foot-marker" data-height-marker="bottom" max="100" type="range"/>
    <input id="nametag-marker" data-nametag-marker type="range"/>
</body></html>`

const bareMarkup = `<!doctype html><html><body>
    <button id="save-height-chart" type="button"></button>
    <input id="height-chart-image" type="file"/>
    <button id="remove-height-chart-image" type="button"/>
    <input id="height-feet" type="number"/>
    <input id="height-inches" type="number"/>
    <input id="height-meters" type="number"/>
</body></html>`

const emptyChart = {
    heightChart: null,
    id: 'c1',
    name: 'Raz "Lux" & <x>',
    userId: 'u1',
}

type TestCharacter = Parameters<typeof initHeightChartEditor>[0]['character']

const savedChart = {
    calibration: {footIsVirtual: true, footYPercent: 118, headYPercent: 5, nameTagXPercent: 52},
    height: {meters: 1.8288},
    image: {contentType: 'image/png', key: 'hk', naturalHeight: 640, naturalWidth: 320, url: 'https://media.test/hc.png'},
    version: 1 as const,
}

const chartCharacter = {heightChart: savedChart, id: 'c1', name: 'Raz "Lux" & <x>', userId: 'u1'}

let dispose: (() => void) | null = null

function jsonResponse(body: unknown, init: {ok?: boolean; status?: number} = {}) {
    const {ok = true, status = 200} = init
    return {ok, status, json: async () => body}
}

function brokenJsonResponse(init: {ok?: boolean; status?: number} = {}) {
    const {ok = false, status = 500} = init
    return {ok, status, json: async () => JSON.parse('not-json') as unknown}
}

function createHarness(markup = pageMarkup): Harness {
    const parsed = parseHTML(markup) as unknown as {document: Document; window: DomWindow}
    const {document: rawDocument, window: domWindow} = parsed
    const document = rawDocument as Document & {createElement: (tagName: string, options?: unknown) => HTMLElement}

    const harness: Harness = {
        alphaData: () => new Uint8ClampedArray(0),
        canvasContext: null,
        canvasThrows: false,
        document: rawDocument,
        fetchMock: undefined as unknown as Harness['fetchMock'],
        imageFails: false,
        imageHeight: 640,
        imageWidth: 320,
        images: [],
        timeouts: new Map(),
        window: domWindow,
    }

    harness.alphaData = (width, height) => {
        const data = new Uint8ClampedArray(width * height * 4)
        // Opaque pixels at (10, 20) and (30, 40) so the opaque bounds span rows 20 to 40.
        for (const [x, y] of [
            [10, 20],
            [30, 40],
        ] as Array<[number, number]>) {
            data[(y * width + x) * 4 + 3] = 255
        }
        return data
    }

    class FakeImage {
        onload: null | (() => void) = null
        onerror: null | (() => void) = null
        naturalWidth = 0
        naturalHeight = 0
        private _src = ''
        set src(value: string) {
            this._src = value
            harness.images.push(this as unknown as FakeImageInstance)
        }
        get src() {
            return this._src
        }
    }

    harness.canvasContext = {
        drawImage: () => {
            if (harness.canvasThrows) throw new Error('canvas boom')
        },
        getImageData: (_x, _y, width, height) => ({data: harness.alphaData(width, height)}),
    }

    const originalCreateElement = document.createElement.bind(document)
    document.createElement = (tagName: string, options?: unknown) => {
        if (tagName === 'canvas') {
            return {
                getContext: () => harness.canvasContext,
                height: 0,
                width: 0,
            } as unknown as HTMLElement
        }
        return originalCreateElement(tagName, options)
    }

    const fetchMock = vi.fn(async (url: string, options: {method?: string} = {}) => {
        for (const route of fetchMock.routes) {
            if (route.method === (options.method || 'GET') && url.startsWith(route.url)) {
                return route.response()
            }
        }
        return jsonResponse({})
    }) as unknown as Harness['fetchMock']
    fetchMock.routes = []
    harness.fetchMock = fetchMock

    let nextTimeoutId = 1
    domWindow.requestAnimationFrame = (callback: () => void) => {
        callback()
        return 0
    }
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('Image', FakeImage)
    vi.stubGlobal('setTimeout', (callback: () => void) => {
        const id = nextTimeoutId
        nextTimeoutId += 1
        harness.timeouts.set(id, callback)
        return id
    })
    vi.stubGlobal('clearTimeout', (id: number) => {
        harness.timeouts.delete(id)
    })
    vi.stubGlobal('window', domWindow)
    vi.stubGlobal('document', rawDocument)
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    return harness
}

function start(character: TestCharacter, overrides: Record<string, unknown> = {}, markup = pageMarkup): Harness {
    const harness = createHarness(markup)
    dispose = initHeightChartEditor({
        character,
        csrfToken: 'csrf-1',
        directUploadMaxBytes: 100,
        maxImageFileBytes: 1_000_000,
        uploadChunkSize: 8,
        ...overrides,
    })
    return harness
}

function required<T>(value: T | null | undefined, label: string): T {
    if (value == null) throw new Error(`Missing ${label}`)
    return value
}

function byId(harness: Harness, id: string): HTMLElement {
    return required(harness.document.getElementById(id), id)
}

type Field = HTMLElement & {checked: boolean; files?: File[]; max: string; value: string}

function fieldById(harness: Harness, id: string): Field {
    return byId(harness, id) as unknown as Field
}

function query(harness: Harness, selector: string): HTMLElement {
    return required(harness.document.querySelector(selector) as HTMLElement | null, selector)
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

function toastTexts(harness: Harness): string[] {
    const region = harness.document.querySelector('[data-height-chart-toast-region]')
    if (!region) return []
    return Array.from(region.children).map((node) => node.textContent || '')
}

function runToasts(harness: Harness) {
    const callbacks = [...harness.timeouts.values()]
    harness.timeouts.clear()
    callbacks.forEach((callback) => {
        callback()
    })
}

async function flush() {
    for (let index = 0; index < 40; index += 1) {
        await Promise.resolve()
    }
}

function resolveImages(harness: Harness) {
    const images = [...harness.images]
    harness.images.length = 0
    for (const image of images) {
        if (harness.imageFails) {
            image.onerror?.()
        } else {
            image.naturalWidth = harness.imageWidth
            image.naturalHeight = harness.imageHeight
            image.onload?.()
        }
    }
}

function imageFile(name = 'chart.png', bytes = new Uint8Array([1, 2, 3])) {
    return new File([bytes], name, {type: 'image/png'})
}

function setImageFile(harness: Harness, file: File | null) {
    const input = fieldById(harness, 'height-chart-image')
    input.files = file ? [file] : undefined
    dispatch(harness, input as unknown as EventTarget, 'change')
}

function formBody(harness: Harness, method: string, url: string): FormData | undefined {
    const call = harness.fetchMock.mock.calls.findLast(
        (entry) => (entry[1] as {method?: string})?.method === method && String(entry[0]) === url,
    )
    const body = (call?.[1] as {body?: unknown})?.body
    return body instanceof FormData ? body : undefined
}

function callsFor(harness: Harness, method: string, urlPart: string) {
    return harness.fetchMock.mock.calls.filter(
        (entry) => (entry[1] as {method?: string})?.method === method && String(entry[0]).includes(urlPart),
    )
}

function giveRect(element: HTMLElement, rect: Partial<DOMRect>) {
    element.getBoundingClientRect = () =>
        ({bottom: 0, height: 0, left: 0, right: 0, top: 0, width: 0, x: 0, y: 0, toJSON: () => ({}), ...rect}) as DOMRect
}

function footRangeMax(harness: Harness): string {
    return String((fieldById(harness, 'foot-marker') as unknown as {max?: string}).max)
}

afterEach(() => {
    dispose?.()
    dispose = null
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.clearAllMocks()
})

describe('initHeightChartEditor', () => {
    it('renders the empty state without saved chart data', () => {
        const harness = start(emptyChart)

        expect(query(harness, '#height-chart-plot').innerHTML).toContain('No height data')
        expect(byId(harness, 'height-chart-status').textContent).toBe('No height data')
        expect(byId(harness, 'height-chart-calibration').classList.contains('hidden')).toBe(true)
        expect(fieldById(harness, 'height-meters').value).toBe('1.52')

        const head = fieldById(harness, 'head-marker')
        head.value = '12'
        dispatch(harness, head as unknown as EventTarget, 'input')
        expect(byId(harness, 'head-marker-value').textContent).toBe('')
    })

    it('renders chart data with image, grid lines, and calibration markers', () => {
        const harness = start(chartCharacter)

        const plot = query(harness, '#height-chart-plot')
        expect(plot.innerHTML).toContain('height-chart-grid-line')
        expect(plot.innerHTML).toContain('src="https://media.test/hc.png"')
        expect(plot.innerHTML).toContain('height-chart-virtual-foot')
        expect(byId(harness, 'height-chart-status').textContent).toBe('Raz "Lux" & <x> / 6 ft 0 in')
        expect(byId(harness, 'height-chart-calibration').classList.contains('hidden')).toBe(false)

        const frame = byId(harness, 'height-chart-calibration-frame')
        expect(frame.innerHTML).toContain('height-chart-calibration-image')
        expect(frame.innerHTML).toContain('data-marker="top"')
        expect(frame.innerHTML).toContain('data-marker="bottom"')
        expect(frame.innerHTML).toContain('data-marker="nametag"')
        expect(frame.innerHTML).toContain('Virtual foot')
        expect(frame.classList.contains('is-cropped')).toBe(true)

        expect(fieldById(harness, 'height-feet').value).toBe('6')
        expect(fieldById(harness, 'height-inches').value).toBe('0')
        expect(byId(harness, 'head-marker-value').textContent).toBe('5%')
        expect(byId(harness, 'foot-marker-value').textContent).toBe('118%')
        expect(byId(harness, 'nametag-marker-value').textContent).toBe('52%')
        expect(footRangeMax(harness)).toBe('180')
    })

    it('escapes the character name in injected markup', () => {
        const harness = start({
            ...emptyChart,
            heightChart: {...savedChart, calibration: {...savedChart.calibration, footIsVirtual: false, footYPercent: 95}},
            name: `<img src=x onerror="alert('x')">`,
        })

        const plot = query(harness, '#height-chart-plot')
        expect(plot.querySelectorAll('img')).toHaveLength(1)
        expect(plot.querySelector('img')?.getAttribute('alt')).toBe(`<img src=x onerror="alert('x')">`)
        expect(byId(harness, 'foot-marker-label').textContent).toBe('Foot')
    })

    it('computes the image opacity bounds and re-renders the chart', () => {
        const harness = start(chartCharacter)

        expect(harness.images).toHaveLength(1)
        resolveImages(harness)

        // A second render (resize) reuses the cached alpha bounds.
        dispatch(harness, harness.window, 'resize')
        expect(harness.images).toHaveLength(0)
        expect(query(harness, '#height-chart-plot').innerHTML).toContain('height-chart-character')
    })

    it('falls back to percentage calibration when the image is fully transparent', () => {
        const harness = start(chartCharacter)
        harness.alphaData = (width, height) => new Uint8ClampedArray(width * height * 4)

        resolveImages(harness)

        expect(query(harness, '#height-chart-plot').innerHTML).toContain('height-chart-character')
    })

    it('marks alpha bounds failed when the canvas context is unavailable', () => {
        const harness = start(chartCharacter)
        harness.canvasContext = null

        resolveImages(harness)

        expect(query(harness, '#height-chart-plot').innerHTML).toContain('height-chart-character')
    })

    it('marks alpha bounds failed when canvas sampling throws', () => {
        const harness = start(chartCharacter)
        harness.canvasThrows = true

        resolveImages(harness)

        expect(query(harness, '#height-chart-plot').innerHTML).toContain('height-chart-character')
    })

    it('marks alpha bounds failed when the preview image fails to load', () => {
        const harness = start(chartCharacter)
        harness.imageFails = true

        resolveImages(harness)

        expect(query(harness, '#height-chart-plot').innerHTML).toContain('height-chart-character')
    })

    it('ignores image loads that finished after the image was removed', () => {
        const harness = start(chartCharacter)

        dispatch(harness, byId(harness, 'remove-height-chart-image') as unknown as EventTarget, 'click')
        resolveImages(harness)

        expect(query(harness, '#height-chart-plot').innerHTML).toContain('No height data')
    })

    it('ignores image load failures that arrive after the image was removed', () => {
        const harness = start(chartCharacter)
        harness.imageFails = true

        dispatch(harness, byId(harness, 'remove-height-chart-image') as unknown as EventTarget, 'click')
        resolveImages(harness)

        expect(query(harness, '#height-chart-plot').innerHTML).toContain('No height data')
    })

    it('uses the stored dimensions when the decoded image reports none', () => {
        const harness = start(chartCharacter)
        harness.imageWidth = 0
        harness.imageHeight = 0

        resolveImages(harness)

        expect(query(harness, '#height-chart-plot').innerHTML).toContain('height-chart-character')
    })

    it('falls back to one pixel when neither image reports dimensions', () => {
        const harness = start({
            ...chartCharacter,
            heightChart: {...savedChart, image: {...savedChart.image, naturalHeight: 0, naturalWidth: 0}},
        })
        harness.imageWidth = 0
        harness.imageHeight = 0

        resolveImages(harness)

        expect(query(harness, '#height-chart-plot').innerHTML).toContain('height-chart-character')
    })

    it('syncs height inputs in both directions', () => {
        const harness = start(emptyChart)

        const feet = fieldById(harness, 'height-feet')
        const inches = fieldById(harness, 'height-inches')
        const meters = fieldById(harness, 'height-meters')

        feet.value = '5'
        inches.value = '6'
        dispatch(harness, feet as unknown as EventTarget, 'input')
        expect(meters.value).toBe('1.68')

        inches.value = '7'
        dispatch(harness, inches as unknown as EventTarget, 'input')
        expect(meters.value).toBe('1.70')

        meters.value = '2'
        dispatch(harness, meters as unknown as EventTarget, 'input')
        expect(feet.value).toBe('6')
        expect(inches.value).toBe('7')

        feet.value = '0'
        inches.value = '0'
        dispatch(harness, feet as unknown as EventTarget, 'input')
        expect(meters.value).toBe('0.03')

        feet.value = ''
        inches.value = ''
        dispatch(harness, inches as unknown as EventTarget, 'input')
        expect(meters.value).toBe('0.03')

        feet.value = ''
        inches.value = ''
        dispatch(harness, feet as unknown as EventTarget, 'input')
        expect(meters.value).toBe('0.03')

        meters.value = ''
        dispatch(harness, meters as unknown as EventTarget, 'input')
        expect(feet.value).toBe('0')
        expect(inches.value).toBe('1')
    })

    it('moves the calibration markers with the range sliders', () => {
        const harness = start(chartCharacter)

        const head = fieldById(harness, 'head-marker')
        head.value = '20'
        dispatch(harness, head as unknown as EventTarget, 'input')
        expect(byId(harness, 'head-marker-value').textContent).toBe('20%')

        const foot = fieldById(harness, 'foot-marker')
        foot.value = '150'
        dispatch(harness, foot as unknown as EventTarget, 'input')
        expect(byId(harness, 'foot-marker-value').textContent).toBe('150%')

        const nametag = fieldById(harness, 'nametag-marker')
        nametag.value = '30'
        dispatch(harness, nametag as unknown as EventTarget, 'input')
        expect(byId(harness, 'nametag-marker-value').textContent).toBe('30%')

        head.value = '160'
        dispatch(harness, head as unknown as EventTarget, 'input')
        expect(byId(harness, 'head-marker-value').textContent).toBe('100%')
    })

    it('ignores unrelated inputs, non-input targets, and missing window objects', () => {
        const harness = start(chartCharacter)
        const before = byId(harness, 'head-marker-value').textContent
        const feet = fieldById(harness, 'height-feet')

        dispatch(harness, feet as unknown as EventTarget, 'input')
        dispatch(harness, harness.document.body as unknown as EventTarget, 'input')
        dispatch(harness, harness.document.body as unknown as EventTarget, 'change')

        Object.defineProperty(harness.document, 'defaultView', {configurable: true, value: null})
        dispatch(harness, feet as unknown as EventTarget, 'input')
        dispatch(harness, feet as unknown as EventTarget, 'change')

        expect(byId(harness, 'head-marker-value').textContent).toBe(before)
    })

    it('toggles the virtual foot mode and clamps the foot marker', () => {
        const harness = start(chartCharacter)
        const toggle = fieldById(harness, 'cropped-feet-toggle')

        toggle.checked = false
        dispatch(harness, toggle as unknown as EventTarget, 'change')
        expect(footRangeMax(harness)).toBe('100')
        expect(byId(harness, 'foot-marker-value').textContent).toBe('100%')
        expect(byId(harness, 'foot-marker-label').textContent).toBe('Foot')

        const foot = fieldById(harness, 'foot-marker')
        foot.value = '80'
        dispatch(harness, foot as unknown as EventTarget, 'input')
        expect(byId(harness, 'foot-marker-value').textContent).toBe('80%')

        toggle.checked = true
        dispatch(harness, toggle as unknown as EventTarget, 'change')
        expect(footRangeMax(harness)).toBe('180')
    })

    it('removes the image and renders the empty state', () => {
        const harness = start(chartCharacter)

        dispatch(harness, byId(harness, 'remove-height-chart-image') as unknown as EventTarget, 'click')

        expect(query(harness, '#height-chart-plot').innerHTML).toContain('No height data')
        expect(byId(harness, 'height-chart-calibration').classList.contains('hidden')).toBe(true)
    })

    it('drags the head marker on the calibration frame', () => {
        const harness = start(chartCharacter)
        const frame = byId(harness, 'height-chart-calibration-frame')
        giveRect(frame, {height: 200, width: 100})
        const marker = query(harness, '[data-marker="top"]')

        dispatch(harness, marker as unknown as EventTarget, 'pointerdown', {clientX: 50, clientY: 60})
        expect(query(harness, '[data-marker="top"]').style.top).toBe('30%')

        dispatch(harness, harness.document as unknown as EventTarget, 'pointermove', {clientY: 100})
        expect(query(harness, '[data-marker="top"]').style.top).toBe('50%')

        dispatch(harness, harness.document as unknown as EventTarget, 'pointerup')
        dispatch(harness, harness.document as unknown as EventTarget, 'pointermove', {clientY: 190})
        expect(query(harness, '[data-marker="top"]').style.top).toBe('50%')
    })

    it('drags the nametag marker horizontally', () => {
        const harness = start(chartCharacter)
        const frame = byId(harness, 'height-chart-calibration-frame')
        giveRect(frame, {height: 200, width: 100})
        const image = query(harness, '.height-chart-calibration-image')
        giveRect(image, {height: 200, left: 0, top: 0, width: 100})
        const marker = query(harness, '[data-marker="nametag"]')

        dispatch(harness, marker as unknown as EventTarget, 'pointerdown', {clientX: 40, clientY: 60})
        expect(byId(harness, 'nametag-marker-value').textContent).toBe('40%')

        image.remove()
        dispatch(harness, harness.document as unknown as EventTarget, 'pointermove', {clientX: 25})
        expect(byId(harness, 'nametag-marker-value').textContent).toBe('25%')

        dispatch(harness, harness.document as unknown as EventTarget, 'pointercancel')
        dispatch(harness, harness.document as unknown as EventTarget, 'pointermove', {clientX: 75})
        expect(byId(harness, 'nametag-marker-value').textContent).toBe('25%')
    })

    it('ignores pointer drags outside markers and without an image', () => {
        const harness = start(chartCharacter)
        const headTop = query(harness, '[data-marker="top"]').style.top

        dispatch(harness, harness.document as unknown as EventTarget, 'pointerdown')
        dispatch(harness, harness.document.body as unknown as EventTarget, 'pointerdown')

        expect(query(harness, '[data-marker="top"]').style.top).toBe(headTop)

        const sparse = start(emptyChart, {}, sparseMarkup)
        dispatch(sparse, query(sparse, '[data-marker="top"]') as unknown as EventTarget, 'pointerdown')
        expect(sparse.images).toHaveLength(0)
    })

    it('loads a picked image file and resets the calibration', async () => {
        const harness = start(emptyChart)

        setImageFile(harness, imageFile())
        resolveImages(harness)
        await flush()

        expect(toastTexts(harness)).toHaveLength(0)
        expect(byId(harness, 'head-marker-value').textContent).toBe('5%')
        expect(byId(harness, 'foot-marker-value').textContent).toBe('95%')
        expect(query(harness, '#height-chart-plot').innerHTML).toContain('blob:preview')
    })

    it('shows a toast for an invalid picked file and clears the input', async () => {
        const harness = start(emptyChart)

        setImageFile(harness, new File(['text'], 'notes.txt', {type: 'text/plain'}))
        await flush()

        expect(toastTexts(harness)).toContain('Choose an image file.')
        expect(fieldById(harness, 'height-chart-image').value).toBe('')
    })

    it('shows a toast when the picked file is too large', async () => {
        const harness = start(emptyChart, {maxImageFileBytes: 2})

        setImageFile(harness, imageFile('big.png', new Uint8Array([1, 2, 3, 4])))
        await flush()

        expect(toastTexts(harness)).toContain('Height chart image must be 200 MB or smaller.')
    })

    it('shows a toast when the picked image dimensions cannot be read', async () => {
        const harness = start(emptyChart)
        harness.imageFails = true

        setImageFile(harness, imageFile())
        resolveImages(harness)
        await flush()

        expect(toastTexts(harness)).toContain('Could not read image dimensions.')
    })

    it('loads a picked image that reports no dimensions', async () => {
        const harness = start(emptyChart)
        harness.imageWidth = 0
        harness.imageHeight = 0

        setImageFile(harness, imageFile())
        resolveImages(harness)
        await flush()

        expect(toastTexts(harness)).toHaveLength(0)
        expect(query(harness, '#height-chart-plot').innerHTML).toContain('blob:preview')
    })

    it('keeps the virtual foot calibration when a new file is picked', async () => {
        const harness = start(chartCharacter)

        setImageFile(harness, imageFile())
        resolveImages(harness)
        await flush()

        expect(byId(harness, 'foot-marker-value').textContent).toBe('118%')
    })

    it('does nothing when the file input change has no file', async () => {
        const harness = start(emptyChart)

        setImageFile(harness, null)
        await flush()

        expect(toastTexts(harness)).toHaveLength(0)
    })

    it('saves existing chart data without an image upload', async () => {
        const harness = start(chartCharacter)
        onFetch(harness, 'PUT', '/api/characters/c1/height-chart', jsonResponse({heightChart: {image: savedChart.image}}))

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        const body = formBody(harness, 'PUT', '/api/characters/c1/height-chart')
        expect(body).toBeDefined()
        expect(JSON.parse(String(body?.get('heightChartJson')))).toEqual({
            calibration: {footIsVirtual: true, footYPercent: 118, headYPercent: 5, nameTagXPercent: 52},
            height: {meters: 1.8288},
            image: {key: 'hk'},
            version: 1,
        })
        expect(body?.get('heightChartImage')).toBeNull()
        expect(toastTexts(harness)).toContain('Height data saved.')
        expect(byId(harness, 'save-height-chart').classList.contains('loading')).toBe(false)
        runToasts(harness)
        expect(toastTexts(harness)).toHaveLength(0)
    })

    it('saves a small pending file directly and adopts the server image', async () => {
        const harness = start(emptyChart)
        setImageFile(harness, imageFile())
        resolveImages(harness)
        await flush()
        onFetch(harness, 'PUT', '/api/characters/c1/height-chart', () =>
            jsonResponse({
                heightChart: {
                    image: {
                        contentType: 'image/png',
                        key: 'server-key',
                        naturalHeight: 10,
                        naturalWidth: 10,
                        url: 'https://media.test/saved.png',
                    },
                },
            }),
        )

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        const body = formBody(harness, 'PUT', '/api/characters/c1/height-chart')
        expect(body?.get('heightChartImage')).toBeInstanceOf(File)
        expect(body?.get('heightChartImageUpload')).toBeNull()
        expect(toastTexts(harness)).toContain('Height data saved.')
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:preview')

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()
        const secondBody = formBody(harness, 'PUT', '/api/characters/c1/height-chart')
        expect(JSON.parse(String(secondBody?.get('heightChartJson'))).image).toEqual({key: 'server-key'})
    })

    it('clears the preview when the server saves without an image', async () => {
        const harness = start(emptyChart)
        setImageFile(harness, imageFile())
        resolveImages(harness)
        await flush()
        onFetch(harness, 'PUT', '/api/characters/c1/height-chart', jsonResponse({heightChart: null}))

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        expect(toastTexts(harness)).toContain('Height data saved.')
        expect(query(harness, '#height-chart-plot').innerHTML).toContain('No height data')
    })

    it('uploads large pending files through the chunked endpoints', async () => {
        const harness = start(emptyChart, {directUploadMaxBytes: 10})
        setImageFile(harness, imageFile('big.png', new Uint8Array(20).fill(7)))
        resolveImages(harness)
        await flush()

        onFetch(harness, 'POST', '/api/characters/c1/height-chart/chunked/init', () =>
            jsonResponse({upload: {chunkSize: 8, contentType: 'image/png', imageKey: 'ik', uploadId: 'up-1'}}),
        )
        onFetch(harness, 'PUT', '/api/characters/c1/height-chart/chunked/ik/up-1/', () => jsonResponse({etag: 'etag', partNumber: 1}))

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        expect(callsFor(harness, 'PUT', '/chunked/ik/up-1/')).toHaveLength(3)
        expect(String(callsFor(harness, 'PUT', '/chunked/ik/up-1/')[0]?.[0])).toContain('contentType=image%2Fpng')
        expect(callsFor(harness, 'DELETE', '/chunked/')).toHaveLength(0)

        const body = formBody(harness, 'PUT', '/api/characters/c1/height-chart')
        const uploadField = body?.get('heightChartImageUpload')
        expect(typeof uploadField).toBe('string')
        expect(JSON.parse(String(uploadField))).toEqual({
            contentType: 'image/png',
            imageKey: 'ik',
            parts: [
                {etag: 'etag', partNumber: 1},
                {etag: 'etag', partNumber: 1},
                {etag: 'etag', partNumber: 1},
            ],
            uploadId: 'up-1',
        })
        expect(toastTexts(harness)).toContain('Height data saved.')
    })

    it('aborts the staged upload when a chunk fails', async () => {
        const harness = start(emptyChart, {directUploadMaxBytes: 10})
        setImageFile(harness, imageFile('big.png', new Uint8Array(20).fill(7)))
        resolveImages(harness)
        await flush()

        onFetch(harness, 'POST', '/api/characters/c1/height-chart/chunked/init', () =>
            jsonResponse({upload: {contentType: 'image/png', imageKey: 'ik', uploadId: 'up-1'}}),
        )
        onFetch(harness, 'PUT', '/api/characters/c1/height-chart/chunked/ik/up-1/', () =>
            jsonResponse({error: ''}, {ok: false, status: 500}),
        )

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        expect(toastTexts(harness)).toContain('Could not upload image data.')
        expect(callsFor(harness, 'DELETE', '/chunked/ik/up-1')).toHaveLength(1)
    })

    it('still reports the chunk failure when the abort request fails', async () => {
        const harness = start(emptyChart, {directUploadMaxBytes: 10})
        setImageFile(harness, imageFile('big.png', new Uint8Array(20).fill(7)))
        resolveImages(harness)
        await flush()

        onFetch(harness, 'POST', '/api/characters/c1/height-chart/chunked/init', () =>
            jsonResponse({upload: {chunkSize: 8, contentType: 'image/png', imageKey: 'ik', uploadId: 'up-1'}}),
        )
        onFetch(harness, 'PUT', '/api/characters/c1/height-chart/chunked/ik/up-1/', brokenJsonResponse)
        onFetch(harness, 'DELETE', '/api/characters/c1/height-chart/chunked/ik/up-1', () => Promise.reject(new Error('offline')))

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        expect(toastTexts(harness)).toContain('Could not upload image data.')
    })

    it('reports a failed upload init request', async () => {
        const harness = start(emptyChart, {directUploadMaxBytes: 10})
        setImageFile(harness, imageFile('big.png', new Uint8Array(20).fill(7)))
        resolveImages(harness)
        await flush()

        onFetch(harness, 'POST', '/api/characters/c1/height-chart/chunked/init', () =>
            jsonResponse({error: 'no room'}, {ok: false, status: 400}),
        )

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        expect(toastTexts(harness)).toContain('no room')
    })

    it('reports a failed init request without a json error body', async () => {
        const harness = start(emptyChart, {directUploadMaxBytes: 10})
        setImageFile(harness, imageFile('big.png', new Uint8Array(20).fill(7)))
        resolveImages(harness)
        await flush()

        onFetch(harness, 'POST', '/api/characters/c1/height-chart/chunked/init', brokenJsonResponse)

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        expect(toastTexts(harness)).toContain('Could not start the image upload.')
    })

    it('shows the save error message from the api', async () => {
        const harness = start(chartCharacter)
        onFetch(harness, 'PUT', '/api/characters/c1/height-chart', () => jsonResponse({error: 'Chart rejected'}, {ok: false, status: 400}))

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        expect(toastTexts(harness)).toContain('Chart rejected')
    })

    it('falls back to a generic save error when the error field is empty', async () => {
        const harness = start(chartCharacter)
        onFetch(harness, 'PUT', '/api/characters/c1/height-chart', () => jsonResponse({error: ''}, {ok: false, status: 400}))

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        expect(toastTexts(harness)).toContain('Could not save height data.')
    })

    it('falls back to a generic save error when the error body is not json', async () => {
        const harness = start(chartCharacter)
        onFetch(harness, 'PUT', '/api/characters/c1/height-chart', brokenJsonResponse)

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        expect(toastTexts(harness)).toContain('Could not save height data.')
    })

    it('warns when the save error object carries no message', async () => {
        const harness = start(chartCharacter)
        onFetch(harness, 'PUT', '/api/characters/c1/height-chart', () => {
            throw Object.assign(Object.create(Error.prototype), {message: ''})
        })

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        expect(toastTexts(harness)).toContain('Could not save height data.')
    })

    it('warns when chart edits happened during the save', async () => {
        const harness = start(chartCharacter)
        let resolveSave!: (value: unknown) => void
        onFetch(harness, 'PUT', '/api/characters/c1/height-chart', () => new Promise((resolve) => (resolveSave = resolve)))

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        const meters = fieldById(harness, 'height-meters')
        meters.value = '1.9'
        dispatch(harness, meters as unknown as EventTarget, 'input')

        resolveSave(jsonResponse({heightChart: {image: savedChart.image}}))
        await flush()

        expect(toastTexts(harness)).toContain('Height data saved. Your newer changes are still pending.')
    })

    it('warns when the image selection changed during the save', async () => {
        const harness = start(emptyChart)
        setImageFile(harness, imageFile('first.png'))
        resolveImages(harness)

        let resolveSave!: (value: unknown) => void
        onFetch(harness, 'PUT', '/api/characters/c1/height-chart', () => new Promise((resolve) => (resolveSave = resolve)))

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        setImageFile(harness, imageFile('second.png'))
        resolveImages(harness)

        resolveSave(jsonResponse({heightChart: {image: savedChart.image}}))
        await flush()

        expect(toastTexts(harness)).toContain('Height data saved. Your newer image selection is still pending.')
    })

    it('warns when the image was removed during the save', async () => {
        const harness = start(emptyChart)
        setImageFile(harness, imageFile())
        resolveImages(harness)

        let resolveSave!: (value: unknown) => void
        onFetch(harness, 'PUT', '/api/characters/c1/height-chart', () => new Promise((resolve) => (resolveSave = resolve)))

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        dispatch(harness, byId(harness, 'remove-height-chart-image') as unknown as EventTarget, 'click')

        resolveSave(jsonResponse({heightChart: null}))
        await flush()

        expect(toastTexts(harness)).toContain('Height data saved. Your image removal is not saved yet. Save again to apply it.')
    })

    it('re-renders the calibration when the image finishes loading later', () => {
        const harness = start(chartCharacter)
        const image = query(harness, '.height-chart-calibration-image')
        giveRect(image, {height: 200, left: 0, top: 0, width: 100})

        dispatch(harness, image as unknown as EventTarget, 'load')

        expect(byId(harness, 'nametag-marker-value').textContent).toBe('52%')

        image.remove()
        const head = fieldById(harness, 'head-marker')
        head.value = '18'
        dispatch(harness, head as unknown as EventTarget, 'input')
        expect(byId(harness, 'head-marker-value').textContent).toBe('18%')
    })

    it('scales the chart grid for extreme calibration and tiny heights', () => {
        const harness = start({
            ...chartCharacter,
            heightChart: {
                ...savedChart,
                calibration: {footIsVirtual: false, footYPercent: 100.01, headYPercent: 99.99, nameTagXPercent: 50},
                image: {...savedChart.image, naturalHeight: 100000, naturalWidth: 500},
            },
        })
        resolveImages(harness)

        const plot = query(harness, '#height-chart-plot')
        expect(plot.innerHTML).toContain('height-chart-grid-line')
        expect(plot.innerHTML).toContain('500 ft')

        const tiny = start({
            ...chartCharacter,
            heightChart: {
                ...savedChart,
                calibration: {...savedChart.calibration, footIsVirtual: false, footYPercent: 95},
                height: {meters: 0.01},
            },
        })
        expect(query(tiny, '#height-chart-plot').innerHTML).toContain('height-chart-grid-line')
    })

    it('renders without the plot and toast region elements', async () => {
        const harness = start(chartCharacter, {}, sparseMarkup)

        dispatch(harness, fieldById(harness, 'height-feet') as unknown as EventTarget, 'input')
        setImageFile(harness, new File(['text'], 'notes.txt', {type: 'text/plain'}))
        await flush()

        expect(toastTexts(harness)).toHaveLength(0)
    })

    it('renders without the plot element', () => {
        const harness = start(chartCharacter, {}, bareMarkup)
        const feet = fieldById(harness, 'height-feet')
        const inches = fieldById(harness, 'height-inches')
        const meters = fieldById(harness, 'height-meters')

        feet.value = '5'
        inches.value = '6'
        dispatch(harness, feet as unknown as EventTarget, 'input')

        expect(meters.value).toBe('1.68')
    })

    it('tolerates a calibration frame without stage or marker lines', () => {
        const harness = start(chartCharacter)
        resolveImages(harness)
        const frame = query(harness, '#height-chart-calibration-frame')
        const head = fieldById(harness, 'head-marker')

        frame.innerHTML = ''
        head.value = '12'
        dispatch(harness, head as unknown as EventTarget, 'input')
        expect(frame.classList.contains('is-cropped')).toBe(true)

        frame.innerHTML = '<div data-marker="bottom"></div>'
        head.value = '14'
        dispatch(harness, head as unknown as EventTarget, 'input')
        expect(frame.classList.contains('is-cropped')).toBe(true)
    })

    it('skips the load listener when the calibration image is already complete', () => {
        const harness = start(chartCharacter)
        resolveImages(harness)
        const image = query(harness, '.height-chart-calibration-image')
        const imagePrototype = Object.getPrototypeOf(image) as Record<string, unknown>
        Object.defineProperty(imagePrototype, 'complete', {configurable: true, get: () => true})
        const feet = fieldById(harness, 'height-feet')

        try {
            feet.value = '6'
            dispatch(harness, feet as unknown as EventTarget, 'input')
            expect(byId(harness, 'height-chart-status').textContent).toContain('6 ft')
        } finally {
            delete imagePrototype.complete
        }
    })

    it('renders without a window object', () => {
        const harness = createHarness()
        Object.defineProperty(harness.document, 'defaultView', {configurable: true, value: null})
        dispose = initHeightChartEditor({
            character: chartCharacter,
            csrfToken: 'csrf-1',
            directUploadMaxBytes: 100,
            maxImageFileBytes: 1_000_000,
            uploadChunkSize: 8,
        })

        harness.imageFails = true
        resolveImages(harness)

        expect(byId(harness, 'height-chart-calibration-frame').innerHTML).toContain('height-chart-calibration-image')
        dispatch(harness, fieldById(harness, 'height-feet') as unknown as EventTarget, 'input')
        expect(byId(harness, 'height-chart-plot').innerHTML).toContain('height-chart-character')
    })

    it('removes its listeners when disposed', () => {
        const harness = start(emptyChart)
        const meters = fieldById(harness, 'height-meters')
        meters.value = '3'
        dispatch(harness, meters as unknown as EventTarget, 'input')
        const feet = fieldById(harness, 'height-feet')
        const inches = fieldById(harness, 'height-inches')
        expect(feet.value).not.toBe('')
        const feetBefore = feet.value
        const inchesBefore = inches.value

        dispose?.()
        dispose = null

        meters.value = '2'
        dispatch(harness, meters as unknown as EventTarget, 'input')

        expect(feet.value).toBe(feetBefore)
        expect(inches.value).toBe(inchesBefore)
    })

    it('ignores a save that completes after disposal', async () => {
        const harness = start(emptyChart)
        let resolveSave: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'PUT',
            '/api/characters/c1/height-chart',
            () =>
                new Promise((resolve) => {
                    resolveSave = resolve
                }),
        )

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        dispose?.()
        dispose = null
        resolveSave?.(jsonResponse({heightChart: null}))
        await flush()

        expect(toastTexts(harness)).toEqual([])
        expect((byId(harness, 'save-height-chart') as unknown as HTMLButtonElement).disabled).toBe(true)
    })

    it('ignores a save failure after disposal', async () => {
        const harness = start(emptyChart)
        let rejectSave: ((reason: unknown) => void) | undefined
        onFetch(
            harness,
            'PUT',
            '/api/characters/c1/height-chart',
            () =>
                new Promise((_resolve, reject) => {
                    rejectSave = reject
                }),
        )

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        dispose?.()
        dispose = null
        rejectSave?.(new Error('navigation'))
        await flush()

        expect(toastTexts(harness)).toEqual([])
    })

    it('re-enables the save button when a replacement editor binds the reused controls', async () => {
        const harness = start(emptyChart)
        let settleSave: ((value: unknown) => void) | undefined
        const pending = new Promise((resolve) => {
            settleSave = resolve
        })
        onFetch(harness, 'PUT', '/api/characters/c1/height-chart', () => pending)

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()
        expect((byId(harness, 'save-height-chart') as unknown as HTMLButtonElement).disabled).toBe(true)

        dispose?.()
        dispose = null
        dispose = initHeightChartEditor({
            character: emptyChart,
            csrfToken: 'csrf-1',
            directUploadMaxBytes: 100,
            maxImageFileBytes: 1_000_000,
            uploadChunkSize: 8,
        })

        expect((byId(harness, 'save-height-chart') as unknown as HTMLButtonElement).disabled).toBe(false)

        // The old save settles into the disposed controller; the new one can still save.
        settleSave?.(jsonResponse({heightChart: null}))
        await flush()

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()
        expect(toastTexts(harness)).toContain('Height data saved.')
    })

    it('keeps a disposed upload from writing progress into the reused save button', async () => {
        const harness = start(emptyChart, {directUploadMaxBytes: 10})
        setImageFile(harness, imageFile('big.png', new Uint8Array(20).fill(7)))
        resolveImages(harness)
        await flush()

        onFetch(harness, 'POST', '/api/characters/c1/height-chart/chunked/init', () =>
            jsonResponse({upload: {chunkSize: 8, contentType: 'image/png', imageKey: 'ik', uploadId: 'up-1'}}),
        )
        let settlePart: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'PUT',
            '/api/characters/c1/height-chart/chunked/ik/up-1/',
            () =>
                new Promise((resolve) => {
                    settlePart = resolve
                }),
        )

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        dispose?.()
        dispose = null
        dispose = initHeightChartEditor({
            character: emptyChart,
            csrfToken: 'csrf-1',
            directUploadMaxBytes: 10,
            maxImageFileBytes: 1_000_000,
            uploadChunkSize: 8,
        })

        settlePart?.(jsonResponse({etag: 'etag', partNumber: 1}))
        await flush()

        expect((byId(harness, 'save-height-chart') as unknown as HTMLElement).textContent).toBe('Save Height Data')
    })

    it('sends no height-chart save when disposed during the chunked upload', async () => {
        const harness = start(emptyChart, {directUploadMaxBytes: 10})
        setImageFile(harness, imageFile('big.png', new Uint8Array(20).fill(7)))
        resolveImages(harness)
        await flush()

        onFetch(harness, 'POST', '/api/characters/c1/height-chart/chunked/init', () =>
            jsonResponse({upload: {chunkSize: 8, contentType: 'image/png', imageKey: 'ik', uploadId: 'up-1'}}),
        )
        let settlePart: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'PUT',
            '/api/characters/c1/height-chart/chunked/ik/up-1/',
            () =>
                new Promise((resolve) => {
                    settlePart = resolve
                }),
        )

        dispatch(harness, byId(harness, 'save-height-chart') as unknown as EventTarget, 'click')
        await flush()

        dispose?.()
        dispose = null

        // Let the remaining parts settle so the upload finishes after disposal.
        for (let part = 1; part <= 3; part += 1) {
            const settle = settlePart
            expect(settle, `chunk part ${part} was never issued`).toBeDefined()
            settlePart = undefined
            settle?.(jsonResponse({etag: 'etag', partNumber: part}))
            await flush()
        }

        const savePuts = harness.fetchMock.mock.calls.filter(
            (entry) => (entry[1] as {method?: string})?.method === 'PUT' && String(entry[0]) === '/api/characters/c1/height-chart',
        )
        expect(savePuts).toHaveLength(0)
        // The staged parts are released instead of waiting on bucket lifecycle cleanup.
        const aborts = harness.fetchMock.mock.calls.filter(
            (entry) =>
                (entry[1] as {method?: string})?.method === 'DELETE' &&
                String(entry[0]) === '/api/characters/c1/height-chart/chunked/ik/up-1?contentType=image%2Fpng',
        )
        expect(aborts).toHaveLength(1)
        expect(toastTexts(harness)).not.toContain('Height data saved.')
    })

    it('revokes the preview url when disposed with a pending image', () => {
        const harness = start(emptyChart)
        setImageFile(harness, imageFile())
        const revoke = URL.revokeObjectURL as unknown as {mock: {calls: unknown[][]}}
        const before = revoke.mock.calls.length

        dispose?.()
        dispose = null

        expect(revoke.mock.calls.slice(before)).toEqual([['blob:preview']])
    })
})
