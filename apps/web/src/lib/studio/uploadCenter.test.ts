import {parseHTML} from 'linkedom'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {initUploadCenter} from './uploadCenter.mjs'

type Harness = {
    center: HTMLElement
    clearButton: HTMLElement
    document: Document
    fetchMock: ReturnType<typeof vi.fn>
    list: HTMLElement
    runPolls: () => Promise<void>
    window: EventTarget & {Event: typeof Event}
}

const harnesses: Harness[] = []

function jsonResponse(body: unknown, init: {etag?: string; ok?: boolean; status?: number} = {}) {
    const {etag = '', ok = true, status = 200} = init
    return {
        headers: {get: (name: string) => (name.toLowerCase() === 'etag' && etag ? etag : null)},
        json: async () => body,
        ok,
        status,
    }
}

function createHarness(options: {markup?: boolean} = {}) {
    const html = `<!doctype html><html><body>
        ${
            options.markup === false
                ? ''
                : `
        <section class="hidden fixed bottom-4 right-4" data-upload-center>
            <ul data-upload-center-list></ul>
            <button data-upload-center-clear type="button">Clear</button>
        </section>`
        }
    </body></html>`
    const {window: domWindow, document} = parseHTML(html) as unknown as {
        document: Document
        window: Harness['window']
    }
    const fetchMock = vi.fn(async () => jsonResponse({job: {id: 'job-1', state: 'processing'}}))
    const timeouts = new Map<number, () => Promise<unknown>>()
    let nextTimeoutId = 1
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('setTimeout', (callback: () => Promise<unknown>, _delay: number) => {
        const id = nextTimeoutId
        nextTimeoutId += 1
        timeouts.set(id, callback)
        return id
    })
    vi.stubGlobal('clearTimeout', (id: number) => {
        timeouts.delete(id)
    })
    vi.stubGlobal('window', domWindow)
    vi.stubGlobal('document', document)

    const harness: Harness = {
        center: document.querySelector('[data-upload-center]') as HTMLElement,
        clearButton: document.querySelector('[data-upload-center-clear]') as HTMLElement,
        document,
        fetchMock,
        list: document.querySelector('[data-upload-center-list]') as HTMLElement,
        runPolls: async () => {
            const callbacks = [...timeouts.values()]
            timeouts.clear()
            for (const callback of callbacks) {
                await callback()
            }
        },
        window: domWindow as unknown as Harness['window'],
    }
    harnesses.push(harness)
    return harness
}

function click(harness: Harness, target: EventTarget) {
    target.dispatchEvent(new harness.window.Event('click', {bubbles: true, cancelable: true}))
}

function trackJob(harness: Harness, options: Record<string, unknown> = {}) {
    const tracker = (harness.window as unknown as {myocUploadCenter: {track: (payload: unknown, options?: unknown) => void}})
        .myocUploadCenter
    tracker.track(
        {job: {id: 'job-1', state: 'uploading'}, statusUrl: '/api/image-uploads/job-1'},
        {csrfToken: 'token-1', label: 'Portrait', onReady: vi.fn(), onFailed: vi.fn(), ...options},
    )
    return tracker
}

function statusRow(harness: Harness, index = 0) {
    return harness.list.children[index] as HTMLElement
}

let dispose: (() => void) | null = null

beforeEach(() => {
    dispose = null
})

afterEach(() => {
    dispose?.()
    dispose = null
    harnesses.length = 0
    vi.unstubAllGlobals()
    vi.clearAllMocks()
})

