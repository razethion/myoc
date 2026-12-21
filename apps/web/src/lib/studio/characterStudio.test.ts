import {parseHTML} from 'linkedom'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

const cropperControls = vi.hoisted(() => ({available: true, cropBlob: true}))

vi.mock('./profileCropper.mjs', () => ({
    isProfileCropperAvailable: () => cropperControls.available,
    createProfileCropper: vi.fn(() => ({destroy: vi.fn()})),
    initializeProfileCropper: vi.fn(async () => {}),
    createProfileCropCanvas: vi.fn(async () => ({
        toDataURL: () => 'data:image/png;base64,crop',
        toBlob: (callback: (blob: Blob | null) => void) =>
            callback(cropperControls.cropBlob ? new Blob(['crop'], {type: 'image/png'}) : null),
    })),
}))

const initialData = {
    characters: [
        {id: 'c1', name: 'Aria', profileImageKey: 'k1', profileImageUrl: 'https://media.test/a.png', folderId: null, sortOrder: 0},
        {id: 'c2', name: 'Bram', profileImageKey: 'k2', profileImageUrl: 'https://media.test/b.png', folderId: null, sortOrder: 1},
    ],
    csrfToken: 'token-1',
    folders: [
        {id: 'f1', name: 'Alpha', parentFolderId: null, folderImageKey: 'fk1', folderImageUrl: 'https://media.test/f1.png', sortOrder: 0},
        {id: 'f2', name: 'Beta', parentFolderId: 'f1', folderImageKey: null, folderImageUrl: null, sortOrder: 0},
        {id: 'f3', name: 'Gamma', parentFolderId: null, folderImageKey: null, folderImageUrl: null, sortOrder: 1},
    ],
    placements: [{folderId: 'f1', characterId: 'c2', sortOrder: 0}],
}

const pageMarkup = `<!doctype html><html><body>
    <button id="create-character-button" type="button"></button>
    <button id="create-folder-button" type="button"></button>
    <div data-profile-dropzone id="profile-character-list"></div>
    <p id="character-count"></p>
    <p id="folder-count"></p>
    <div id="folder-tree-root"></div>
    <div id="selected-folder-panel"></div>
    <dialog id="create-character-modal">
        <form id="create-character-form">
            <input id="new-character-name" type="text">
            <input id="new-character-profile-image" type="file">
            <div data-character-profile-cropper class="hidden"><img data-character-profile-crop-image></div>
            <select id="new-character-folder"><option value="root">All characters only</option></select>
            <button data-close-create-character-modal type="button"></button>
            <button type="submit"></button>
        </form>
    </dialog>
    <dialog id="create-folder-modal">
        <form id="create-folder-form">
            <input id="new-folder-name" type="text">
            <select id="new-folder-parent"><option value="root">All characters</option></select>
            <input id="new-folder-image" type="file">
            <div data-new-folder-image-cropper class="hidden"><img data-new-folder-image-crop-image></div>
            <button data-cancel-new-folder-image-crop type="button"></button>
            <button data-close-create-folder-modal type="button"></button>
            <button type="submit"></button>
        </form>
    </dialog>
    <dialog id="edit-folder-modal">
        <form id="edit-folder-form">
            <input id="edit-folder-name" type="text">
            <div data-edit-folder-current-image-frame class="hidden"><img data-edit-folder-current-image></div>
            <input id="edit-folder-image" type="file">
            <div data-edit-folder-image-cropper class="hidden"><img data-edit-folder-image-crop-image></div>
            <button data-cancel-edit-folder-image-crop type="button"></button>
            <button data-remove-edit-folder-image type="button"></button>
            <button data-close-edit-folder-modal type="button"></button>
            <button type="submit"></button>
        </form>
    </dialog>
    <dialog id="delete-character-modal">
        <form id="delete-character-form">
            <input id="delete-character-confirm-name" type="text">
            <input id="delete-confirm-permanent" type="checkbox">
            <button data-close-delete-character-modal type="button"></button>
            <button type="submit"></button>
        </form>
    </dialog>
    <dialog id="delete-folder-modal">
        <button data-cancel-delete-folder type="button"></button>
        <button data-confirm-delete-folder type="button"></button>
    </dialog>
    <div id="toast-region"></div>
</body></html>`

type Harness = {
    document: Document & {elementFromPoint: (x: number, y: number) => Element | null}
    fetchMock: ReturnType<typeof vi.fn> & {routes: Array<{method: string; url: string; response: () => unknown}>}
    timeouts: Map<number, () => void>
    window: EventTarget & {
        Element: {prototype: unknown}
        Event: typeof Event
        innerHeight?: number
        myocUploadCenter?: {track: ReturnType<typeof vi.fn>}
        scrollBy: ReturnType<typeof vi.fn>
    }
}

const harnesses: Harness[] = []
let dispose: (() => void) | null = null

function jsonResponse(body: unknown, init: {ok?: boolean; status?: number} = {}) {
    const {ok = true, status = 200} = init
    return {ok, status, json: async () => body}
}

