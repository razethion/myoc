import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {CropperInstance} from './profileCropper.mjs'
import {createProfileCropCanvas, createProfileCropper, initializeProfileCropper, isProfileCropperAvailable} from './profileCropper.mjs'

type FakeElement = EventTarget & {
    $change: ReturnType<typeof vi.fn>
    $ready: ReturnType<typeof vi.fn>
    $toCanvas: ReturnType<typeof vi.fn>
    getBoundingClientRect: () => {height: number; left: number; top: number; width: number}
}

function rect(left: number, top: number, width: number, height: number) {
    return {left, top, width, height}
}

function fakeElement(bounds = rect(0, 0, 100, 100)): FakeElement {
    return Object.assign(new EventTarget(), {
        $change: vi.fn(),
        $ready: vi.fn(async () => {}),
        $toCanvas: vi.fn(async () => 'canvas'),
        getBoundingClientRect: () => bounds,
    })
}

function fakeCropper(parts: {canvas?: FakeElement; image?: FakeElement; selection?: FakeElement}): CropperInstance {
    return {
        destroy: () => {},
        getCropperCanvas: () => (parts.canvas ?? null) as CropperInstance['getCropperCanvas'] extends () => infer R ? R : never,
        getCropperImage: () => (parts.image ?? null) as CropperInstance['getCropperImage'] extends () => infer R ? R : never,
        getCropperSelection: () => (parts.selection ?? null) as CropperInstance['getCropperSelection'] extends () => infer R ? R : never,
    }
}

class CropperStub {
    static lastOptions: unknown
    static lastImage: unknown

    constructor(
        public image: unknown,
        public options: unknown,
    ) {
        CropperStub.lastImage = image
        CropperStub.lastOptions = options
    }
}

beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => {
        callback()
        return 1
    })
})

afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
})

describe('isProfileCropperAvailable', () => {
    it('detects the vendored cropper global in both shapes', () => {
        expect(isProfileCropperAvailable()).toBe(false)

        vi.stubGlobal('Cropper', CropperStub)
        expect(isProfileCropperAvailable()).toBe(true)

        vi.stubGlobal('Cropper', {default: CropperStub})
        expect(isProfileCropperAvailable()).toBe(true)
    })
})

describe('createProfileCropper', () => {
    it('constructs the cropper with the square template', () => {
        vi.stubGlobal('Cropper', CropperStub)
        const image = {src: 'a.png'} as unknown as Element
        const cropper = createProfileCropper(image)
        expect(cropper).toBeInstanceOf(CropperStub)
        expect(CropperStub.lastImage).toBe(image)
        expect((CropperStub.lastOptions as {template: string}).template).toContain('<cropper-canvas>')
    })

    it('uses the default export and rejects a missing cropper', () => {
        vi.stubGlobal('Cropper', {default: CropperStub})
        expect(createProfileCropper({} as unknown as Element)).toBeInstanceOf(CropperStub)

        vi.stubGlobal('Cropper', {})
        expect(() => createProfileCropper({} as unknown as Element)).toThrow('Profile image editor could not load. Refresh and try again.')
    })
})

describe('initializeProfileCropper', () => {
    it('rejects when the cropper parts are missing', async () => {
        await expect(initializeProfileCropper(fakeCropper({}))).rejects.toThrow('Profile image editor could not initialize.')
    })

    it('rejects when the image cannot be measured', async () => {
        const parts = {
            canvas: fakeElement(),
            image: fakeElement(rect(0, 0, 0, 0)),
            selection: fakeElement(),
        }
        await expect(initializeProfileCropper(fakeCropper(parts))).rejects.toThrow(
            'Profile image editor could not measure the selected image.',
        )
    })

    it('centers a square selection over the image and clamps it to its bounds', async () => {
        const parts = {
            canvas: fakeElement(rect(10, 10, 200, 200)),
            image: fakeElement(rect(30, 40, 120, 80)),
            selection: fakeElement(),
        }
        await initializeProfileCropper(fakeCropper(parts))

        // image bounds relative to the canvas: x 20, y 30, 120x80 -> 80px square centered
        expect(parts.selection.$change).toHaveBeenCalledWith(40, 30, 80, 80, 1)

        const change = new Event('change', {cancelable: true})
        const inside = Object.assign(change, {detail: {x: 20, y: 30, width: 120, height: 80}})
        parts.selection.dispatchEvent(inside)
        expect(inside.defaultPrevented).toBe(false)

        const outside = Object.assign(new Event('change', {cancelable: true}), {detail: {x: 1000, y: 0, width: 10, height: 10}})
        parts.selection.dispatchEvent(outside)
        expect(outside.defaultPrevented).toBe(true)
    })
})

describe('createProfileCropCanvas', () => {
    it('renders the selection at 512px with smoothing enabled', async () => {
        const selection = fakeElement()
        const canvas = await createProfileCropCanvas(fakeCropper({selection}))
        expect(canvas).toBe('canvas')
        const options = (selection.$toCanvas.mock.calls[0] ?? [])[0] as {
            beforeDraw: (context: Record<string, unknown>) => void
            height: number
            width: number
        }
        expect(options.width).toBe(512)
        expect(options.height).toBe(512)
        const context: Record<string, unknown> = {}
        options.beforeDraw(context)
        expect(context).toEqual({imageSmoothingEnabled: true, imageSmoothingQuality: 'high'})
    })

    it('rejects without a selection', async () => {
        await expect(createProfileCropCanvas(fakeCropper({}))).rejects.toThrow('Profile image editor is not ready.')
    })
})
