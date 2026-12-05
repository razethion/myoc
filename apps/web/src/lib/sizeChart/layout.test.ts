import {describe, expect, it} from 'vitest'
import {
    alphabeticalCharacters,
    type ChartCharacter,
    characterLayer,
    characterXPct,
    clamp,
    computeChartLayout,
    formatHeight,
    gridLines,
    layeredCharacters,
    maxCharacterLayer,
    normalizeLayoutNumber,
} from './layout'

function character(overrides: Partial<ChartCharacter> = {}): ChartCharacter {
    return {
        id: 'id-1',
        sizeChartId: 'aaaaaaaaaaaa',
        name: 'Ivo',
        ownerUsername: 'raz',
        profileImageUrl: '/p.png',
        heightMeters: 2,
        image: {url: '/i.png', naturalWidth: 400, naturalHeight: 800},
        calibration: {headYPercent: 5, footYPercent: 95, footIsVirtual: false, nameTagXPercent: 50},
        xPct: 50,
        flipped: false,
        layer: 1,
        ...overrides,
    }
}

const measure = (text: string) => text.length * 8

describe('formatting helpers', () => {
    it('clamps to the range', () => {
        expect(clamp(5, 0, 10)).toBe(5)
        expect(clamp(-1, 0, 10)).toBe(0)
        expect(clamp(11, 0, 10)).toBe(10)
    })

    it('formats meters as feet and inches', () => {
        expect(formatHeight(0)).toBe('0 ft 0 in')
        expect(formatHeight(2)).toBe('6 ft 7 in')
    })

    it('normalizes positions, layers, and tag anchors with fallbacks', () => {
        expect(characterXPct(character({xPct: 120}))).toBe(100)
        expect(characterXPct({xPct: Number.NaN} as ChartCharacter)).toBe(50)
        expect(characterLayer(character({layer: 2.6}))).toBe(3)
        expect(characterLayer({layer: Number.NaN} as ChartCharacter)).toBe(1)
        expect(characterLayer(character({layer: 999}))).toBe(99)
        expect(normalizeLayoutNumber('42', 0, 0, 100)).toBe(42)
        expect(normalizeLayoutNumber('nope', 7, 0, 100)).toBe(7)
    })
})

describe('ordering helpers', () => {
    it('orders by layer descending with recency tie-break', () => {
        const first = character({id: 'a', layer: 2})
        const second = character({id: 'b', layer: 2})
        const third = character({id: 'c', layer: 5})
        expect(layeredCharacters([first, second, third]).map((item) => item.id)).toEqual(['c', 'b', 'a'])
    })

    it('orders alphabetically with insertion tie-break', () => {
        const second = character({id: 'b', name: 'ivo'})
        const first = character({id: 'a', name: 'Ivo'})
        const top = character({id: 'c', name: 'abel'})
        expect(alphabeticalCharacters([second, first, top]).map((item) => item.id)).toEqual(['c', 'b', 'a'])
    })

    it('reports the highest layer', () => {
        expect(maxCharacterLayer([])).toBe(0)
        expect(maxCharacterLayer([character({layer: 3}), character({layer: 7, id: 'x'})])).toBe(7)
    })
})

describe('grid math', () => {
    it('uses one-foot steps for short charts', () => {
        const lines = gridLines(1)
        expect(lines[1]?.meters).toBeCloseTo(12 / 39.37007874015748, 10)
    })

    it('coarsens the step for tall charts', () => {
        const lines = gridLines(20)
        expect(lines[1]?.meters).toBeGreaterThan(1)
    })

    it('caps the step growth for enormous charts', () => {
        const lines = gridLines(5000)
        expect(lines.length).toBeLessThan(40)
    })

    it('adds a final exact-height line when the last grid line is far away', () => {
        const lines = gridLines(2.3)
        const last = lines[lines.length - 1]
        expect(last?.label).toBe(formatHeight(2.3))
    })

    it('omits the final line when a grid line already sits at the top', () => {
        const fourFeet = (4 * 12) / 39.37007874015748
        const lines = gridLines(fourFeet)
        const last = lines[lines.length - 1]
        expect(last?.label).toBe('4 ft')
    })
})

describe('computeChartLayout', () => {
    it('lays out a single character within the plot', () => {
        const layout = computeChartLayout({
            characters: [character()],
            plotWidth: 900,
            plotHeight: 640,
            measureLabel: measure,
            opaqueTopPixel: () => 40,
        })
        expect(layout.items).toHaveLength(1)
        expect(layout.chartMax).toBeGreaterThanOrEqual(2)
        expect(layout.labelRows).toBe(1)
        const item = layout.items[0]
        expect(item?.left).toBeGreaterThanOrEqual(70)
        expect(item?.labelLeft).toBeGreaterThanOrEqual(70)
    })

    it('stacks overlapping labels into rows', () => {
        const layout = computeChartLayout({
            characters: [character({id: 'a'}), character({id: 'b'})],
            plotWidth: 900,
            plotHeight: 640,
            measureLabel: measure,
            opaqueTopPixel: () => 40,
        })
        expect(layout.labelRows).toBe(2)
        expect(layout.items[1]?.labelTop).toBeGreaterThan(layout.items[0]?.labelTop ?? 0)
    })

    it('grows the chart when opaque pixels reach above the calibrated head', () => {
        const base = computeChartLayout({
            characters: [character()],
            plotWidth: 900,
            plotHeight: 640,
            measureLabel: measure,
            opaqueTopPixel: () => 40,
        })
        const taller = computeChartLayout({
            characters: [character()],
            plotWidth: 900,
            plotHeight: 640,
            measureLabel: measure,
            opaqueTopPixel: () => 0,
        })
        expect(taller.chartMax).toBeGreaterThan(base.chartMax)
    })

    it('mirrors the label anchor for flipped characters', () => {
        const upright = computeChartLayout({
            characters: [character({xPct: 0})],
            plotWidth: 900,
            plotHeight: 640,
            measureLabel: measure,
            opaqueTopPixel: () => 40,
        })
        const flipped = computeChartLayout({
            characters: [
                character({
                    xPct: 0,
                    flipped: true,
                    calibration: {headYPercent: 5, footYPercent: 95, footIsVirtual: false, nameTagXPercent: 10},
                }),
            ],
            plotWidth: 900,
            plotHeight: 640,
            measureLabel: measure,
            opaqueTopPixel: () => 40,
        })
        expect(upright.items[0]?.labelAnchorX).toBeLessThan(upright.items[0]?.imageWidth ?? 0)
        expect(flipped.items[0]?.labelAnchorX).toBeGreaterThanOrEqual(0)
    })
})
