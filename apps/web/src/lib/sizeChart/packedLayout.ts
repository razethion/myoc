import {type ChartCharacter, MAX_LAYER, MAX_LAYOUT_CHARACTERS, normalizeLayoutNumber} from './layout'

const PACKED_LAYOUT_VERSION = 2
const PACKED_LAYOUT_PREFIX = 'p.'
const HEADER_BYTES = 3
const RECORD_BYTES = 8

export type PackedPlacement = {
    lookupId: string
    xPct: number
    flipped: boolean
    layer: number
}

export type ParsedLayout = {
    selectedLookupId: string
    characters: PackedPlacement[]
}

function encodeBase64Url(bytes: Uint8Array): string {
    let binary = ''
    bytes.forEach((byte) => {
        binary += String.fromCharCode(byte)
    })
    return btoa(binary).split('+').join('-').split('/').join('_').replace(/=+$/g, '')
}

function decodeBase64Url(value: string): Uint8Array {
    const normalized = value.split('-').join('+').split('_').join('/')
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
        bytes[index] = binary.charCodeAt(index)
    }
    return bytes
}

export function isSizeChartId(value: unknown): value is string {
    return typeof value === 'string' && /^[0-9a-f]{12}$/i.test(value)
}

function sizeChartIdToBytes(value: string, bytes: Uint8Array, offset: number): void {
    for (let index = 0; index < 6; index += 1) {
        bytes[offset + index] = parseInt(value.slice(index * 2, index * 2 + 2), 16)
    }
}

function bytesToSizeChartId(bytes: Uint8Array, offset: number): string {
    let value = ''
    for (let index = 0; index < 6; index += 1) {
        value += (bytes[offset + index] ?? 0).toString(16).padStart(2, '0')
    }
    return value
}

export function encodePackedLayout(characters: ChartCharacter[], selectedId: string): string | null {
    if (characters.length > MAX_LAYOUT_CHARACTERS || characters.some((character) => !isSizeChartId(character.sizeChartId))) {
        return null
    }

    const bytes = new Uint8Array(HEADER_BYTES + characters.length * RECORD_BYTES)
    const selectedIndex = characters.findIndex((character) => character.id === selectedId)
    bytes[0] = PACKED_LAYOUT_VERSION
    bytes[1] = characters.length
    bytes[2] = selectedIndex >= 0 ? selectedIndex + 1 : 0

    characters.forEach((character, index) => {
        const offset = HEADER_BYTES + index * RECORD_BYTES
        sizeChartIdToBytes(character.sizeChartId, bytes, offset)
        bytes[offset + 6] = Math.round(Math.min(Math.max(Number(character.xPct) || 0, 0), 100))
        bytes[offset + 7] = (character.flipped ? 128 : 0) | Math.min(Math.max(Math.round(Number(character.layer) || 1), 1), MAX_LAYER)
    })

    return PACKED_LAYOUT_PREFIX + encodeBase64Url(bytes)
}

function parsePackedLayoutBytes(bytes: Uint8Array): ParsedLayout | null {
    if (
        bytes.length < HEADER_BYTES ||
        bytes[0] !== PACKED_LAYOUT_VERSION ||
        (bytes[1] ?? 0) > MAX_LAYOUT_CHARACTERS ||
        bytes.length !== HEADER_BYTES + (bytes[1] ?? 0) * RECORD_BYTES
    ) {
        return null
    }

    const characters: PackedPlacement[] = []

    const count = bytes[1] ?? 0
    for (let index = 0; index < count; index += 1) {
        const offset = HEADER_BYTES + index * RECORD_BYTES
        const layerFlags = bytes[offset + 7] ?? 0
        const layer = layerFlags & 127

        characters.push({
            lookupId: bytesToSizeChartId(bytes, offset),
            xPct: normalizeLayoutNumber(bytes[offset + 6] ?? 50, 50, 0, 100),
            flipped: Boolean(layerFlags & 128),
            layer: normalizeLayoutNumber(layer, 1, 1, MAX_LAYER),
        })
    }

    const selectedPosition = (bytes[2] ?? 0) - 1

    return {
        selectedLookupId:
            selectedPosition >= 0 && selectedPosition < characters.length ? (characters[selectedPosition]?.lookupId ?? '') : '',
        characters,
    }
}

function parseLegacyLayoutBytes(bytes: Uint8Array): ParsedLayout | null {
    const parsed = JSON.parse(new TextDecoder().decode(bytes))

    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.characters)) {
        return null
    }

    const characters = parsed.characters
        .map((character: unknown): PackedPlacement | null => {
            if (!character || typeof character !== 'object' || typeof (character as {id?: unknown}).id !== 'string') return null
            const record = character as {id: string; xPct?: unknown; flipped?: unknown; layer?: unknown}
            return {
                lookupId: record.id,
                xPct: normalizeLayoutNumber(record.xPct, 50, 0, 100),
                flipped: Boolean(record.flipped),
                layer: normalizeLayoutNumber(record.layer, 1, 1, MAX_LAYER),
            }
        })
        .filter((character: PackedPlacement | null): character is PackedPlacement => character !== null)
        .slice(0, MAX_LAYOUT_CHARACTERS)

    return {
        selectedLookupId: typeof parsed.selectedId === 'string' ? parsed.selectedId : '',
        characters,
    }
}

export function parseLayoutParam(rawLayout: string | null): ParsedLayout | null {
    if (!rawLayout) {
        return null
    }
    try {
        if (rawLayout.startsWith(PACKED_LAYOUT_PREFIX)) {
            return parsePackedLayoutBytes(decodeBase64Url(rawLayout.slice(PACKED_LAYOUT_PREFIX.length)))
        }

        return parseLegacyLayoutBytes(decodeBase64Url(rawLayout))
    } catch {
        return null
    }
}
