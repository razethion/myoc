import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

const cropperScript = '/vendor/cropperjs/cropper.min.js'

class FakeScript extends EventTarget {
    dataset: Record<string, string> = {}
    src = ''

    remove() {
        scripts.delete(this.src)
    }
}

const scripts = new Map<string, FakeScript>()
let appendChild: ReturnType<typeof vi.fn>

function installDocument() {
    scripts.clear()
    appendChild = vi.fn((script: FakeScript) => {
        scripts.set(script.src, script)
    })
    vi.stubGlobal('document', {
        body: {appendChild},
        createElement: () => new FakeScript(),
        querySelector: (selector: string) => {
            const src = selector.slice('script[src="'.length, -2)
            return scripts.get(src) ?? null
        },
    })
}

function addScript(src: string, loaded = false) {
    const script = new FakeScript()
    script.src = src
    if (loaded) script.dataset.loaded = 'true'
    scripts.set(src, script)
    return script
}

beforeEach(() => {
    installDocument()
    vi.resetModules()
})

afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
})

describe('loadCropper', () => {
    it('loads the cropper and reuses the loaded script and pending promise', async () => {
        const {loadCropper} = await import('./cropper')

        const pending = loadCropper()
        expect(loadCropper()).toBe(pending)
        expect([...scripts.keys()]).toEqual([cropperScript])

        scripts.get(cropperScript)?.dispatchEvent(new Event('load'))
        await expect(pending).resolves.toBeUndefined()

        await expect(loadCropper()).resolves.toBeUndefined()
        expect(appendChild).toHaveBeenCalledTimes(1)
    })

    it('reuses an existing loaded cropper', async () => {
        const {loadCropper} = await import('./cropper')
        const cropper = addScript(cropperScript, true)
        await expect(loadCropper()).resolves.toBeUndefined()
        expect(appendChild).not.toHaveBeenCalled()
        expect(cropper.dataset.loaded).toBe('true')
    })

    it('waits for an existing loading cropper', async () => {
        const {loadCropper} = await import('./cropper')
        const loading = addScript(cropperScript)
        let settled = false
        const pending = loadCropper().then(() => {
            settled = true
        })
        await Promise.resolve()
        expect(settled).toBe(false)

        loading.dispatchEvent(new Event('load'))
        await expect(pending).resolves.toBeUndefined()
        expect(settled).toBe(true)
    })

    it('removes a failed cropper script before retrying', async () => {
        const {loadCropper} = await import('./cropper')

        const pending = loadCropper()
        const failed = scripts.get(cropperScript)
        expect(failed).toBeDefined()
        failed?.dispatchEvent(new Event('error'))

        await expect(pending).rejects.toThrow(`Unable to load ${cropperScript}`)
        expect(scripts.has(cropperScript)).toBe(false)

        const retry = loadCropper()
        expect(scripts.get(cropperScript)).not.toBe(failed)
        scripts.get(cropperScript)?.dispatchEvent(new Event('load'))
        await expect(retry).resolves.toBeUndefined()
    })
})
