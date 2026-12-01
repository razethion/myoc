import {describe, expect, it, vi} from 'vitest'
import {UploadCenter} from './UploadCenter'

type UploadJob = {
    id: string
    state: 'processing' | 'ready' | 'failed'
    result?: {url: string}
    error?: {message: string}
}

type Track = (
    payload: {job: UploadJob; statusUrl: string},
    options: {csrfToken?: string; onReady?: (result: unknown) => void; onFailed?: (error: unknown) => void},
) => void

function startUploadCenter(fetchStatus = vi.fn<typeof fetch>()) {
    const script = UploadCenter()
        .toString()
        .match(/<script>([\s\S]*)<\/script>/i)?.[1]
    if (!script) throw new Error('Upload center script was missing')

    const actions = new Map<string, () => Promise<void>>()
    const nodes = {
        '[data-upload-center]': {classList: {toggle() {}}},
        '[data-upload-center-list]': {replaceChildren() {}, append() {}},
        '[data-upload-center-clear]': {addEventListener() {}},
    }
    let poll: (() => Promise<void>) | undefined
    let onVisibilityChange: (() => void) | undefined
    const documentStub = {
        hidden: false,
        querySelector: (selector: keyof typeof nodes) => nodes[selector],
        addEventListener: (_event: string, handler: () => void) => {
            onVisibilityChange = handler
        },
        createElement: () => {
            const element = {
                textContent: '',
                append() {},
                setAttribute() {},
                addEventListener(_event: string, listener: () => Promise<void>) {
                    actions.set(element.textContent, listener)
                },
            }
            return element
        },
    }
    const windowStub: {myocUploadCenter?: {track: Track}} = {}
    const evaluate = new Function('document', 'window', 'fetch', 'setTimeout', 'clearTimeout', script)
    evaluate(
        documentStub,
        windowStub,
        fetchStatus,
        (callback: () => Promise<void>) => (poll = callback),
        () => {
            poll = undefined
        },
    )

    if (!windowStub.myocUploadCenter) throw new Error('Upload center did not register')

    return {
        track: windowStub.myocUploadCenter.track,
        poll: () => {
            if (!poll) throw new Error('No poll was scheduled')
            return poll()
        },
        showPage: () => onVisibilityChange?.(),
        retry: () => {
            const retry = actions.get('Retry')
            if (!retry) throw new Error('The upload did not show a Retry action')
            return retry()
        },
    }
}

const jobId = 'upload-1'
const statusUrl = `/api/image-uploads/${jobId}`
const ready = {id: jobId, state: 'ready', result: {url: '/preview.webp'}} as const
const failed = {id: jobId, state: 'failed', error: {message: 'Processing failed'}} as const
const processing = {id: jobId, state: 'processing'} as const

describe('UploadCenter', () => {
    it('delivers a ready upload returned by the initial request', () => {
        const {track} = startUploadCenter()
        const onReady = vi.fn()

        track({job: ready, statusUrl}, {onReady})

        expect(onReady).toHaveBeenCalledExactlyOnceWith(ready.result)
    })

    it('reports an initially failed upload and delivers completion after retry', async () => {
        const fetchStatus = vi
            .fn<typeof fetch>()
            .mockResolvedValueOnce(Response.json({job: processing}))
            .mockResolvedValueOnce(Response.json({job: ready}))
        const center = startUploadCenter(fetchStatus)
        const onReady = vi.fn()
        const onFailed = vi.fn()

        center.track({job: failed, statusUrl}, {csrfToken: 'fixture', onReady, onFailed})
        expect(onFailed).toHaveBeenCalledExactlyOnceWith(failed.error)

        await center.retry()
        await center.poll()

        expect(onReady).toHaveBeenCalledExactlyOnceWith(ready.result)
    })

    it('delivers a ready upload once when polls overlap', async () => {
        const first = Promise.withResolvers<Response>()
        const fetchStatus = vi
            .fn<typeof fetch>()
            .mockReturnValueOnce(first.promise)
            .mockResolvedValueOnce(Response.json({job: ready}))
        const center = startUploadCenter(fetchStatus)
        const onReady = vi.fn()

        center.track({job: processing, statusUrl}, {onReady})
        const pending = center.poll()
        center.showPage()
        await center.poll()
        first.resolve(Response.json({job: ready}))
        await pending

        expect(onReady).toHaveBeenCalledExactlyOnceWith(ready.result)
    })
})