describe('initUploadCenter', () => {
    it('does nothing without the upload center markup', () => {
        const harness = createHarness({markup: false})
        dispose = initUploadCenter()
        expect(harness.center).toBeNull()
        expect((harness.window as unknown as {myocUploadCenter?: unknown}).myocUploadCenter).toBeUndefined()
        dispose()
    })

    it('tracks a job, renders it, and polls until it is ready', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        expect(harness.center.classList.contains('hidden')).toBe(true)

        trackJob(harness)
        expect(harness.center.classList.contains('hidden')).toBe(false)
        expect(statusRow(harness).textContent).toContain('Portrait')
        expect(statusRow(harness).textContent).toContain('Uploading')

        harness.fetchMock.mockImplementation(async () => jsonResponse({job: {id: 'job-1', state: 'processing'}}, {etag: 'etag-1'}))
        await harness.runPolls()
        expect(harness.fetchMock).toHaveBeenCalledWith('/api/image-uploads/job-1', {headers: {accept: 'application/json'}})
        expect(statusRow(harness).textContent).toContain('Processing')

        // a second poll sends the stored etag and stops on 304
        harness.fetchMock.mockClear()
        harness.fetchMock.mockResolvedValue(jsonResponse({}, {status: 304, ok: false}))
        await harness.runPolls()
        expect(harness.fetchMock).toHaveBeenCalledWith('/api/image-uploads/job-1', {
            headers: {accept: 'application/json', 'if-none-match': 'etag-1'},
        })

        harness.fetchMock.mockResolvedValue(jsonResponse({job: {id: 'job-1', state: 'ready', result: {imageId: 'img-1'}}}))
        await harness.runPolls()
        expect(statusRow(harness).textContent).toContain('Ready')
        expect(statusRow(harness).querySelector('button')).toBeNull()
    })

    it('reports processing state and calls the ready callback once', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        const onReady = vi.fn()
        trackJob(harness, {onReady})

        harness.fetchMock.mockResolvedValueOnce(jsonResponse({job: {id: 'job-1', state: 'processing'}}))
        await harness.runPolls()
        expect(statusRow(harness).textContent).toContain('Processing')
        expect(onReady).not.toHaveBeenCalled()

        harness.fetchMock.mockResolvedValueOnce(jsonResponse({job: {id: 'job-1', state: 'ready', result: {id: 'i'}}}))
        await harness.runPolls()
        expect(onReady).toHaveBeenCalledWith({id: 'i'})

        // ready records ignore later updates
        harness.fetchMock.mockResolvedValueOnce(jsonResponse({job: {id: 'job-1', state: 'processing'}}))
        await harness.runPolls()
        expect(statusRow(harness).textContent).toContain('Ready')
    })

    it('surfaces a failed job and calls the failed callback', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        const onFailed = vi.fn()
        trackJob(harness, {onFailed})

        harness.fetchMock.mockResolvedValueOnce(jsonResponse({job: {id: 'job-1', state: 'failed', error: {message: 'Too large'}}}))
        await harness.runPolls()

        expect(statusRow(harness).textContent).toContain('Too large')
        expect(onFailed).toHaveBeenCalledWith({message: 'Too large'})
    })

    it('ignores malformed payloads and unknown job shapes', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        const tracker = (harness.window as unknown as {myocUploadCenter: {track: (payload: unknown, options?: unknown) => void}})
            .myocUploadCenter

        tracker.track(null)
        tracker.track({job: {id: 'x'}})
        tracker.track({job: {id: 'x'}, statusUrl: 5})
        expect(harness.list.children.length).toBe(0)

        trackJob(harness)
        harness.fetchMock.mockResolvedValueOnce(jsonResponse({}))
        await harness.runPolls()
        expect(statusRow(harness).textContent).toContain('Upload status was invalid.')

        harness.fetchMock.mockResolvedValueOnce(jsonResponse({}, {ok: false, status: 500}))
        await harness.runPolls()
        expect(statusRow(harness).textContent).toContain('Could not read upload status.')
    })

    it('cancels an active job through the cancel button', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        trackJob(harness)

        const cancel = statusRow(harness).querySelector('button') as HTMLElement
        expect(cancel.textContent).toBe('Cancel')
        harness.fetchMock.mockResolvedValueOnce(jsonResponse({job: {id: 'job-1', state: 'canceled'}}))
        click(harness, cancel)
        await vi.waitFor(() => expect(statusRow(harness).textContent).toContain('Canceled'))
        expect(harness.fetchMock).toHaveBeenCalledWith('/api/image-uploads/job-1', {
            method: 'DELETE',
            headers: {'x-csrf-token': 'token-1'},
        })
    })

    it('keeps a canceled job canceled when an in-flight status response lands late', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        trackJob(harness)

        // A status request is in flight at the moment the cancel completes.
        let settleStatus: ((value: unknown) => void) | undefined
        harness.fetchMock.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    settleStatus = resolve
                }),
        )
        const polling = harness.runPolls()
        expect(settleStatus, 'status request started').toBeDefined()

        harness.fetchMock.mockResolvedValueOnce(jsonResponse({job: {id: 'job-1', state: 'canceled'}}))
        click(harness, statusRow(harness).querySelector('button') as HTMLElement)
        await vi.waitFor(() => expect(statusRow(harness).textContent).toContain('Canceled'))

        // The stale "processing" response must not revive the canceled job.
        settleStatus?.(jsonResponse({job: {id: 'job-1', state: 'processing'}}))
        await polling

        expect(statusRow(harness).textContent).toContain('Canceled')
        expect(statusRow(harness).textContent).not.toContain('Processing')
    })

    it('releases the awaiting callback when a job is canceled', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        const onFailed = vi.fn()
        trackJob(harness, {onFailed})

        harness.fetchMock.mockResolvedValueOnce(jsonResponse({job: {id: 'job-1', state: 'canceled'}}))
        click(harness, statusRow(harness).querySelector('button') as HTMLElement)

        await vi.waitFor(() => expect(onFailed).toHaveBeenCalledWith({message: 'Upload canceled.'}))
    })

    it('notifies the awaiting callback once when the cancel button is clicked twice', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        const onFailed = vi.fn()
        trackJob(harness, {onFailed})

        const cancel = statusRow(harness).querySelector('button') as HTMLElement
        harness.fetchMock.mockResolvedValue(jsonResponse({job: {id: 'job-1', state: 'canceled'}}))
        click(harness, cancel)
        click(harness, cancel)
        await vi.waitFor(() => expect(statusRow(harness).textContent).toContain('Canceled'))
        await vi.waitFor(() =>
            expect(harness.fetchMock).toHaveBeenCalledWith('/api/image-uploads/job-1', expect.objectContaining({method: 'DELETE'})),
        )
        await Promise.resolve()

        expect(onFailed).toHaveBeenCalledTimes(1)
    })

    it('passes the server error to the awaiting callback when a canceled job reports one', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        const onFailed = vi.fn()
        trackJob(harness, {onFailed})

        harness.fetchMock.mockResolvedValueOnce(
            jsonResponse({job: {id: 'job-1', state: 'canceled', error: {message: 'Upload stopped by maintenance.'}}}),
        )
        click(harness, statusRow(harness).querySelector('button') as HTMLElement)

        await vi.waitFor(() => expect(onFailed).toHaveBeenCalledWith({message: 'Upload stopped by maintenance.'}))
    })

    it('renders a canceled job when nothing awaits the result', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        trackJob(harness, {onFailed: undefined})

        harness.fetchMock.mockResolvedValueOnce(jsonResponse({job: {id: 'job-1', state: 'canceled'}}))
        click(harness, statusRow(harness).querySelector('button') as HTMLElement)

        await vi.waitFor(() => expect(statusRow(harness).textContent).toContain('Canceled'))
    })

    it('reports a failed cancel request', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        trackJob(harness)

        const cancel = statusRow(harness).querySelector('button') as HTMLElement
        harness.fetchMock.mockResolvedValueOnce(jsonResponse({error: 'Gone'}, {ok: false, status: 404}))
        click(harness, cancel)
        await vi.waitFor(() => expect(statusRow(harness).textContent).toContain('Gone'))
    })

    it('retries a failed job through the retry button', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        trackJob(harness)

        harness.fetchMock.mockResolvedValueOnce(jsonResponse({job: {id: 'job-1', state: 'failed', error: {message: 'Boom'}}}))
        await harness.runPolls()

        const retry = statusRow(harness).querySelector('button') as HTMLElement
        expect(retry.textContent).toBe('Retry')
        harness.fetchMock.mockResolvedValueOnce(jsonResponse({job: {id: 'job-1', state: 'queued'}}))
        click(harness, retry)
        await vi.waitFor(() => expect(statusRow(harness).textContent).toContain('Waiting'))
        expect(harness.fetchMock).toHaveBeenCalledWith('/api/image-uploads/job-1/retry', expect.objectContaining({method: 'POST'}))
    })

    it('reports a failed retry request', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        trackJob(harness)

        harness.fetchMock.mockResolvedValueOnce(jsonResponse({job: {id: 'job-1', state: 'failed'}}))
        await harness.runPolls()

        const retry = statusRow(harness).querySelector('button') as HTMLElement
        harness.fetchMock.mockResolvedValueOnce(jsonResponse({}, {ok: false, status: 500}))
        click(harness, retry)
        await vi.waitFor(() => expect(statusRow(harness).textContent).toContain('Could not retry the upload.'))
    })

    it('reports a generic error when a failed cancel response is not readable', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        trackJob(harness)

        const cancel = statusRow(harness).querySelector('button') as HTMLElement
        harness.fetchMock.mockResolvedValueOnce({
            json: async () => {
                throw new Error('bad json')
            },
            ok: false,
            status: 500,
        })
        click(harness, cancel)
        await vi.waitFor(() => expect(statusRow(harness).textContent).toContain('Could not cancel the upload.'))
    })

    it('reports a generic error when a failed retry response is not readable', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        trackJob(harness)

        harness.fetchMock.mockResolvedValueOnce(jsonResponse({job: {id: 'job-1', state: 'failed'}}))
        await harness.runPolls()

        const retry = statusRow(harness).querySelector('button') as HTMLElement
        harness.fetchMock.mockResolvedValueOnce({
            json: async () => {
                throw new Error('bad json')
            },
            ok: false,
            status: 500,
        })
        click(harness, retry)
        await vi.waitFor(() => expect(statusRow(harness).textContent).toContain('Could not retry the upload.'))
    })

    it('reports a poll rejection that is not an Error with the generic message', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        trackJob(harness)

        harness.fetchMock.mockRejectedValueOnce('offline')
        await harness.runPolls()
        expect(statusRow(harness).textContent).toContain('Could not read upload status.')
    })

    it('passes an empty result to onReady when the ready job has none', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        const onReady = vi.fn()
        trackJob(harness, {onReady})

        harness.fetchMock.mockResolvedValueOnce(jsonResponse({job: {id: 'job-1', state: 'ready'}}))
        await harness.runPolls()
        expect(onReady).toHaveBeenCalledWith({})
    })

    it('reschedules the pending poll when visibility returns', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        trackJob(harness)

        Object.defineProperty(harness.document, 'hidden', {configurable: true, value: true, writable: true})
        harness.document.dispatchEvent(new harness.window.Event('visibilitychange'))
        Object.defineProperty(harness.document, 'hidden', {configurable: true, value: false, writable: true})
        harness.document.dispatchEvent(new harness.window.Event('visibilitychange'))

        harness.fetchMock.mockResolvedValueOnce(jsonResponse({job: {id: 'job-1', state: 'ready'}}))
        await harness.runPolls()
        expect(harness.fetchMock).toHaveBeenCalledTimes(1)
    })

    it('clears finished records from the clear button', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        const tracker = (harness.window as unknown as {myocUploadCenter: {track: (payload: unknown, options?: unknown) => void}})
            .myocUploadCenter
        tracker.track({job: {id: 'done', state: 'ready'}, statusUrl: '/api/image-uploads/done'})
        tracker.track({job: {id: 'busy', state: 'uploading'}, statusUrl: '/api/image-uploads/busy'})
        expect(harness.list.children.length).toBe(2)

        click(harness, harness.clearButton)
        expect(harness.list.children.length).toBe(1)
        expect(harness.list.textContent).toContain('Uploading')
    })

    it('pauses polling while hidden and resumes on visibilitychange', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        trackJob(harness)

        Object.defineProperty(harness.document, 'hidden', {configurable: true, value: true, writable: true})
        await harness.runPolls()
        expect(harness.fetchMock).not.toHaveBeenCalled()

        Object.defineProperty(harness.document, 'hidden', {configurable: true, value: false, writable: true})
        harness.document.dispatchEvent(new harness.window.Event('visibilitychange'))
        await harness.runPolls()
        expect(harness.fetchMock).toHaveBeenCalledTimes(1)
    })

    it('renders the waiting state and hides the center when cleared', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        const tracker = (harness.window as unknown as {myocUploadCenter: {track: (payload: unknown, options?: unknown) => void}})
            .myocUploadCenter
        tracker.track({job: {id: 'queued', state: 'queued'}, statusUrl: '/api/image-uploads/queued'})
        expect(statusRow(harness).textContent).toContain('Waiting')

        // an active record survives clearing; a finished one does not
        tracker.track({job: {id: 'done', state: 'ready'}, statusUrl: '/api/image-uploads/done'})
        click(harness, harness.clearButton)
        expect(harness.list.children.length).toBe(1)
        expect(harness.center.classList.contains('hidden')).toBe(false)

        tracker.track({job: {id: 'gone', state: 'canceled'}, statusUrl: '/api/image-uploads/gone'})
        harness.fetchMock.mockResolvedValue(jsonResponse({job: {id: 'queued', state: 'canceled'}}))
        await harness.runPolls()
        click(harness, harness.clearButton)
        expect(harness.center.classList.contains('hidden')).toBe(true)
    })

    it('disposes the tracker, listeners and pending timer', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        trackJob(harness)
        dispose()
        dispose = null

        expect((harness.window as unknown as {myocUploadCenter?: unknown}).myocUploadCenter).toBeUndefined()
        harness.document.dispatchEvent(new harness.window.Event('visibilitychange'))
        await harness.runPolls()
        expect(harness.fetchMock).not.toHaveBeenCalled()
    })

    it('stops polling when disposed while a status fetch is in flight', async () => {
        const harness = createHarness()
        dispose = initUploadCenter()
        const onReady = vi.fn()
        trackJob(harness, {onReady})

        let resolveStatus: ((value: unknown) => void) | undefined
        harness.fetchMock.mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveStatus = resolve
                }),
        )

        const inFlight = harness.runPolls()
        expect(harness.fetchMock).toHaveBeenCalledTimes(1)

        dispose()
        dispose = null
        // The guarded updateRecord must not fire the ready callback for a disposed center.
        resolveStatus?.(jsonResponse({job: {id: 'job-1', state: 'ready'}}))
        await inFlight

        expect(onReady).not.toHaveBeenCalled()
        // The guarded schedule must not have queued the next poll for the still-active record.
        await harness.runPolls()
        expect(harness.fetchMock).toHaveBeenCalledTimes(1)
    })

    it('keeps the upload center global when a stale instance disposes', () => {
        const harness = createHarness()
        const firstDispose = initUploadCenter()
        const secondDispose = initUploadCenter()
        const current = (harness.window as unknown as {myocUploadCenter?: unknown}).myocUploadCenter

        firstDispose()
        expect((harness.window as unknown as {myocUploadCenter?: unknown}).myocUploadCenter).toBe(current)

        secondDispose()
        expect((harness.window as unknown as {myocUploadCenter?: unknown}).myocUploadCenter).toBeUndefined()
    })
})