function createHarness() {
    const {window: domWindow, document} = parseHTML(pageMarkup) as unknown as {
        document: Harness['document']
        window: Harness['window']
    }

    // linkedom polyfills for browser APIs the studio relies on.
    for (const form of Array.from(document.querySelectorAll('form'))) {
        ;(form as unknown as {reset: () => void}).reset = () => {
            for (const input of Array.from(form.querySelectorAll('input'))) {
                if (input.type === 'checkbox') input.checked = false
                else input.value = ''
            }
        }
    }
    for (const modal of Array.from(document.querySelectorAll('dialog'))) {
        const dialog = modal as unknown as {close: () => void; open: boolean; showModal: () => void}
        dialog.showModal = () => {
            dialog.open = true
        }
        dialog.close = () => {
            if (!dialog.open) return
            dialog.open = false
            queueMicrotask(() => modal.dispatchEvent(new domWindow.Event('close')))
        }
    }
    const checkedAware = <T extends {querySelectorAll: (selector: string) => Iterable<unknown>}>(target: T) => {
        const original = target.querySelectorAll.bind(target)
        target.querySelectorAll = ((selector: string) => {
            if (selector.includes(':checked')) {
                return Array.from(original(selector.replace(':checked', ''))).filter(
                    (element) => (element as unknown as {checked: boolean}).checked,
                )
            }
            return Array.from(original(selector))
        }) as typeof target.querySelectorAll
    }
    checkedAware(document)
    const elementProto = domWindow.Element.prototype as unknown as {
        querySelectorAll: (this: unknown, selector: string) => Iterable<unknown>
    }
    const originalProtoQuery = elementProto.querySelectorAll
    elementProto.querySelectorAll = function (this: unknown, selector: string) {
        if (selector.includes(':checked')) {
            return Array.from(originalProtoQuery.call(this, selector.replace(':checked', ''))).filter(
                (element) => (element as {checked: boolean}).checked,
            )
        }
        return Array.from(originalProtoQuery.call(this, selector))
    }
    document.elementFromPoint = vi.fn(() => null)
    domWindow.scrollBy = vi.fn()

    const fetchMock = vi.fn(async (url: string, options: {method?: string} = {}) => {
        for (const route of fetchMock.routes) {
            if (route.method === (options.method || 'GET') && url.startsWith(route.url)) {
                return route.response()
            }
        }
        return jsonResponse({})
    }) as Harness['fetchMock']
    fetchMock.routes = []

    const timeouts = new Map<number, () => void>()
    let nextTimeoutId = 1
    vi.stubGlobal('fetch', fetchMock)
    vi.stubGlobal('setTimeout', (callback: () => void) => {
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
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:crop-source')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})

    const harness = {document, fetchMock, timeouts, window: domWindow} as Harness
    harnesses.push(harness)
    return harness
}

let studioModule: Awaited<typeof import('./characterStudio.mjs')>

beforeEach(async () => {
    cropperControls.available = true
    cropperControls.cropBlob = true
    studioModule = await import('./characterStudio.mjs')
})

function start(data = initialData) {
    const harness = createHarness()
    dispose = studioModule.initCharacterStudio(data)
    return harness
}

function required<T>(value: T | null | undefined, label: string): T {
    if (value == null) throw new Error(`Missing ${label}`)
    return value
}

function byId(harness: Harness, id: string): HTMLElement {
    return required(harness.document.getElementById(id), id) as HTMLElement
}

function query(harness: Harness, selector: string): HTMLElement {
    return required(harness.document.querySelector(selector) as HTMLElement | null, selector)
}

function all(harness: Harness, selector: string): HTMLElement[] {
    return Array.from(harness.document.querySelectorAll(selector)) as HTMLElement[]
}

function dispatch(harness: Harness, target: EventTarget, type: string, properties: Record<string, unknown> = {}) {
    const event = new harness.window.Event(type, {bubbles: true, cancelable: true})
    Object.assign(event, properties)
    target.dispatchEvent(event)
    return event
}

function onFetch(harness: Harness, method: string, url: string, response: unknown | (() => unknown)) {
    harness.fetchMock.routes.push({method, url, response: typeof response === 'function' ? (response as () => unknown) : () => response})
}

function toastTexts(harness: Harness): string[] {
    return all(harness, '#toast-region > *').map((node) => node.textContent || '')
}

function runToasts(harness: Harness) {
    const callbacks = [...harness.timeouts.values()]
    harness.timeouts.clear()
    callbacks.forEach((callback) => {
        callback()
    })
}

function bodyOf(harness: Harness, method: string, url: string): Record<string, unknown> | undefined {
    const call = harness.fetchMock.mock.calls.find((entry) => entry[1]?.method === method && String(entry[0]).startsWith(url))
    const body = call?.[1]?.body
    return typeof body === 'string' ? JSON.parse(body) : undefined
}

function folderArticle(harness: Harness, folderId: string): HTMLElement {
    return required(harness.document.querySelector(`[data-folder-id="${folderId}"][data-folder-sort-item]`), folderId)
}

function profileCard(harness: Harness, characterId: string): HTMLElement {
    return required(harness.document.querySelector(`[data-profile-character-id="${characterId}"][data-character-card]`), characterId)
}

function giveRect(element: HTMLElement, rect: Partial<DOMRect>) {
    element.getBoundingClientRect = () =>
        ({bottom: 0, height: 0, left: 0, right: 0, top: 0, width: 0, x: 0, y: 0, toJSON: () => ({}), ...rect}) as DOMRect
}

function imageFile(name = 'source.png') {
    return new File([new Uint8Array([1, 2, 3])], name, {type: 'image/png'})
}

function setImageFile(harness: Harness, inputId: string, file: File | null) {
    const input = byId(harness, inputId) as unknown as {files?: File[]}
    input.files = file ? [file] : undefined
    dispatch(harness, input as unknown as EventTarget, 'change')
}

async function flush() {
    for (let index = 0; index < 40; index += 1) {
        await Promise.resolve()
    }
}

function selectOption(harness: Harness, selectId: string, value: string) {
    const select = byId(harness, selectId)
    for (const option of Array.from(select.querySelectorAll('option'))) {
        if (option.getAttribute('value') === value) option.setAttribute('selected', '')
        else option.removeAttribute('selected')
    }
}

afterEach(() => {
    dispose?.()
    dispose = null
    harnesses.length = 0
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.clearAllMocks()
})

describe('initCharacterStudio', () => {
    it('renders folders, characters, stats and the selected folder panel', () => {
        const harness = start()
        expect(byId(harness, 'folder-count').textContent).toBe('3 folders')
        expect(byId(harness, 'character-count').textContent).toBe('2 characters')
        expect(byId(harness, 'folder-tree-root').textContent).toContain('Alpha')
        expect(all(harness, '[data-profile-character-id]').length).toBe(2)
        expect(query(harness, '#selected-folder-panel h2').textContent).toBe('Alpha')
        expect(query(harness, '#selected-folder-panel').textContent).toContain('1 OCs')
        expect(query(harness, '[data-placement-character-id="c2"]').textContent).toContain('Bram')
        // the folder thumbnail falls back to the icon without an image
        expect(folderArticle(harness, 'f3').querySelector('img')).toBeNull()
        expect(folderArticle(harness, 'f1').querySelector('img')?.getAttribute('src')).toBe('https://media.test/f1.png')
    })

    it('selects a folder from the tree and keeps the empty add-list message', async () => {
        const harness = start()
        dispatch(harness, required(folderArticle(harness, 'f2').querySelector('[data-select-folder]'), 'select f2'), 'click')
        expect(query(harness, '#selected-folder-panel h2').textContent).toBe('Beta')
        expect(query(harness, '#selected-folder-panel').textContent).toContain('Select characters to add')

        // check both addable characters and watch the selection badge
        const checkboxes = all(harness, '[data-folder-character-checkbox]')
        expect(checkboxes.length).toBe(2)
        const firstCheckbox = required(checkboxes[0], 'first checkbox') as HTMLInputElement
        firstCheckbox.checked = true
        dispatch(harness, firstCheckbox, 'change')
        expect(query(harness, '[data-folder-character-selection-count]').textContent).toBe('1 selected')
        const addButton = query(harness, '[data-add-selected-characters-to-folder]') as HTMLButtonElement
        expect(addButton.disabled).toBe(false)

        onFetch(harness, 'PUT', '/api/characters/folders/f2/placements', jsonResponse({ok: true}))
        dispatch(harness, addButton, 'click')
        await flush()
        expect(bodyOf(harness, 'PUT', '/api/characters/folders/f2/placements')).toEqual({characterIds: ['c1']})
        expect(toastTexts(harness)).toContain('1 character added to folder.')
    })

    it('warns when adding without a selection and removes placements', async () => {
        const harness = start()
        const addButton = query(harness, '[data-add-selected-characters-to-folder]')
        dispatch(harness, addButton, 'click')
        await flush()
        expect(toastTexts(harness)).toContain('Select at least one character to add.')

        onFetch(harness, 'PUT', '/api/characters/folders/f1/placements', jsonResponse({ok: true}))
        dispatch(harness, query(harness, '[data-remove-placement]'), 'click')
        await flush()
        expect(bodyOf(harness, 'PUT', '/api/characters/folders/f1/placements')).toEqual({characterIds: []})
        expect(toastTexts(harness)).toContain('Character removed from folder.')
        expect(harness.document.querySelector('[data-placement-character-id="c2"]')).toBeNull()
    })

    it('rolls back placement removal when the api fails', async () => {
        const harness = start()
        onFetch(harness, 'PUT', '/api/characters/folders/f1/placements', jsonResponse({error: 'Nope.'}, {ok: false, status: 500}))
        dispatch(harness, query(harness, '[data-remove-placement]'), 'click')
        await flush()
        expect(toastTexts(harness)).toContain('Nope.')
        expect(harness.document.querySelector('[data-placement-character-id="c2"]')).not.toBeNull()
    })

    it('deletes a character through the confirm modal', async () => {
        const harness = start()
        dispatch(harness, required(profileCard(harness, 'c1').querySelector('[data-delete-character]'), 'delete c1'), 'click')
        const modal = byId(harness, 'delete-character-modal') as unknown as {open: boolean}
        expect(modal.open).toBe(true)
        expect(byId(harness, 'delete-character-confirm-name').getAttribute('placeholder')).toBe('Aria')

        ;(byId(harness, 'delete-character-confirm-name') as unknown as {value: string}).value = ' Aria '
        ;(byId(harness, 'delete-confirm-permanent') as unknown as {checked: boolean}).checked = true
        onFetch(harness, 'DELETE', '/api/characters/c1', {ok: true, status: 204})
        dispatch(harness, byId(harness, 'delete-character-form'), 'submit')
        await flush()
        expect(bodyOf(harness, 'DELETE', '/api/characters/c1')).toEqual({confirmName: 'Aria', permanent: true})
        expect(all(harness, '[data-profile-character-id]').length).toBe(1)
        expect(toastTexts(harness)).toContain('Aria deleted.')
        expect(modal.open).toBe(false)
    })

    it('reports a failed character delete', async () => {
        const harness = start()
        dispatch(harness, required(profileCard(harness, 'c1').querySelector('[data-delete-character]'), 'delete c1'), 'click')
        onFetch(harness, 'DELETE', '/api/characters/c1', jsonResponse({error: 'Server busy.'}, {ok: false, status: 503}))
        dispatch(harness, byId(harness, 'delete-character-form'), 'submit')
        await flush()
        expect(toastTexts(harness)).toContain('Server busy.')
        expect(all(harness, '[data-profile-character-id]').length).toBe(2)
    })

    it('reports a non-Error rejection from the delete request', async () => {
        const harness = start()
        dispatch(harness, required(profileCard(harness, 'c1').querySelector('[data-delete-character]'), 'delete c1'), 'click')
        onFetch(harness, 'DELETE', '/api/characters/c1', () => {
            throw 'offline'
        })
        dispatch(harness, byId(harness, 'delete-character-form'), 'submit')
        await flush()
        expect(toastTexts(harness)).toContain('offline')
        expect(all(harness, '[data-profile-character-id]').length).toBe(2)
    })

    it('ignores delete submissions without a target', async () => {
        const harness = start()
        dispatch(harness, byId(harness, 'delete-character-form'), 'submit')
        dispatch(harness, query(harness, '[data-confirm-delete-folder]'), 'click')
        await flush()
        expect(harness.fetchMock).not.toHaveBeenCalled()
    })

    it('cancels and confirms folder deletion, re-parenting children', async () => {
        const harness = start()
        dispatch(harness, required(folderArticle(harness, 'f1').querySelector('[data-delete-folder]'), 'delete f1'), 'click')
        const modal = byId(harness, 'delete-folder-modal') as unknown as {open: boolean}
        expect(modal.open).toBe(true)
        dispatch(harness, query(harness, '[data-cancel-delete-folder]'), 'click')
        expect(modal.open).toBe(false)
        await flush()

        dispatch(harness, required(folderArticle(harness, 'f1').querySelector('[data-delete-folder]'), 'delete f1'), 'click')
        onFetch(harness, 'DELETE', '/api/characters/folders/f1', jsonResponse({ok: true}))
        onFetch(harness, 'POST', '/api/characters/folders/tree', jsonResponse({ok: true}))
        dispatch(harness, query(harness, '[data-confirm-delete-folder]'), 'click')
        await flush()
        expect(bodyOf(harness, 'POST', '/api/characters/folders/tree')).toEqual({
            items: [
                {type: 'folder', id: 'f2', children: []},
                {type: 'folder', id: 'f3', children: []},
            ],
        })
        expect(byId(harness, 'folder-count').textContent).toBe('2 folders')
        expect(query(harness, '#selected-folder-panel h2').textContent).toBe('Beta')
        expect(toastTexts(harness)).toContain('Alpha removed. Characters remain in All characters.')
    })

    it('skips the folder tree write when the studio is disposed during folder deletion', async () => {
        const harness = start()
        dispatch(harness, required(folderArticle(harness, 'f1').querySelector('[data-delete-folder]'), 'delete f1'), 'click')
        let resolveDelete: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'DELETE',
            '/api/characters/folders/f1',
            () =>
                new Promise((resolve) => {
                    resolveDelete = resolve
                }),
        )
        onFetch(harness, 'POST', '/api/characters/folders/tree', jsonResponse({ok: true}))
        dispatch(harness, query(harness, '[data-confirm-delete-folder]'), 'click')
        await flush()

        dispose?.()
        dispose = null
        resolveDelete?.(jsonResponse({ok: true}))
        await flush()

        const staleWrites = harness.fetchMock.mock.calls.filter(
            (entry) => entry[1]?.method === 'POST' && String(entry[0]).startsWith('/api/characters/folders/tree'),
        )
        expect(staleWrites).toEqual([])
    })

    it('clears the selection when the selected folder is deleted', async () => {
        const harness = start()
        dispatch(harness, required(folderArticle(harness, 'f1').querySelector('[data-select-folder]'), 'select f1'), 'click')
        dispatch(harness, required(folderArticle(harness, 'f1').querySelector('[data-delete-folder]'), 'delete f1'), 'click')
        onFetch(harness, 'DELETE', '/api/characters/folders/f1', jsonResponse({ok: true}))
        onFetch(harness, 'POST', '/api/characters/folders/tree', jsonResponse({ok: true}))
        dispatch(harness, query(harness, '[data-confirm-delete-folder]'), 'click')
        await flush()
        expect(toastTexts(harness)).toContain('Alpha removed. Characters remain in All characters.')
        expect(query(harness, '#selected-folder-panel h2').textContent).toBe('Beta')
    })

    it('rolls back a failed folder deletion', async () => {
        const harness = start()
        dispatch(harness, required(folderArticle(harness, 'f1').querySelector('[data-delete-folder]'), 'delete f1'), 'click')
        onFetch(harness, 'DELETE', '/api/characters/folders/f1', jsonResponse({error: 'Locked.'}, {ok: false, status: 423}))
        dispatch(harness, query(harness, '[data-confirm-delete-folder]'), 'click')
        await flush()
        expect(toastTexts(harness)).toContain('Locked.')
        expect(byId(harness, 'folder-count').textContent).toBe('3 folders')
        expect(harness.document.querySelector('[data-placement-character-id="c2"]')).not.toBeNull()
    })

    it('creates a character with a cropped profile image', async () => {
        const harness = start()
        dispatch(harness, byId(harness, 'create-character-button'), 'click')
        expect((byId(harness, 'create-character-modal') as unknown as {open: boolean}).open).toBe(true)

        setImageFile(harness, 'new-character-profile-image', imageFile())
        await flush()
        expect(query(harness, '[data-character-profile-cropper]').classList.contains('hidden')).toBe(false)

        ;(byId(harness, 'new-character-name') as unknown as {value: string}).value = 'Cass'
        onFetch(
            harness,
            'POST',
            '/api/characters',
            jsonResponse({character: {id: 'c3', name: 'Cass', profileImageUrl: 'https://media.test/c.png'}}),
        )
        onFetch(harness, 'POST', '/api/characters/order', jsonResponse({ok: true}))
        dispatch(harness, byId(harness, 'create-character-form'), 'submit')
        await flush()
        expect(bodyOf(harness, 'POST', '/api/characters')).toEqual({
            name: 'Cass',
            folderId: null,
            profileImageData: 'data:image/png;base64,crop',
        })
        expect(bodyOf(harness, 'POST', '/api/characters/order')).toEqual({characterIds: ['c1', 'c2', 'c3']})
        expect(toastTexts(harness)).toContain('Cass created.')
        expect(byId(harness, 'character-count').textContent).toBe('3 characters')
        runToasts(harness)
        expect(all(harness, '#toast-region > *').length).toBe(0)
    })

    it('creates a character inside a folder and persists placements', async () => {
        const harness = start()
        dispatch(harness, byId(harness, 'create-character-button'), 'click')
        setImageFile(harness, 'new-character-profile-image', imageFile())
        await flush()
        ;(byId(harness, 'new-character-name') as unknown as {value: string}).value = 'Dana'
        selectOption(harness, 'new-character-folder', 'f3')
        onFetch(
            harness,
            'POST',
            '/api/characters',
            jsonResponse({character: {id: 'c3', name: 'Dana', profileImageKey: 'k3', profileImageUrl: 'u'}}),
        )
        onFetch(harness, 'PUT', '/api/characters/folders/f3/placements', jsonResponse({ok: true}))
        onFetch(harness, 'POST', '/api/characters/order', jsonResponse({ok: true}))
        dispatch(harness, byId(harness, 'create-character-form'), 'submit')
        await flush()
        expect(bodyOf(harness, 'PUT', '/api/characters/folders/f3/placements')).toEqual({characterIds: ['c3']})
        expect(query(harness, '#selected-folder-panel h2').textContent).toBe('Gamma')
    })

    it('skips the placement and order writes when the studio is disposed during character creation', async () => {
        const harness = start()
        dispatch(harness, byId(harness, 'create-character-button'), 'click')
        setImageFile(harness, 'new-character-profile-image', imageFile())
        await flush()
        ;(byId(harness, 'new-character-name') as unknown as {value: string}).value = 'Dana'
        selectOption(harness, 'new-character-folder', 'f3')
        let resolveCreate: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'POST',
            '/api/characters',
            () =>
                new Promise((resolve) => {
                    resolveCreate = resolve
                }),
        )
        onFetch(harness, 'PUT', '/api/characters/folders/f3/placements', jsonResponse({ok: true}))
        onFetch(harness, 'POST', '/api/characters/order', jsonResponse({ok: true}))
        dispatch(harness, byId(harness, 'create-character-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        resolveCreate?.(jsonResponse({character: {id: 'c3', name: 'Dana', profileImageKey: 'k3', profileImageUrl: 'u'}}))
        await flush()

        const staleWrites = harness.fetchMock.mock.calls.filter(
            (entry) =>
                (entry[1]?.method === 'PUT' && String(entry[0]).startsWith('/api/characters/folders/f3/placements')) ||
                (entry[1]?.method === 'POST' && String(entry[0]).startsWith('/api/characters/order')),
        )
        expect(staleWrites).toEqual([])
    })

    it('skips the order write when the studio is disposed during the placement write', async () => {
        const harness = start()
        dispatch(harness, byId(harness, 'create-character-button'), 'click')
        setImageFile(harness, 'new-character-profile-image', imageFile())
        await flush()
        ;(byId(harness, 'new-character-name') as unknown as {value: string}).value = 'Dana'
        selectOption(harness, 'new-character-folder', 'f3')
        onFetch(
            harness,
            'POST',
            '/api/characters',
            jsonResponse({character: {id: 'c3', name: 'Dana', profileImageKey: 'k3', profileImageUrl: 'u'}}),
        )
        let resolvePlacement: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'PUT',
            '/api/characters/folders/f3/placements',
            () =>
                new Promise((resolve) => {
                    resolvePlacement = resolve
                }),
        )
        onFetch(harness, 'POST', '/api/characters/order', jsonResponse({ok: true}))
        dispatch(harness, byId(harness, 'create-character-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        resolvePlacement?.(jsonResponse({ok: true}))
        await flush()

        const staleWrites = harness.fetchMock.mock.calls.filter(
            (entry) => entry[1]?.method === 'POST' && String(entry[0]).startsWith('/api/characters/order'),
        )
        expect(staleWrites).toEqual([])
    })

    it('reports character create errors and profile image problems', async () => {
        const harness = start()
        dispatch(harness, byId(harness, 'create-character-button'), 'click')

        setImageFile(harness, 'new-character-profile-image', new File(['x'], 'notes.txt', {type: 'text/plain'}))
        await flush()
        expect(toastTexts(harness)).toContain('Choose an image file.')

        setImageFile(harness, 'new-character-profile-image', imageFile())
        await flush()
        cropperControls.available = false
        setImageFile(harness, 'new-character-profile-image', imageFile())
        await flush()
        expect(toastTexts(harness)).toContain('Profile image editor could not load. Refresh and try again.')

        // submitting with a file but no cropper stops before the api call
        ;(byId(harness, 'new-character-name') as unknown as {value: string}).value = 'Ghost'
        dispatch(harness, byId(harness, 'create-character-form'), 'submit')
        await flush()
        expect(toastTexts(harness)).toContain('Choose a profile image first.')
        expect(harness.fetchMock).not.toHaveBeenCalled()

        cropperControls.available = true
        setImageFile(harness, 'new-character-profile-image', imageFile())
        await flush()
        ;(byId(harness, 'new-character-name') as unknown as {value: string}).value = 'Dup'
        onFetch(harness, 'POST', '/api/characters', jsonResponse({error: 'Name taken.'}, {ok: false, status: 409}))
        dispatch(harness, byId(harness, 'create-character-form'), 'submit')
        await flush()
        expect(toastTexts(harness)).toContain('Name taken.')
    })

    it('ignores a profile selection without a file', async () => {
        const harness = start()
        setImageFile(harness, 'new-character-profile-image', null)
        setImageFile(harness, 'edit-folder-image', null)
        setImageFile(harness, 'new-folder-image', null)
        await flush()
        expect(toastTexts(harness)).toEqual([])
    })

    it('creates a folder with an optional cropped image', async () => {
        const harness = start()
        dispatch(harness, byId(harness, 'create-folder-button'), 'click')
        ;(byId(harness, 'new-folder-name') as unknown as {value: string}).value = 'Delta'
        setImageFile(harness, 'new-folder-image', imageFile())
        await flush()
        expect(query(harness, '[data-new-folder-image-cropper]').classList.contains('hidden')).toBe(false)

        onFetch(harness, 'POST', '/api/characters/folders', jsonResponse({folder: {id: 'f4', name: 'Delta', folderImageUrl: null}}))
        onFetch(harness, 'POST', '/api/characters/folders/tree', jsonResponse({ok: true}))
        dispatch(harness, byId(harness, 'create-folder-form'), 'submit')
        await flush()
        expect(bodyOf(harness, 'POST', '/api/characters/folders')).toEqual({
            name: 'Delta',
            parentFolderId: 'f1',
            folderImageData: 'data:image/png;base64,crop',
        })
        expect(toastTexts(harness)).toContain('Folder created.')
        expect(query(harness, '#selected-folder-panel h2').textContent).toBe('Delta')
    })

    it('cancels the new folder image crop and reports load errors', async () => {
        const harness = start()
        dispatch(harness, byId(harness, 'create-folder-button'), 'click')
        setImageFile(harness, 'new-folder-image', imageFile())
        await flush()
        dispatch(harness, query(harness, '[data-cancel-new-folder-image-crop]'), 'click')
        expect(query(harness, '[data-new-folder-image-cropper]').classList.contains('hidden')).toBe(true)

        cropperControls.available = false
        setImageFile(harness, 'new-folder-image', imageFile())
        await flush()
        expect(toastTexts(harness)).toContain('Folder image editor could not load. Refresh and try again.')

        onFetch(harness, 'POST', '/api/characters/folders', jsonResponse({error: 'Nope.'}, {ok: false, status: 500}))
        ;(byId(harness, 'new-folder-name') as unknown as {value: string}).value = 'Fail'
        dispatch(harness, byId(harness, 'create-folder-form'), 'submit')
        await flush()
        expect(toastTexts(harness)).toContain('Nope.')
    })

    it('skips the folder tree write when the studio is disposed during folder creation', async () => {
        const harness = start()
        dispatch(harness, byId(harness, 'create-folder-button'), 'click')
        ;(byId(harness, 'new-folder-name') as unknown as {value: string}).value = 'Delta'
        let resolveCreate: ((value: unknown) => void) | undefined
        onFetch(
            harness,
            'POST',
            '/api/characters/folders',
            () =>
                new Promise((resolve) => {
                    resolveCreate = resolve
                }),
        )
        onFetch(harness, 'POST', '/api/characters/folders/tree', jsonResponse({ok: true}))
        dispatch(harness, byId(harness, 'create-folder-form'), 'submit')
        await flush()

        dispose?.()
        dispose = null
        resolveCreate?.(jsonResponse({folder: {id: 'f4', name: 'Delta', parentFolderId: null, sortOrder: 3}}))
        await flush()

        const staleWrites = harness.fetchMock.mock.calls.filter(
            (entry) => entry[1]?.method === 'POST' && String(entry[0]).startsWith('/api/characters/folders/tree'),
        )
        expect(staleWrites).toEqual([])
    })

    it('renames a folder through the edit modal', async () => {
        const harness = start()
        dispatch(harness, query(harness, '[data-edit-folder]'), 'click')
        const modal = byId(harness, 'edit-folder-modal') as unknown as {open: boolean}
        expect(modal.open).toBe(true)
        expect((byId(harness, 'edit-folder-name') as unknown as {value: string}).value).toBe('Alpha')
        expect(query(harness, '[data-edit-folder-current-image-frame]').classList.contains('hidden')).toBe(false)

        ;(byId(harness, 'edit-folder-name') as unknown as {value: string}).value = ' Alpha Prime '
        onFetch(harness, 'PATCH', '/api/characters/folders/f1', jsonResponse({folder: {name: 'Alpha Prime', sortOrder: 0}}))
        dispatch(harness, byId(harness, 'edit-folder-form'), 'submit')
        await flush()
        expect(bodyOf(harness, 'PATCH', '/api/characters/folders/f1')).toEqual({name: 'Alpha Prime'})
        expect(toastTexts(harness)).toContain('Folder updated.')
        expect(modal.open).toBe(false)
        expect(folderArticle(harness, 'f1').textContent).toContain('Alpha Prime')
    })

    it('removes the folder image from the edit modal', async () => {
        const harness = start()
        dispatch(harness, query(harness, '[data-edit-folder]'), 'click')
        const removeButton = query(harness, '[data-remove-edit-folder-image]') as HTMLButtonElement
        expect(removeButton.disabled).toBe(false)
        dispatch(harness, removeButton, 'click')
        expect(query(harness, '[data-edit-folder-current-image-frame]').classList.contains('hidden')).toBe(true)

        onFetch(harness, 'PATCH', '/api/characters/folders/f1', jsonResponse({folder: {name: 'Alpha', sortOrder: 0}}))
        onFetch(harness, 'DELETE', '/api/characters/folders/f1/image', jsonResponse({ok: true}))
        dispatch(harness, byId(harness, 'edit-folder-form'), 'submit')
        await flush()
        expect(harness.fetchMock).toHaveBeenCalledWith('/api/characters/folders/f1/image', {
            method: 'DELETE',
            headers: {'x-csrf-token': 'token-1'},
        })
        expect(toastTexts(harness)).toContain('Folder updated.')
    })

    it('uploads a cropped edit image through the upload center', async () => {
        const harness = start()
        harness.window.myocUploadCenter = {track: vi.fn()}
        dispatch(harness, query(harness, '[data-edit-folder]'), 'click')
        setImageFile(harness, 'edit-folder-image', imageFile())
        await flush()
        expect(query(harness, '[data-edit-folder-image-cropper]').classList.contains('hidden')).toBe(false)

        onFetch(harness, 'PATCH', '/api/characters/folders/f1', jsonResponse({folder: {name: 'Alpha', sortOrder: 0}}))
        onFetch(harness, 'POST', '/api/image-uploads', jsonResponse({job: {id: 'j1', state: 'queued'}, statusUrl: '/api/image-uploads/j1'}))
        dispatch(harness, byId(harness, 'edit-folder-form'), 'submit')
        await flush()
        const uploadCall = harness.fetchMock.mock.calls.find((entry) => String(entry[0]) === '/api/image-uploads')
        expect(uploadCall).toBeDefined()
        expect(uploadCall?.[1].body).toBeInstanceOf(FormData)
        expect(harness.window.myocUploadCenter.track).toHaveBeenCalled()
        expect(toastTexts(harness)).toContain('Folder updated.')

        const trackCall = required(harness.window.myocUploadCenter.track.mock.calls[0], 'track call')
        expect(trackCall[0]).toEqual({job: {id: 'j1', state: 'queued'}, statusUrl: '/api/image-uploads/j1'})
        const trackOptions = trackCall[1] as {
            onFailed: (error: {message?: string}) => void
            onReady: (result: Record<string, string>) => void
        }
        trackOptions.onReady({key: 'new-key', url: 'https://media.test/new.png'})
        expect(folderArticle(harness, 'f1').querySelector('img')?.getAttribute('src')).toBe('https://media.test/new.png')
        expect(toastTexts(harness)).toContain('Folder image updated.')
        trackOptions.onFailed({message: 'Upload died.'})
        expect(toastTexts(harness)).toContain('Upload died.')
        trackOptions.onFailed({})
        expect(toastTexts(harness)).toContain('Folder image could not be processed.')

        trackOptions.onReady({})
        expect(folderArticle(harness, 'f1').querySelector('img')).toBeNull()
    })

    it('reports a failed folder image removal', async () => {
        const harness = start()
        dispatch(harness, query(harness, '[data-edit-folder]'), 'click')
        dispatch(harness, query(harness, '[data-remove-edit-folder-image]'), 'click')
        onFetch(harness, 'PATCH', '/api/characters/folders/f1', jsonResponse({folder: {name: 'Alpha', sortOrder: 0}}))
        onFetch(harness, 'DELETE', '/api/characters/folders/f1/image', jsonResponse({error: 'Image locked.'}, {ok: false, status: 423}))
        dispatch(harness, byId(harness, 'edit-folder-form'), 'submit')
        await flush()
        expect(toastTexts(harness)).toContain('Image locked.')
    })

    it('rolls back a failed add-selected request', async () => {
        const harness = start()
        const checkboxes = all(harness, '[data-folder-character-checkbox]')
        const firstCheckbox = required(checkboxes[0], 'first checkbox') as HTMLInputElement
        firstCheckbox.checked = true
        dispatch(harness, firstCheckbox, 'change')
        onFetch(harness, 'PUT', '/api/characters/folders/f1/placements', jsonResponse({error: 'Add down.'}, {ok: false, status: 500}))
        dispatch(harness, query(harness, '[data-add-selected-characters-to-folder]'), 'click')
        await flush()
        expect(toastTexts(harness)).toContain('Add down.')
        expect(harness.document.querySelector('[data-placement-character-id="c1"]')).toBeNull()
    })

    it('reports edit image failures', async () => {
        const harness = start()
        dispatch(harness, query(harness, '[data-edit-folder]'), 'click')

        setImageFile(harness, 'edit-folder-image', new File(['x'], 'notes.txt', {type: 'text/plain'}))
        await flush()
        expect(toastTexts(harness)).toContain('Choose an image file.')

        setImageFile(harness, 'edit-folder-image', imageFile())
        await flush()
        dispatch(harness, query(harness, '[data-cancel-edit-folder-image-crop]'), 'click')
        expect(query(harness, '[data-edit-folder-image-cropper]').classList.contains('hidden')).toBe(true)

        onFetch(harness, 'PATCH', '/api/characters/folders/f1', jsonResponse({error: 'Locked.'}, {ok: false, status: 423}))
        dispatch(harness, byId(harness, 'edit-folder-form'), 'submit')
        await flush()
        expect(toastTexts(harness)).toContain('Locked.')
    })

    it('renders special characters in folder names', async () => {
        const harness = start()
        dispatch(harness, query(harness, '[data-edit-folder]'), 'click')
        ;(byId(harness, 'edit-folder-name') as unknown as {value: string}).value = 'R&D <i>'
        onFetch(harness, 'PATCH', '/api/characters/folders/f1', jsonResponse({folder: {name: 'R&D <i>', sortOrder: 0}}))
        dispatch(harness, byId(harness, 'edit-folder-form'), 'submit')
        await flush()
        expect(folderArticle(harness, 'f1').textContent).toContain('R&D <i>')
    })

    it('reports a generic error when an API response is not readable', async () => {
        const harness = start()
        dispatch(harness, query(harness, '[data-edit-folder]'), 'click')
        onFetch(harness, 'PATCH', '/api/characters/folders/f1', {
            json: async () => {
                throw new Error('bad json')
            },
            ok: false,
            status: 502,
        })
        dispatch(harness, byId(harness, 'edit-folder-form'), 'submit')
        await flush()
        expect(toastTexts(harness)).toContain('Request failed')
    })

    it('reports an unreadable folder image upload response', async () => {
        const harness = start()
        dispatch(harness, query(harness, '[data-edit-folder]'), 'click')
        setImageFile(harness, 'edit-folder-image', imageFile())
        await flush()
        onFetch(harness, 'PATCH', '/api/characters/folders/f1', jsonResponse({folder: {name: 'Alpha', sortOrder: 0}}))
        onFetch(harness, 'POST', '/api/image-uploads', {
            json: async () => {
                throw new Error('bad json')
            },
            ok: false,
            status: 502,
        })
        dispatch(harness, byId(harness, 'edit-folder-form'), 'submit')
        await flush()
        expect(toastTexts(harness)).toContain('Folder image could not be saved.')
    })

    it('reports when the folder image canvas cannot produce a blob', async () => {
        const harness = start()
        dispatch(harness, query(harness, '[data-edit-folder]'), 'click')
        setImageFile(harness, 'edit-folder-image', imageFile())
        await flush()
        cropperControls.cropBlob = false
        onFetch(harness, 'PATCH', '/api/characters/folders/f1', jsonResponse({folder: {name: 'Alpha', sortOrder: 0}}))
        dispatch(harness, byId(harness, 'edit-folder-form'), 'submit')
        await flush()
        expect(toastTexts(harness)).toContain('Could not prepare folder image.')
    })

    it('reports an unreadable folder image removal response', async () => {
        const harness = start()
        dispatch(harness, query(harness, '[data-edit-folder]'), 'click')
        dispatch(harness, query(harness, '[data-remove-edit-folder-image]'), 'click')
        onFetch(harness, 'PATCH', '/api/characters/folders/f1', jsonResponse({folder: {name: 'Alpha', sortOrder: 0}}))
        onFetch(harness, 'DELETE', '/api/characters/folders/f1/image', {
            json: async () => {
                throw new Error('bad json')
            },
            ok: false,
            status: 502,
        })
        dispatch(harness, byId(harness, 'edit-folder-form'), 'submit')
        await flush()
        expect(toastTexts(harness)).toContain('Folder image could not be removed.')
    })

    it('nests a folder via drag and drop and persists the tree', async () => {
        const harness = start()
        const gamma = folderArticle(harness, 'f3')
        dispatch(harness, required(gamma.querySelector('[data-drag-handle]'), 'gamma handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })

        const alphaRow = required(folderArticle(harness, 'f1').querySelector('[data-folder-drop-target]'), 'alpha row') as HTMLElement
        giveRect(alphaRow, {height: 40})
        onFetch(harness, 'POST', '/api/characters/folders/tree', jsonResponse({ok: true}))
        dispatch(harness, alphaRow, 'drop', {clientY: 20})
        await flush()
        expect(bodyOf(harness, 'POST', '/api/characters/folders/tree')).toEqual({
            items: [
                {
                    type: 'folder',
                    id: 'f1',
                    children: [
                        {type: 'folder', id: 'f2', children: []},
                        {type: 'folder', id: 'f3', children: []},
                    ],
                },
            ],
        })
        expect(toastTexts(harness)).toContain('Folder nested.')
    })

    it('shows and clears the drop marker while dragging a folder', async () => {
        const harness = start()
        dispatch(harness, byId(harness, 'folder-tree-root'), 'dragover', {clientY: 0})
        const gamma = folderArticle(harness, 'f3')
        dispatch(harness, required(gamma.querySelector('[data-drag-handle]'), 'gamma handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        const alphaRow = required(folderArticle(harness, 'f1').querySelector('[data-folder-drop-target]'), 'alpha row') as HTMLElement
        giveRect(alphaRow, {height: 40})
        const rootDropzone = required(harness.document.querySelector('[data-parent-folder-id="root"]'), 'root dropzone')
        rootDropzone.insertBefore(harness.document.createElement('div'), folderArticle(harness, 'f3'))
        dispatch(harness, alphaRow, 'dragover', {clientY: 20})
        expect(alphaRow.classList.contains('drag-over')).toBe(true)
        dispatch(harness, alphaRow, 'dragover', {clientY: 20})
        dispatch(harness, alphaRow, 'dragover', {clientY: 39})
        const betaDropzone = required(harness.document.querySelector('[data-parent-folder-id="f2"]'), 'empty dropzone')
        dispatch(harness, betaDropzone, 'dragover', {clientY: 5})
        expect((required(harness.document.querySelector('.folder-drop-marker'), 'drop marker') as HTMLElement).style.top).toBe('8px')
        dispatch(harness, query(harness, '[data-folder-dropzone]'), 'dragover', {clientY: 1000})
        dispatch(harness, query(harness, '[data-folder-dropzone]'), 'dragover', {clientY: 1000})
        expect(all(harness, '.folder-drop-marker').length).toBe(1)
        dispatch(harness, byId(harness, 'profile-character-list'), 'dragover', {clientY: 0})
        expect(harness.document.querySelector('.folder-drop-marker')).toBeNull()
        dispatch(harness, query(harness, '[data-folder-dropzone]'), 'dragover', {clientY: 0})
        dispatch(harness, document, 'dragend')
        expect(harness.document.querySelector('.folder-drop-marker')).toBeNull()
        expect(alphaRow.classList.contains('drag-over')).toBe(false)
    })

    it('rejects nesting a folder inside itself', async () => {
        const harness = start()
        const alpha = folderArticle(harness, 'f1')
        dispatch(harness, required(alpha.querySelector('[data-drag-handle]'), 'alpha handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        const alphaRow = required(alpha.querySelector('[data-folder-drop-target]'), 'alpha row') as HTMLElement
        giveRect(alphaRow, {height: 40})
        dispatch(harness, alphaRow, 'drop', {clientY: 20})
        await flush()
        expect(toastTexts(harness)).toContain('A folder cannot be moved inside itself.')
        expect(harness.fetchMock).not.toHaveBeenCalled()
    })

    it('reorders folders at the root dropzone', async () => {
        const harness = start()
        const gamma = folderArticle(harness, 'f3')
        dispatch(harness, required(gamma.querySelector('[data-drag-handle]'), 'gamma handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        const rootDropzone = required(harness.document.querySelector('[data-parent-folder-id="root"]'), 'root dropzone')
        onFetch(harness, 'POST', '/api/characters/folders/tree', jsonResponse({ok: true}))
        dispatch(harness, rootDropzone, 'drop', {clientY: -1})
        await flush()
        expect(bodyOf(harness, 'POST', '/api/characters/folders/tree')).toEqual({
            items: [
                {type: 'folder', id: 'f3', children: []},
                {type: 'folder', id: 'f1', children: [{type: 'folder', id: 'f2', children: []}]},
            ],
        })
        expect(toastTexts(harness)).toContain('Folder order saved.')
    })

    it('moves a nested folder to the end of the root dropzone', async () => {
        const harness = start()
        const beta = folderArticle(harness, 'f2')
        dispatch(harness, required(beta.querySelector('[data-drag-handle]'), 'beta handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        const rootDropzone = required(harness.document.querySelector('[data-parent-folder-id="root"]'), 'root dropzone')
        giveRect(folderArticle(harness, 'f3'), {top: 100, height: 40, bottom: 140})
        dispatch(harness, rootDropzone, 'dragover', {clientY: 1000})
        const marker = required(harness.document.querySelector('.folder-drop-marker'), 'drop marker') as HTMLElement
        expect(marker.style.top).toBe('140px')
        onFetch(harness, 'POST', '/api/characters/folders/tree', jsonResponse({ok: true}))
        dispatch(harness, rootDropzone, 'drop', {clientY: 1000})
        await flush()
        expect(bodyOf(harness, 'POST', '/api/characters/folders/tree')).toEqual({
            items: [
                {type: 'folder', id: 'f1', children: []},
                {type: 'folder', id: 'f3', children: []},
                {type: 'folder', id: 'f2', children: []},
            ],
        })
        expect(toastTexts(harness)).toContain('Folder order saved.')
    })

    it('rolls back a failed folder reorder', async () => {
        const harness = start()
        const gamma = folderArticle(harness, 'f3')
        dispatch(harness, required(gamma.querySelector('[data-drag-handle]'), 'gamma handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        const rootDropzone = required(harness.document.querySelector('[data-parent-folder-id="root"]'), 'root dropzone')
        onFetch(harness, 'POST', '/api/characters/folders/tree', jsonResponse({error: 'Tree down.'}, {ok: false, status: 500}))
        dispatch(harness, rootDropzone, 'drop', {clientY: -1})
        await flush()
        expect(toastTexts(harness)).toContain('Tree down.')
        expect(required(all(harness, '#folder-tree-root [data-folder-sort-item]')[0], 'first folder').getAttribute('data-folder-id')).toBe(
            'f1',
        )
    })

    it('cancels a folder pointer drag that ends outside a dropzone', async () => {
        const harness = start()
        const gammaHandle = required(folderArticle(harness, 'f3').querySelector('[data-drag-handle]'), 'gamma handle')
        dispatch(harness, gammaHandle, 'pointerdown', {pointerType: 'touch', button: 0, pointerId: 6, clientX: 100, clientY: 400})
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 6, clientX: 100, clientY: 440})
        expect(harness.document.querySelector('.management-drag-ghost')).not.toBeNull()
        harness.document.elementFromPoint = vi.fn(() => byId(harness, 'toast-region'))
        dispatch(harness, harness.window, 'pointerup', {pointerId: 6, clientX: 100, clientY: 440})
        await flush()
        expect(harness.document.querySelector('.management-drag-ghost')).toBeNull()
        expect(harness.fetchMock).not.toHaveBeenCalled()
    })

    it('keeps a folder drop that targets its own slot', async () => {
        const harness = start()
        const beta = folderArticle(harness, 'f2')
        dispatch(harness, required(beta.querySelector('[data-drag-handle]'), 'beta handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        const dropzone = required(folderArticle(harness, 'f1').querySelector('[data-folder-dropzone]'), 'f1 dropzone')
        giveRect(dropzone as HTMLElement, {height: 100})
        dispatch(harness, dropzone, 'drop', {clientY: 0})
        await flush()
        expect(harness.fetchMock).not.toHaveBeenCalled()
    })

    it('reorders profile characters with drag and drop', async () => {
        const harness = start()
        dispatch(harness, required(profileCard(harness, 'c1').querySelector('[data-drag-handle]'), 'c1 handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        dispatch(harness, byId(harness, 'profile-character-list'), 'dragover', {clientY: 0})
        onFetch(harness, 'POST', '/api/characters/order', jsonResponse({ok: true}))
        dispatch(harness, byId(harness, 'profile-character-list'), 'drop', {clientY: 0})
        await flush()
        expect(bodyOf(harness, 'POST', '/api/characters/order')).toEqual({characterIds: ['c2', 'c1']})
        expect(toastTexts(harness)).toContain('Profile order saved.')
    })

    it('rolls back a failed profile reorder', async () => {
        const harness = start()
        dispatch(harness, required(profileCard(harness, 'c1').querySelector('[data-drag-handle]'), 'c1 handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        onFetch(harness, 'POST', '/api/characters/order', jsonResponse({error: 'Order down.'}, {ok: false, status: 500}))
        dispatch(harness, byId(harness, 'profile-character-list'), 'drop', {clientY: 0})
        await flush()
        expect(toastTexts(harness)).toContain('Order down.')
        expect(
            required(all(harness, '[data-profile-character-id]')[0], 'first profile card').getAttribute('data-profile-character-id'),
        ).toBe('c1')
    })

    it('adds a character to the selected folder by dropping it', async () => {
        const harness = start()
        dispatch(harness, required(profileCard(harness, 'c1').querySelector('[data-drag-handle]'), 'c1 handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        const placementDropzone = query(harness, '[data-placement-dropzone]')
        giveRect(query(harness, '[data-placement-character-id="c2"]'), {height: 40})
        dispatch(harness, placementDropzone, 'dragover', {clientY: 5})
        expect(placementDropzone.classList.contains('drag-over')).toBe(true)
        expect(all(harness, '.character-drop-marker').length).toBe(1)
        dispatch(harness, placementDropzone, 'dragover', {clientY: 5})
        dispatch(harness, byId(harness, 'folder-tree-root'), 'dragover', {clientY: 0})
        expect(harness.document.querySelector('.character-drop-marker')).toBeNull()
        dispatch(harness, placementDropzone, 'dragover', {clientY: 100})
        onFetch(harness, 'PUT', '/api/characters/folders/f1/placements', jsonResponse({ok: true}))
        dispatch(harness, placementDropzone, 'drop', {clientY: 100})
        await flush()
        expect(bodyOf(harness, 'PUT', '/api/characters/folders/f1/placements')).toEqual({characterIds: ['c2', 'c1']})
        expect(toastTexts(harness)).toContain('Character added to folder.')
    })

    it('rolls back a failed folder placement drop', async () => {
        const harness = start()
        dispatch(harness, required(profileCard(harness, 'c1').querySelector('[data-drag-handle]'), 'c1 handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        onFetch(harness, 'PUT', '/api/characters/folders/f1/placements', jsonResponse({error: 'Placement down.'}, {ok: false, status: 500}))
        dispatch(harness, query(harness, '[data-placement-dropzone]'), 'drop', {clientY: 0})
        await flush()
        expect(toastTexts(harness)).toContain('Placement down.')
        expect(harness.document.querySelector('[data-placement-character-id="c1"]')).toBeNull()
    })

    it('reorders a placement within its folder and rolls back failures upward', async () => {
        const harness = start()
        // place c1 as well so both characters are in the folder
        dispatch(harness, required(profileCard(harness, 'c1').querySelector('[data-drag-handle]'), 'c1 handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        onFetch(harness, 'PUT', '/api/characters/folders/f1/placements', jsonResponse({ok: true}))
        dispatch(harness, query(harness, '[data-placement-dropzone]'), 'drop', {clientY: 0})
        await flush()

        const placement = query(harness, '[data-placement-character-id="c1"]')
        dispatch(harness, required(placement.querySelector('[data-drag-handle]'), 'placement handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        dispatch(harness, query(harness, '[data-placement-dropzone]'), 'drop', {clientY: 0})
        await flush()
        expect(toastTexts(harness)).toContain('Folder order saved.')
    })

    it('ignores drags that start outside a card and drops without a target', async () => {
        const harness = start()
        dispatch(harness, byId(harness, 'folder-tree-root'), 'dragstart', {dataTransfer: {effectAllowed: ''}})
        expect(harness.document.querySelector('[aria-grabbed="true"]')).toBeNull()
        dispatch(harness, byId(harness, 'folder-tree-root'), 'drop', {clientY: 0})
        await flush()
        expect(harness.fetchMock).not.toHaveBeenCalled()
    })

    it('clears dropzone highlights on dragleave', () => {
        const harness = start()
        dispatch(harness, required(profileCard(harness, 'c1').querySelector('[data-drag-handle]'), 'c1 handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        const dropzone = byId(harness, 'profile-character-list')
        dispatch(harness, dropzone, 'dragover', {clientY: 0})
        expect(dropzone.classList.contains('drag-over')).toBe(true)
        dispatch(harness, dropzone, 'dragleave', {relatedTarget: profileCard(harness, 'c2')})
        expect(dropzone.classList.contains('drag-over')).toBe(true)
        dispatch(harness, byId(harness, 'toast-region'), 'dragleave', {relatedTarget: null})
        dispatch(harness, dropzone, 'dragleave', {relatedTarget: byId(harness, 'toast-region')})
        expect(dropzone.classList.contains('drag-over')).toBe(false)
    })

    it('supports touch pointer dragging of characters', async () => {
        const harness = start()
        harness.window.innerHeight = 800
        const handle = required(profileCard(harness, 'c1').querySelector('[data-drag-handle]'), 'c1 handle')
        dispatch(harness, handle, 'pointerdown', {pointerType: 'touch', button: 0, pointerId: 7, clientX: 100, clientY: 100})
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 7, clientX: 120, clientY: 130})
        expect(harness.document.querySelector('.management-drag-ghost')).not.toBeNull()
        expect(harness.document.body.classList.contains('management-is-dragging')).toBe(true)
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 7, clientX: 120, clientY: 5})
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 7, clientX: 120, clientY: 795})
        expect(harness.window.scrollBy).toHaveBeenCalledTimes(2)

        harness.document.elementFromPoint = vi.fn(() => byId(harness, 'profile-character-list'))
        onFetch(harness, 'POST', '/api/characters/order', jsonResponse({ok: true}))
        dispatch(harness, harness.window, 'pointerup', {pointerId: 7, clientX: 120, clientY: 130})
        await flush()
        expect(bodyOf(harness, 'POST', '/api/characters/order')).toEqual({characterIds: ['c2', 'c1']})
        expect(harness.document.querySelector('.management-drag-ghost')).toBeNull()
    })

    it('nests folders and reorders placements through touch pointer drags', async () => {
        const harness = start()
        const gammaHandle = required(folderArticle(harness, 'f3').querySelector('[data-drag-handle]'), 'gamma handle')
        dispatch(harness, gammaHandle, 'pointerdown', {pointerType: 'touch', button: 0, pointerId: 4, clientX: 100, clientY: 400})
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 4, clientX: 100, clientY: 440})
        const alphaRow = required(folderArticle(harness, 'f1').querySelector('[data-folder-drop-target]'), 'alpha row') as HTMLElement
        giveRect(alphaRow, {top: 400, height: 40})
        harness.document.elementFromPoint = vi.fn(() => alphaRow)
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 4, clientX: 100, clientY: 420})
        expect(alphaRow.classList.contains('drag-over')).toBe(true)
        onFetch(harness, 'POST', '/api/characters/folders/tree', jsonResponse({ok: true}))
        dispatch(harness, harness.window, 'pointerup', {pointerId: 4, clientX: 100, clientY: 420})
        await flush()
        expect(toastTexts(harness)).toContain('Folder nested.')

        dispatch(harness, required(folderArticle(harness, 'f1').querySelector('[data-select-folder]'), 'select f1'), 'click')
        const placementHandle = required(
            query(harness, '[data-placement-character-id="c2"]').querySelector('[data-drag-handle]'),
            'placement handle',
        )
        dispatch(harness, placementHandle, 'pointerdown', {pointerType: 'touch', button: 0, pointerId: 5, clientX: 50, clientY: 50})
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 5, clientX: 50, clientY: 90})
        harness.document.elementFromPoint = vi.fn(() => null)
        dispatch(harness, harness.window, 'pointerup', {pointerId: 5, clientX: 50, clientY: 90})
        await flush()
        expect(harness.document.querySelector('.management-drag-ghost')).toBeNull()
    })

    it('ignores pointer drags on handles outside a card', () => {
        const harness = start()
        const stray = harness.document.createElement('span')
        stray.setAttribute('data-drag-handle', '')
        byId(harness, 'toast-region').appendChild(stray)
        dispatch(harness, stray, 'pointerdown', {pointerType: 'touch', button: 0, pointerId: 9, clientX: 0, clientY: 0})
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 9, clientX: 100, clientY: 100})
        expect(harness.document.querySelector('.management-drag-ghost')).toBeNull()
    })

    it('cancels touch pointer drags', () => {
        const harness = start()
        const handle = required(profileCard(harness, 'c1').querySelector('[data-drag-handle]'), 'c1 handle')
        dispatch(harness, handle, 'pointerdown', {pointerType: 'touch', button: 0, pointerId: 7, clientX: 100, clientY: 100})
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 7, clientX: 120, clientY: 130})
        expect(harness.document.querySelector('.management-drag-ghost')).not.toBeNull()
        dispatch(harness, harness.window, 'pointercancel', {pointerId: 7})
        expect(harness.document.querySelector('.management-drag-ghost')).toBeNull()
        expect(harness.fetchMock).not.toHaveBeenCalled()
    })

    it('ignores pointer drags for other pointers and mouse buttons', () => {
        const harness = start()
        const handle = required(profileCard(harness, 'c1').querySelector('[data-drag-handle]'), 'c1 handle')
        dispatch(harness, handle, 'pointerdown', {pointerType: 'mouse', button: 0, pointerId: 7, clientX: 100, clientY: 100})
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'mouse', pointerId: 7, clientX: 200, clientY: 200})
        expect(harness.document.querySelector('.management-drag-ghost')).toBeNull()

        dispatch(harness, handle, 'pointerdown', {pointerType: 'touch', button: 2, pointerId: 8, clientX: 100, clientY: 100})
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 8, clientX: 200, clientY: 200})
        expect(harness.document.querySelector('.management-drag-ghost')).toBeNull()
    })

    it('stops dragging when a pointer release happens before the drag threshold', () => {
        const harness = start()
        const handle = required(profileCard(harness, 'c1').querySelector('[data-drag-handle]'), 'c1 handle')
        dispatch(harness, handle, 'pointerdown', {pointerType: 'touch', button: 0, pointerId: 7, clientX: 100, clientY: 100})
        dispatch(harness, harness.window, 'pointerup', {pointerId: 7, clientX: 101, clientY: 101})
        expect(harness.fetchMock).not.toHaveBeenCalled()
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 7, clientX: 300, clientY: 300})
        expect(harness.document.querySelector('.management-drag-ghost')).toBeNull()
    })

    it('closes modals from the cancel buttons and resets forms', async () => {
        const harness = start()
        dispatch(harness, byId(harness, 'create-character-button'), 'click')
        ;(byId(harness, 'new-character-name') as unknown as {value: string}).value = 'Ghost'
        dispatch(harness, query(harness, '[data-close-create-character-modal]'), 'click')
        expect((byId(harness, 'create-character-modal') as unknown as {open: boolean}).open).toBe(false)
        await flush()
        expect((byId(harness, 'new-character-name') as unknown as {value: string}).value).toBe('')

        dispatch(harness, byId(harness, 'create-folder-button'), 'click')
        dispatch(harness, query(harness, '[data-close-create-folder-modal]'), 'click')
        expect((byId(harness, 'create-folder-modal') as unknown as {open: boolean}).open).toBe(false)
    })

    it('drops folder placement attempts on non-folder drags and disposes cleanly', async () => {
        const harness = start()
        // folder drop logic ignores character drags
        dispatch(harness, required(profileCard(harness, 'c1').querySelector('[data-drag-handle]'), 'c1 handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        const alphaRow = required(folderArticle(harness, 'f1').querySelector('[data-folder-drop-target]'), 'alpha row') as HTMLElement
        giveRect(alphaRow, {height: 40})
        dispatch(harness, alphaRow, 'drop', {clientY: 20})
        await flush()
        expect(harness.fetchMock).not.toHaveBeenCalled()

        // an open profile cropper is destroyed and its object url revoked on dispose
        dispatch(harness, byId(harness, 'create-character-button'), 'click')
        setImageFile(harness, 'new-character-profile-image', imageFile())
        await flush()
        setImageFile(harness, 'new-character-profile-image', imageFile())
        await flush()

        dispose?.()
        dispose = null
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:crop-source')
        dispatch(harness, required(folderArticle(harness, 'f2').querySelector('[data-select-folder]'), 'select f2'), 'click')
        expect(query(harness, '#selected-folder-panel h2').textContent).toBe('Alpha')
    })

    it('hides the selected panel when no folders exist', () => {
        const harness = start({...initialData, folders: [], placements: []})
        expect(query(harness, '#selected-folder-panel').textContent).toContain('Create a folder, then add characters')
        expect(byId(harness, 'folder-count').textContent).toBe('0 folders')
    })
})

describe('drag saves after disposal', () => {
    function deferred(method: string, url: string, harness: Harness): (response: unknown) => void {
        let settle: ((response: unknown) => void) | undefined
        onFetch(
            harness,
            method,
            url,
            () =>
                new Promise((resolve) => {
                    settle = resolve
                }),
        )
        return (response: unknown) => settle?.(response)
    }

    it('ignores a folder nesting save that completes after disposal', async () => {
        const harness = start()
        const gammaHandle = required(folderArticle(harness, 'f3').querySelector('[data-drag-handle]'), 'gamma handle')
        dispatch(harness, gammaHandle, 'pointerdown', {pointerType: 'touch', button: 0, pointerId: 4, clientX: 100, clientY: 400})
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 4, clientX: 100, clientY: 440})
        const alphaRow = required(folderArticle(harness, 'f1').querySelector('[data-folder-drop-target]'), 'alpha row') as HTMLElement
        giveRect(alphaRow, {top: 400, height: 40})
        harness.document.elementFromPoint = vi.fn(() => alphaRow)
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 4, clientX: 100, clientY: 420})
        const settle = deferred('POST', '/api/characters/folders/tree', harness)
        dispatch(harness, harness.window, 'pointerup', {pointerId: 4, clientX: 100, clientY: 420})
        await flush()
        const before = toastTexts(harness)

        dispose?.()
        dispose = null
        settle(jsonResponse({ok: true}))
        await flush()

        expect(toastTexts(harness)).toEqual(before)
    })

    it('ignores a folder nesting failure after disposal', async () => {
        const harness = start()
        const gammaHandle = required(folderArticle(harness, 'f3').querySelector('[data-drag-handle]'), 'gamma handle')
        dispatch(harness, gammaHandle, 'pointerdown', {pointerType: 'touch', button: 0, pointerId: 4, clientX: 100, clientY: 400})
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 4, clientX: 100, clientY: 440})
        const alphaRow = required(folderArticle(harness, 'f1').querySelector('[data-folder-drop-target]'), 'alpha row') as HTMLElement
        giveRect(alphaRow, {top: 400, height: 40})
        harness.document.elementFromPoint = vi.fn(() => alphaRow)
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 4, clientX: 100, clientY: 420})
        const settle = deferred('POST', '/api/characters/folders/tree', harness)
        dispatch(harness, harness.window, 'pointerup', {pointerId: 4, clientX: 100, clientY: 420})
        await flush()
        const before = toastTexts(harness)

        dispose?.()
        dispose = null
        settle(jsonResponse({error: 'Tree down.'}, {ok: false, status: 500}))
        await flush()

        expect(toastTexts(harness)).toEqual(before)
    })

    it('ignores a profile order save that completes after disposal', async () => {
        const harness = start()
        harness.window.innerHeight = 800
        const handle = required(profileCard(harness, 'c1').querySelector('[data-drag-handle]'), 'c1 handle')
        dispatch(harness, handle, 'pointerdown', {pointerType: 'touch', button: 0, pointerId: 7, clientX: 100, clientY: 100})
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 7, clientX: 120, clientY: 130})
        harness.document.elementFromPoint = vi.fn(() => byId(harness, 'profile-character-list'))
        const settle = deferred('POST', '/api/characters/order', harness)
        dispatch(harness, harness.window, 'pointerup', {pointerId: 7, clientX: 120, clientY: 130})
        await flush()
        const before = toastTexts(harness)

        dispose?.()
        dispose = null
        settle(jsonResponse({ok: true}))
        await flush()

        expect(toastTexts(harness)).toEqual(before)
    })

    it('ignores a profile order failure after disposal', async () => {
        const harness = start()
        harness.window.innerHeight = 800
        const handle = required(profileCard(harness, 'c1').querySelector('[data-drag-handle]'), 'c1 handle')
        dispatch(harness, handle, 'pointerdown', {pointerType: 'touch', button: 0, pointerId: 7, clientX: 100, clientY: 100})
        dispatch(harness, harness.window, 'pointermove', {pointerType: 'touch', pointerId: 7, clientX: 120, clientY: 130})
        harness.document.elementFromPoint = vi.fn(() => byId(harness, 'profile-character-list'))
        const settle = deferred('POST', '/api/characters/order', harness)
        dispatch(harness, harness.window, 'pointerup', {pointerId: 7, clientX: 120, clientY: 130})
        await flush()
        const before = toastTexts(harness)

        dispose?.()
        dispose = null
        settle(jsonResponse({error: 'Order down.'}, {ok: false, status: 500}))
        await flush()

        expect(toastTexts(harness)).toEqual(before)
    })

    function startPlacementReorder() {
        const harness = start()
        // One deferred handler answers both the add write and the reorder write.
        const settle = deferred('PUT', '/api/characters/folders/f1/placements', harness)
        dispatch(harness, required(profileCard(harness, 'c1').querySelector('[data-drag-handle]'), 'c1 handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        dispatch(harness, query(harness, '[data-placement-dropzone]'), 'drop', {clientY: 0})
        settle(jsonResponse({ok: true}))
        return {harness, settle}
    }

    it('ignores a placement reorder save that completes after disposal', async () => {
        const {harness, settle} = startPlacementReorder()
        await flush()

        const placement = query(harness, '[data-placement-character-id="c1"]')
        dispatch(harness, required(placement.querySelector('[data-drag-handle]'), 'placement handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        dispatch(harness, query(harness, '[data-placement-dropzone]'), 'drop', {clientY: 0})
        await flush()
        const before = toastTexts(harness)

        dispose?.()
        dispose = null
        settle(jsonResponse({ok: true}))
        await flush()

        expect(toastTexts(harness)).toEqual(before)
    })

    it('ignores a placement reorder failure after disposal', async () => {
        const {harness, settle} = startPlacementReorder()
        await flush()

        const placement = query(harness, '[data-placement-character-id="c1"]')
        dispatch(harness, required(placement.querySelector('[data-drag-handle]'), 'placement handle'), 'dragstart', {
            dataTransfer: {effectAllowed: ''},
        })
        dispatch(harness, query(harness, '[data-placement-dropzone]'), 'drop', {clientY: 0})
        await flush()
        const before = toastTexts(harness)

        dispose?.()
        dispose = null
        settle(jsonResponse({error: 'Placement down.'}, {ok: false, status: 500}))
        await flush()

        expect(toastTexts(harness)).toEqual(before)
    })
})
