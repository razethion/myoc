import {CHART_PAD, type ChartCharacter, type ChartLayout, type ChartLayoutItem, clamp} from './layout'

const ALPHA_HIT_THRESHOLD = 24

export type OpaqueBounds = {top: number; left: number; right: number; bottom: number}

export type AlphaMask = {
    status: 'loading' | 'ready' | 'failed'
    width: number
    height: number
    alpha: Uint8Array | null
    opaqueBounds: OpaqueBounds | null
}

export function pendingAlphaMask(): AlphaMask {
    return {status: 'loading', width: 0, height: 0, alpha: null, opaqueBounds: null}
}

export function findOpaqueBounds(alpha: Uint8Array, width: number, height: number): OpaqueBounds | null {
    let top = height
    let left = width
    let right = -1
    let bottom = -1
    for (let index = 0; index < alpha.length; index += 1) {
        if ((alpha[index] ?? 0) <= ALPHA_HIT_THRESHOLD) continue
        const y = Math.floor(index / width)
        const x = index - y * width
        top = Math.min(top, y)
        left = Math.min(left, x)
        right = Math.max(right, x)
        bottom = Math.max(bottom, y)
    }
    if (right < 0 || bottom < 0) {
        return null
    }
    return {top, left, right, bottom}
}

/** Alpha channel (0-255 per pixel) of an RGBA buffer. */
export function alphaChannel(rgba: Uint8ClampedArray): Uint8Array {
    const alpha = new Uint8Array(rgba.length / 4)
    for (let sourceIndex = 3, targetIndex = 0; sourceIndex < rgba.length; sourceIndex += 4, targetIndex += 1) {
        alpha[targetIndex] = rgba[sourceIndex] ?? 0
    }
    return alpha
}

/** Topmost opaque pixel in image space; falls back to the calibrated head position while loading. */
export function opaqueTopPixel(character: ChartCharacter, mask: AlphaMask): number {
    if (mask.status === 'ready' && mask.opaqueBounds && mask.height > 0) {
        return (mask.opaqueBounds.top / mask.height) * character.image.naturalHeight
    }
    if (mask.status === 'failed') {
        return 0
    }
    return (character.calibration.headYPercent / 100) * character.image.naturalHeight
}

function isOpaqueImagePixel(item: ChartLayoutItem, mask: AlphaMask, imageX: number, imageY: number): boolean {
    if (mask.status !== 'ready' || !mask.alpha) return true
    const xRatio = clamp(imageX / item.imageWidth, 0, 1)
    const yRatio = clamp(imageY / item.imageHeight, 0, 1)
    const sourceXRatio = item.character.flipped ? 1 - xRatio : xRatio
    const sourceX = clamp(Math.floor(sourceXRatio * mask.width), 0, mask.width - 1)
    const sourceY = clamp(Math.floor(yRatio * mask.height), 0, mask.height - 1)
    return (mask.alpha[sourceY * mask.width + sourceX] ?? 0) > ALPHA_HIT_THRESHOLD
}

/** Topmost layer whose opaque pixel sits under the given plot-space point. */
export function hitTest(
    layout: ChartLayout,
    plotHeight: number,
    x: number,
    y: number,
    maskFor: (character: ChartCharacter) => AlphaMask,
): ChartLayoutItem | null {
    const candidates = layout.items.map((item, index) => ({item, index})).sort((a, b) => b.item.layer - a.item.layer || b.index - a.index)
    for (const {item} of candidates) {
        const imageTop = plotHeight - CHART_PAD - item.imageBottomOffset - item.imageHeight
        const imageX = x - item.left
        const imageY = y - imageTop
        if (imageX < 0 || imageX > item.imageWidth || imageY < 0 || imageY > item.imageHeight) continue
        if (isOpaqueImagePixel(item, maskFor(item.character), imageX, imageY)) return item
    }
    return null
}
