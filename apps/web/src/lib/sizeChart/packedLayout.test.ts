import {describe, expect, it} from 'vitest'
import type {ChartCharacter} from './layout'
import {encodePackedLayout, isSizeChartId, parseLayoutParam} from './packedLayout'

const PACKED_LAYOUT_PREFIX = 'p.'

function character(overrides: Partial<ChartCharacter> = {}): ChartCharacter {
    return {
        id: 'id-1',
        sizeChartId: 'aabbccddeeff',
        name: 'Ivo',
        ownerUsername: 'raz',
        profileImageUrl: '/p.png',
        heightMeters: 2,
        image: {url: '/i.png', naturalWidth: 400, naturalHeight: 800},
        calibration: {headYPercent: 5, footYPercent: 95, footIsVirtual: false},
        xPct: 37.4,
        flipped: false,
        layer: 2,
        ...overrides,
    }
}

function toBase64Url(bytes: number[]): string {
    let binary = ''
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary).split('+').join('-').split('/').join('_').replace(/=+$/g, '')
}

describe('isSizeChartId', () => {
    it('accepts only 12 hex characters', () => {
        expect(isSizeChartId('aabbccddeeff')).toBe(true)
        expect(isSizeChartId('xyz')).toBe(false)
        expect(isSizeChartId(42)).toBe(false)
    })
})

describe('packed layout round trip', () => {
    it('encodes placements and restores them', () => {
        const first = character({id: 'id-1', xPct: 37.4})
        const second = character({id: 'id-2', sizeChartId: '001122334455', flipped: true, layer: 5, xPct: 90})
        const packed = encodePackedLayout([first, second], 'id-2')
        expect(packed?.startsWith(PACKED_LAYOUT_PREFIX)).toBe(true)
        const parsed = parseLayoutParam(packed)
        expect(parsed?.selectedLookupId).toBe('001122334455')
        expect(parsed?.characters).toEqual([
            {lookupId: 'aabbccddeeff', xPct: 37, flipped: false, layer: 2},
            {lookupId: '001122334455', xPct: 90, flipped: true, layer: 5},
        ])
    })

    it('rejects oversized or id-less charts', () => {
        expect(encodePackedLayout([character({sizeChartId: 'nope'})], '')).toBeNull()
        const many = Array.from({length: 100}, (_unused, index) => character({id: String(index)}))
        expect(encodePackedLayout(many, '')).toBeNull()
    })
})

describe('parseLayoutParam', () => {
    it('returns null for missing or corrupt values', () => {
        expect(parseLayoutParam(null)).toBeNull()
        expect(parseLayoutParam('%%%not base64%%%')).toBeNull()
    })

    it('rejects malformed packed payloads', () => {
        expect(parseLayoutParam(PACKED_LAYOUT_PREFIX + toBase64Url([1, 0, 0]))).toBeNull()
        expect(parseLayoutParam(PACKED_LAYOUT_PREFIX + toBase64Url([2, 100, 0]))).toBeNull()
        expect(parseLayoutParam(PACKED_LAYOUT_PREFIX + toBase64Url([2, 1, 0]))).toBeNull()
    })

    it('allows an empty packed chart with an out-of-range selection', () => {
        const parsed = parseLayoutParam(PACKED_LAYOUT_PREFIX + toBase64Url([2, 0, 5]))
        expect(parsed).toEqual({selectedLookupId: '', characters: []})
    })

    it('parses the legacy JSON format with clamping', () => {
        const legacy = toBase64Url([
            ...new TextEncoder().encode(
                JSON.stringify({
                    selectedId: 'abc',
                    characters: [{id: 'abc', xPct: 150, flipped: true, layer: 999}, {id: 7}, null],
                }),
            ),
        ])
        const parsed = parseLayoutParam(legacy)
        expect(parsed?.selectedLookupId).toBe('abc')
        expect(parsed?.characters).toEqual([{lookupId: 'abc', xPct: 100, flipped: true, layer: 99}])
    })

    it('rejects legacy payloads without a character list', () => {
        const legacy = toBase64Url([...new TextEncoder().encode(JSON.stringify({characters: 'nope'}))])
        expect(parseLayoutParam(legacy)).toBeNull()
    })
})
