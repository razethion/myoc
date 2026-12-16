import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

const viewerScript = '/vendor/openseadragon/openseadragon.min.js'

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

describe('loadOpenseadragon', () => {
    it('loads the viewer and reuses the loaded script and pending promise', async () => {
        const {loadOpenseadragon} = await import('./openseadragon')

        const pending = loadOpenseadragon()
        expect(loadOpenseadragon()).toBe(pending)
        expect([...scripts.keys()]).toEqual([viewerScript])

        scripts.get(viewerScript)?.dispatchEvent(new Event('load'))
        await expect(pending).resolves.toBeUndefined()

        await expect(loadOpenseadragon()).resolves.toBeUndefined()
        expect(appendChild).toHaveBeenCalledTimes(1)
    })

    it('reuses an existing loaded viewer', async () => {
        const {loadOpenseadragon} = await import('./openseadragon')
        const viewer = addScript(viewerScript, true)
        await expect(loadOpenseadragon()).resolves.toBeUndefined()
        expect(appendChild).not.toHaveBeenCalled()
        expect(viewer.dataset.loaded).toBe('true')
    })

    it('waits for an existing loading viewer', async () => {
        const {loadOpenseadragon} = await import('./openseadragon')
        const loading = addScript(viewerScript)
        let settled = false
        const pending = loadOpenseadragon().then(() => {
            settled = true
        })
        await Promise.resolve()
        expect(settled).toBe(false)

        loading.dispatchEvent(new Event('load'))
        await expect(pending).resolves.toBeUndefined()
        expect(settled).toBe(true)
    })

    it('removes a failed viewer script before retrying', async () => {
        const {loadOpenseadragon} = await import('./openseadragon')

        const pending = loadOpenseadragon()
        const failed = scripts.get(viewerScript)
        expect(failed).toBeDefined()
        failed?.dispatchEvent(new Event('error'))

        await expect(pending).rejects.toThrow(`Unable to load ${viewerScript}`)
        expect(scripts.has(viewerScript)).toBe(false)

        const retry = loadOpenseadragon()
        expect(scripts.get(viewerScript)).not.toBe(failed)
        scripts.get(viewerScript)?.dispatchEvent(new Event('load'))
        await expect(retry).resolves.toBeUndefined()
    })
})
