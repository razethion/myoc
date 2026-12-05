const INCHES_PER_METER = 39.37007874015748
const LABEL_GUTTER = 70
const LABEL_GAP = 8
const LABEL_CONNECTOR_HEIGHT = 18
export const LABEL_ROW_HEIGHT = 56
export const CHART_PAD = 18
const MODEL_TOP_PADDING = 25
const MIN_DRAWABLE_WIDTH = 140
export const MAX_LAYER = 99
export const MAX_LAYOUT_CHARACTERS = 99

export type ChartCharacter = {
    id: string
    sizeChartId: string
    name: string
    ownerUsername: string
    profileImageUrl: string
    heightMeters: number
    image: {
        url: string
        naturalWidth: number
        naturalHeight: number
    }
    calibration: {
        headYPercent: number
        footYPercent: number
        footIsVirtual: boolean
        nameTagXPercent?: number
    }
    xPct: number
    flipped: boolean
    layer: number
}

export type ChartLayoutItem = {
    character: ChartCharacter
    imageWidth: number
    imageHeight: number
    imageBottomOffset: number
    virtualFootGap: number
    left: number
    labelAnchorX: number
    labelLeft: number
    labelRow: number
    labelTop: number
    labelWidth: number
    layer: number
    flipped: boolean
}

export type ChartLayout = {
    items: ChartLayoutItem[]
    chartMax: number
    labelRows: number
    pxPerMeter: number
}

type LabelMeasure = (text: string, font: string) => number

export function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max)
}

export function formatHeight(meters: number): string {
    const inches = Math.max(0, Math.round(meters * INCHES_PER_METER))
    return `${Math.floor(inches / 12)} ft ${inches % 12} in`
}

export function characterXPct(character: ChartCharacter): number {
    const xPct = Number(character.xPct)
    return clamp(Number.isFinite(xPct) ? xPct : 50, 0, 100)
}

export function characterLayer(character: ChartCharacter): number {
    const layer = Number(character.layer)
    return clamp(Number.isFinite(layer) ? Math.round(layer) : 1, 1, MAX_LAYER)
}

function nameTagXPct(character: ChartCharacter): number {
    const xPct = Number(character.calibration.nameTagXPercent)
    return clamp(Number.isFinite(xPct) ? xPct : 50, 0, 100)
}

export function normalizeLayoutNumber(value: unknown, fallback: number, min: number, max: number): number {
    const number = Number(value)
    return Number.isFinite(number) ? clamp(number, min, max) : fallback
}

export function layeredCharacters(characters: ChartCharacter[]): ChartCharacter[] {
    return characters
        .map((character, index) => ({character, index}))
        .sort((a, b) => characterLayer(b.character) - characterLayer(a.character) || b.index - a.index)
        .map((item) => item.character)
}

export function alphabeticalCharacters(characters: ChartCharacter[]): ChartCharacter[] {
    return characters
        .map((character, index) => ({character, index}))
        .sort((a, b) => {
            const nameCompare = a.character.name.localeCompare(b.character.name, undefined, {sensitivity: 'base'})
            return nameCompare || a.index - b.index
        })
        .map((item) => item.character)
}

export function maxCharacterLayer(characters: ChartCharacter[]): number {
    return Math.max(0, ...characters.map(characterLayer))
}

function niceStep(rawStep: number, candidates: number[]): number {
    return candidates.find((candidate) => candidate >= rawStep) ?? candidates.at(-1) ?? 0
}

function gridStep(maxMeters: number): number {
    const maxFeet = (maxMeters * INCHES_PER_METER) / 12
    const stepFeet = maxFeet <= 18 ? 1 : niceStep(maxFeet / 14, [2, 5, 10, 20, 50, 100, 200, 500])
    return (stepFeet * 12) / INCHES_PER_METER
}

export type GridLine = {meters: number; label: string}

export function gridLines(maxMeters: number): GridLine[] {
    const lines: GridLine[] = []
    const stepMeters = gridStep(maxMeters)
    for (let meters = 0; meters <= maxMeters + 0.001; meters += stepMeters) {
        lines.push({
            meters,
            label: `${Math.round((meters * INCHES_PER_METER) / 12)} ft`,
        })
    }
    const last = lines[lines.length - 1]
    if (last && Math.abs(last.meters - maxMeters) > stepMeters * 0.25) {
        lines.push({meters: maxMeters, label: formatHeight(maxMeters)})
    }
    return lines
}

function measuredPixels(character: ChartCharacter): number {
    return Math.max(1, ((character.calibration.footYPercent - character.calibration.headYPercent) / 100) * character.image.naturalHeight)
}

function labelWidthFor(character: ChartCharacter, measureLabel: LabelMeasure): number {
    const nameWidth = measureLabel(character.name, '800 13px Trebuchet MS, Verdana, sans-serif')
    const heightWidth = measureLabel(formatHeight(character.heightMeters), '800 12px Trebuchet MS, Verdana, sans-serif')
    return Math.ceil(clamp(Math.max(nameWidth, heightWidth) + 24, 54, 132))
}

