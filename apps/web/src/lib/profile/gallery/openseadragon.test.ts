import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

const viewerScript = '/vendor/openseadragon/openseadragon.min.js'
const bookmarkScript = '/vendor/openseadragon/openseadragon-bookmark-url.js'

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
    it('loads the viewer first, then the bookmark plugin, and reuses the loaded scripts', async () => {
        const {loadOpenseadragon} = await import('./openseadragon')

        const pending = loadOpenseadragon()
        expect(loadOpenseadragon()).toBe(pending)
        expect([...scripts.keys()]).toEqual([viewerScript])

        scripts.get(viewerScript)?.dispatchEvent(new Event('load'))
        await Promise.resolve()
        expect([...scripts.keys()]).toEqual([viewerScript, bookmarkScript])

        scripts.get(bookmarkScript)?.dispatchEvent(new Event('load'))
        await expect(pending).resolves.toBeUndefined()

        await expect(loadOpenseadragon()).resolves.toBeUndefined()
        expect(appendChild).toHaveBeenCalledTimes(2)
    })

    it('waits for an existing loading plugin and reuses an existing loaded viewer', async () => {
        const {loadOpenseadragon} = await import('./openseadragon')
        addScript(viewerScript, true)
        const plugin = addScript(bookmarkScript)

        let settled = false
        const pending = loadOpenseadragon().then(() => {
            settled = true
        })
        await Promise.resolve()
        await Promise.resolve()
        expect(settled).toBe(false)

        plugin.dispatchEvent(new Event('load'))
        await expect(pending).resolves.toBeUndefined()
        expect(settled).toBe(true)
        expect(appendChild).not.toHaveBeenCalled()
    })

    it.each([viewerScript, bookmarkScript])('removes a failed %s before retrying', async (failedScript) => {
        const {loadOpenseadragon} = await import('./openseadragon')

        const pending = loadOpenseadragon()
        if (failedScript === bookmarkScript) {
            scripts.get(viewerScript)?.dispatchEvent(new Event('load'))
            await Promise.resolve()
        }

        const failed = scripts.get(failedScript)
        expect(failed).toBeDefined()
        failed?.dispatchEvent(new Event('error'))

        await expect(pending).rejects.toThrow(`Unable to load ${failedScript}`)
        expect(scripts.has(failedScript)).toBe(false)

        const retry = loadOpenseadragon()
        if (failedScript === viewerScript) {
            scripts.get(viewerScript)?.dispatchEvent(new Event('load'))
        }
        await Promise.resolve()
        expect(scripts.get(failedScript)).not.toBe(failed)

        scripts.get(bookmarkScript)?.dispatchEvent(new Event('load'))
        await expect(retry).resolves.toBeUndefined()
    })
})
