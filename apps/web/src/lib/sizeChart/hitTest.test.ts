import {describe, expect, it} from 'vitest'
import {alphaChannel, findOpaqueBounds, hitTest, opaqueTopPixel, pendingAlphaMask} from './hitTest'
import type {ChartCharacter, ChartLayout, ChartLayoutItem} from './layout'

function character(overrides: Partial<ChartCharacter> = {}): ChartCharacter {
    return {
        id: 'id-1',
        sizeChartId: 'aabbccddeeff',
        name: 'Ivo',
        ownerUsername: 'raz',
        profileImageUrl: '/p.png',
        heightMeters: 2,
        image: {url: '/i.png', naturalWidth: 10, naturalHeight: 100},
        calibration: {headYPercent: 10, footYPercent: 90, footIsVirtual: false},
        xPct: 50,
        flipped: false,
        layer: 1,
        ...overrides,
    }
}

function item(overrides: Partial<ChartLayoutItem> = {}): ChartLayoutItem {
    return {
        character: character(),
        imageWidth: 20,
        imageHeight: 100,
        imageBottomOffset: 0,
        virtualFootGap: 0,
        left: 10,
        labelAnchorX: 10,
        labelLeft: 10,
        labelRow: 0,
        labelTop: 0,
        labelWidth: 20,
        layer: 1,
        flipped: false,
        ...overrides,
    }
}

function readyMask(width: number, height: number, alpha: Uint8Array) {
    return {status: 'ready' as const, width, height, alpha, opaqueBounds: findOpaqueBounds(alpha, width, height)}
}

describe('alpha helpers', () => {
    it('extracts the alpha channel', () => {
        const rgba = new Uint8ClampedArray([0, 0, 0, 10, 0, 0, 0, 20, 0, 0, 0, 30, 0, 0, 0, 40])
        expect(Array.from(alphaChannel(rgba))).toEqual([10, 20, 30, 40])
    })

    it('finds opaque bounds and rejects fully transparent masks', () => {
        const alpha = new Uint8Array([0, 0, 0, 200, 0, 0, 0, 0])
        expect(findOpaqueBounds(alpha, 4, 2)).toEqual({top: 0, left: 3, right: 3, bottom: 0})
        expect(findOpaqueBounds(new Uint8Array(8), 4, 2)).toBeNull()
    })

    it('falls back to calibration while loading and to zero when failed', () => {
        const subject = character()
        expect(opaqueTopPixel(subject, pendingAlphaMask())).toBe(10)
        expect(opaqueTopPixel(subject, {status: 'failed', width: 0, height: 0, alpha: null, opaqueBounds: null})).toBe(0)
        const mask = readyMask(10, 100, new Uint8Array(1000).fill(200))
        expect(opaqueTopPixel(subject, mask)).toBe(0)
    })
})

describe('hitTest', () => {
    const layout: ChartLayout = {
        items: [item({character: character({id: 'bottom'}), layer: 1}), item({character: character({id: 'top'}), layer: 2, left: 10})],
        chartMax: 3,
        labelRows: 1,
        pxPerMeter: 200,
    }

    it('returns the topmost layer under the point', () => {
        const masks = new Map([
            ['bottom', readyMask(2, 1, new Uint8Array([200, 200]))],
            ['top', readyMask(2, 1, new Uint8Array([200, 200]))],
        ])
        const hit = hitTest(layout, 640, 15, 640 - 18 - 50, (c) => masks.get(c.id) ?? pendingAlphaMask())
        expect(hit?.character.id).toBe('top')
    })

    it('skips bounding-box misses and falls through transparent pixels', () => {
        expect(hitTest(layout, 640, 400, 5, () => pendingAlphaMask())).toBeNull()
        const masksTop = new Map([
            ['bottom', readyMask(2, 1, new Uint8Array([200, 0]))],
            ['top', readyMask(2, 1, new Uint8Array([0, 0]))],
        ])
        expect(hitTest(layout, 640, 15, 640 - 18 - 50, (c) => masksTop.get(c.id) ?? pendingAlphaMask())?.character.id).toBe('bottom')
    })
})