function roundChartMaxMeters(maxMeters: number): number {
    const maxFeet = (maxMeters * INCHES_PER_METER) / 12
    return Math.max(60 / INCHES_PER_METER, (Math.ceil(maxFeet) * 12) / INCHES_PER_METER)
}

function chartMaxForTopPadding(topMeters: number, plotHeight: number, chartHeight: number): number {
    const availableHeight = Math.max(1, chartHeight - CHART_PAD - MODEL_TOP_PADDING)
    return (topMeters * plotHeight) / availableHeight
}

function assignLabelRows(items: ChartLayoutItem[]): number {
    const rowRightEdges: number[] = []
    items
        .map((item, index) => ({item, index}))
        .sort((a, b) => a.item.labelLeft - b.item.labelLeft || a.index - b.index)
        .forEach(({item}) => {
            let row = rowRightEdges.findIndex((rightEdge) => item.labelLeft >= rightEdge + LABEL_GAP)
            if (row === -1) {
                row = rowRightEdges.length
                rowRightEdges.push(0)
            }
            item.labelRow = row
            item.labelTop = row * LABEL_ROW_HEIGHT + LABEL_CONNECTOR_HEIGHT
            rowRightEdges[row] = item.labelLeft + item.labelWidth
        })
    return Math.max(1, rowRightEdges.length)
}

export type ChartLayoutInput = {
    characters: ChartCharacter[]
    plotWidth: number
    plotHeight: number
    measureLabel: LabelMeasure
    /** Topmost opaque pixel (image pixels) for a character, when the alpha mask is known. */
    opaqueTopPixel: (character: ChartCharacter) => number
}

export function computeChartLayout(input: ChartLayoutInput): ChartLayout {
    const {characters, measureLabel, opaqueTopPixel} = input
    const chartHeight = Math.max(120 + CHART_PAD * 2, input.plotHeight || 640)
    const plotHeight = Math.max(120, chartHeight - CHART_PAD * 2)
    const contentWidth = Math.max(1, input.plotWidth || 900)
    const drawableLeft = LABEL_GUTTER
    const drawableRight = Math.max(drawableLeft + MIN_DRAWABLE_WIDTH, contentWidth - CHART_PAD)
    const drawableWidth = Math.max(MIN_DRAWABLE_WIDTH, drawableRight - drawableLeft)
    const usableWidth = Math.max(48, drawableWidth - 8)
    const widthRequiredMax = characters.reduce((requiredMax, character) => {
        const widthMeters = (character.image.naturalWidth * character.heightMeters) / measuredPixels(character)
        return Math.max(requiredMax, (plotHeight * widthMeters) / usableWidth)
    }, 0)
    const topRequiredMax = characters.reduce((requiredMax, character) => {
        const footPixel = (character.calibration.footYPercent / 100) * character.image.naturalHeight
        const topPixel = Math.min(opaqueTopPixel(character), footPixel)
        const topMeters = Math.max(character.heightMeters, ((footPixel - topPixel) * character.heightMeters) / measuredPixels(character))
        return Math.max(requiredMax, chartMaxForTopPadding(topMeters, plotHeight, chartHeight))
    }, 0)
    const chartMax = roundChartMaxMeters(
        Math.max(60 / INCHES_PER_METER, widthRequiredMax, topRequiredMax, ...characters.map((character) => character.heightMeters)),
    )
    const pxPerMeter = plotHeight / chartMax
    const items: ChartLayoutItem[] = characters.map((character) => {
        const scale = (character.heightMeters * pxPerMeter) / measuredPixels(character)
        const imageWidth = Math.max(24, character.image.naturalWidth * scale)
        const imageHeight = Math.max(24, character.image.naturalHeight * scale)
        const imageBottomOffset =
            ((character.calibration.footYPercent / 100) * character.image.naturalHeight - character.image.naturalHeight) * scale
        const maxLeft = Math.max(drawableLeft, drawableRight - imageWidth)
        const left = drawableLeft + (characterXPct(character) / 100) * Math.max(0, maxLeft - drawableLeft)
        const labelWidth = labelWidthFor(character, measureLabel)
        const labelAnchorRatio = character.flipped ? 1 - nameTagXPct(character) / 100 : nameTagXPct(character) / 100
        const labelAnchor = left + imageWidth * labelAnchorRatio
        const labelLeft = clamp(labelAnchor - labelWidth / 2, drawableLeft, Math.max(drawableLeft, drawableRight - labelWidth))
        return {
            character,
            imageWidth,
            imageHeight,
            imageBottomOffset,
            virtualFootGap: Math.max(0, imageBottomOffset),
            left,
            labelAnchorX: clamp(labelAnchor - labelLeft, 0, labelWidth),
            labelLeft,
            labelRow: 0,
            labelTop: 0,
            labelWidth,
            layer: characterLayer(character),
            flipped: character.flipped,
        }
    })
    const labelRows = assignLabelRows(items)
    return {items, chartMax, labelRows, pxPerMeter}
}
