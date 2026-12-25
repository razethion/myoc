import {afterEach, describe, expect, it, vi} from 'vitest'
import {initUploadCenter} from './uploadCenter.mjs'

type FakeElement = {
    children: FakeElement[]
    className: string
    textContent: string
    classList: {toggle: (name: string, force?: boolean) => void}
    dataset: Record<string, string>
    hidden: boolean
    type: string
    ariaLabel?: string
    append: (...items: FakeElement[]) => void
    replaceChildren: () => void
    setAttribute: () => void
    addEventListener: (type: string, handler: () => unknown, options?: unknown) => void
    remove: () => void
}

function createElement(): FakeElement {
    const element: FakeElement = {
        children: [],
        className: '',
        textContent: '',
        classList: {toggle: () => {}},
        dataset: {},
        hidden: false,
        type: '',
        append: (...items) => {
            element.children.push(...items)
        },
        replaceChildren: () => {
            element.children = []
        },
        setAttribute: () => {},
        addEventListener: (type, handler) => {
            ;(element as unknown as {handlers: Record<string, () => unknown>}).handlers ??= {}
            ;(element as unknown as {handlers: Record<string, () => unknown>}).handlers[type] = handler
        },
        remove: () => {},
    }
    return element
}

function findAction(element: FakeElement, label: string): (() => unknown) | undefined {
    if (element.textContent === label) {
        const handlers = (element as unknown as {handlers?: Record<string, () => unknown>}).handlers
        if (handlers?.click) return handlers.click
    }
    for (const child of element.children) {
        const action = findAction(child, label)
        if (action) return action
    }
    return undefined
}

function startUploadCenter(fetchStatus: typeof fetch) {
    const root = createElement()
    const list = createElement()
    const clearButton = createElement()
    const documentStub = {
        hidden: false,
        querySelector: (selector: string) =>
            ({'[data-upload-center]': root, '[data-upload-center-list]': list, '[data-upload-center-clear]': clearButton})[selector],
        createElement: () => createElement(),
        addEventListener: (_type: string, handler: () => void) => {
            visibilityHandler = handler
        },
    }
    let visibilityHandler: (() => void) | undefined
    let poll: (() => Promise<void>) | undefined
    let scheduleCount = 0
    const windowStub: {myocUploadCenter?: {track: (...args: never[]) => void}} = {}
    vi.stubGlobal('document', documentStub)
    vi.stubGlobal('window', windowStub)
    vi.stubGlobal('fetch', fetchStatus)
    vi.stubGlobal(
        'setTimeout',
        vi.fn((handler: () => unknown) => {
            scheduleCount += 1
            poll = handler as () => Promise<void>
            return 1
        }),
    )
    vi.stubGlobal('clearTimeout', vi.fn())
    const dispose = initUploadCenter()

    return {
        track: windowStub.myocUploadCenter?.track as (...args: unknown[]) => void,
        list,
        poll: () => {
            if (!poll) throw new Error('No poll was scheduled')
            return poll()
        },
        scheduleCount: () => scheduleCount,
        showPage: () => visibilityHandler?.(),
        dispose,
    }
}

afterEach(() => {
    vi.unstubAllGlobals()
})

describe('UploadCenter controller', () => {
    it('keeps a canceled job canceled when an older poll settles later', async () => {
        const firstPoll = Promise.withResolvers<Response>()
        const fetchStatus = vi.fn<typeof fetch>(async (_input, init) => {
            if (init?.method === 'DELETE') {
                return Response.json({job: {id: 'upload-1', state: 'canceled'}})
            }
            return await firstPoll.promise
        })
        const center = startUploadCenter(fetchStatus)
        const onReady = vi.fn()
        const onCanceled = vi.fn()

        center.track(
            {job: {id: 'upload-1', state: 'processing'}, statusUrl: '/api/image-uploads/upload-1'},
            {csrfToken: 'csrf-token', onReady, onCanceled},
        )
        const pendingPoll = center.poll()
        const cancel = findAction(center.list, 'Cancel')
        expect(cancel).toBeTypeOf('function')
        await cancel?.()
        expect(onCanceled).toHaveBeenCalledOnce()

        firstPoll.resolve(Response.json({job: {id: 'upload-1', state: 'ready', result: {media: {id: 'media-1'}}}}))
        await pendingPoll

        expect(onReady).not.toHaveBeenCalled()
        expect(findAction(center.list, 'Cancel')).toBeUndefined()
    })

    it('stops pending polls and callbacks after teardown', async () => {
        const firstPoll = Promise.withResolvers<Response>()
        const fetchStatus = vi.fn<typeof fetch>(async () => await firstPoll.promise)
        const center = startUploadCenter(fetchStatus)
        const onReady = vi.fn()

        center.track(
            {job: {id: 'upload-1', state: 'processing'}, statusUrl: '/api/image-uploads/upload-1'},
            {csrfToken: 'csrf-token', onReady},
        )
        const pendingPoll = center.poll()
        const schedulesBeforeDispose = center.scheduleCount()
        center.dispose()
        expect((fetchStatus.mock.calls[0]?.[1] as RequestInit | undefined)?.signal?.aborted).toBe(true)

        firstPoll.resolve(Response.json({job: {id: 'upload-1', state: 'ready', result: {media: {id: 'media-1'}}}}))
        await pendingPoll

        expect(onReady).not.toHaveBeenCalled()
        expect(center.scheduleCount()).toBe(schedulesBeforeDispose)
    })
})
