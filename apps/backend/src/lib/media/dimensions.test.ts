import {getPngDimensions} from '@myoc/server/media/png'
import {getWebpDimensions} from '@myoc/server/media/webp'
import {describe, expect, it} from 'vitest'
import {writeAscii, writeUint16Le, writeUint24Le, writeUint32Be, writeUint32Le} from '../../test/binaryWriters'

describe('getPngDimensions', () => {
    it('reads dimensions from a PNG IHDR chunk', () => {
        expect(getPngDimensions(createPngBytes(640, 480))).toEqual({
            width: 640,
            height: 480,
        })
    })

    it('returns null for malformed PNG bytes', () => {
        expect(getPngDimensions(new Uint8Array(8))).toBeNull()
        expect(getPngDimensions(createPngBytes(640, 480, {signatureByte: 0}))).toBeNull()
        expect(getPngDimensions(createPngBytes(640, 480, {chunkType: 'IDAT'}))).toBeNull()
        expect(getPngDimensions(createPngBytes(0, 480))).toBeNull()
    })
})

describe('getWebpDimensions', () => {
    it('reads VP8X dimensions', () => {
        expect(getWebpDimensions(createVp8xWebpBytes(800, 600))).toEqual({
            width: 800,
            height: 600,
        })
    })

    it('reads VP8L dimensions', () => {
        expect(getWebpDimensions(createVp8lWebpBytes(321, 123))).toEqual({
            width: 321,
            height: 123,
        })
    })

    it('reads VP8 dimensions', () => {
        expect(getWebpDimensions(createVp8WebpBytes(1024, 768))).toEqual({
            width: 1024,
            height: 768,
        })
    })

    it('reads VP8L dimensions when the image chunk extends beyond the given bytes', () => {
        expect(getWebpDimensions(createWebpBytes([{type: 'VP8L', data: createVp8lData(321, 123), declaredSize: 2 * 1024 * 1024}]))).toEqual(
            {
                width: 321,
                height: 123,
            },
        )
    })

    it('reads VP8 dimensions when the image chunk extends beyond the given bytes', () => {
        expect(getWebpDimensions(createWebpBytes([{type: 'VP8 ', data: createVp8Data(1024, 768), declaredSize: 2 * 1024 * 1024}]))).toEqual(
            {
                width: 1024,
                height: 768,
            },
        )
    })

    it('returns null when the dimension header bytes are cut off', () => {
        expect(
            getWebpDimensions(
                createWebpBytes([
                    {type: 'JUNK', data: new Uint8Array(4)},
                    {type: 'VP8 ', data: createVp8Data(1024, 768).slice(0, 6), declaredSize: 2 * 1024 * 1024},
                ]),
            ),
        ).toBeNull()
        expect(
            getWebpDimensions(
                createWebpBytes([
                    {type: 'JUNK', data: new Uint8Array(4)},
                    {type: 'VP8L', data: createVp8lData(321, 123).slice(0, 3), declaredSize: 2 * 1024 * 1024},
                ]),
            ),
        ).toBeNull()
    })

    it('skips odd-sized chunks before reading dimensions', () => {
        expect(
            getWebpDimensions(
                createWebpBytes([
                    {type: 'JUNK', data: new Uint8Array([1])},
                    {type: 'VP8X', data: createVp8xData(75, 50)},
                ]),
            ),
        ).toEqual({
            width: 75,
            height: 50,
        })
    })

    it('returns null for malformed WebP bytes', () => {
        expect(getWebpDimensions(new Uint8Array(29))).toBeNull()
        expect(getWebpDimensions(createWebpBytes([{type: 'NOPE', data: new Uint8Array([1, 2, 3, 4])}]))).toBeNull()
        expect(getWebpDimensions(createWebpBytes([{type: 'VP8X', data: new Uint8Array(10)}]))).toEqual({
            width: 1,
            height: 1,
        })
        expect(getWebpDimensions(createWebpBytes([{type: 'VP8X', data: new Uint8Array(10)}], {riffType: 'RAFF'}))).toBeNull()
        expect(getWebpDimensions(createWebpBytes([{type: 'VP8X', data: new Uint8Array(10)}], {containerType: 'WARP'}))).toBeNull()
        expect(getWebpDimensions(createTruncatedWebpChunk())).toBeNull()
    })
})

function createPngBytes(width: number, height: number, options: {signatureByte?: number; chunkType?: string} = {}): Uint8Array {
    const bytes = new Uint8Array(33)
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)

    if (options.signatureByte !== undefined) {
        bytes[1] = options.signatureByte
    }

    writeUint32Be(bytes, 8, 13)
    writeAscii(bytes, 12, options.chunkType ?? 'IHDR')
    writeUint32Be(bytes, 16, width)
    writeUint32Be(bytes, 20, height)
    return bytes
}

function createVp8xWebpBytes(width: number, height: number): Uint8Array {
    return createWebpBytes([{type: 'VP8X', data: createVp8xData(width, height)}])
}

function createVp8lWebpBytes(width: number, height: number): Uint8Array {
    return createWebpBytes([{type: 'VP8L', data: createVp8lData(width, height)}])
}

function createVp8lData(width: number, height: number): Uint8Array {
    const widthMinusOne = width - 1
    const heightMinusOne = height - 1
    const data = new Uint8Array(5)
    data[0] = 0x2f
    data[1] = widthMinusOne & 0xff
    data[2] = ((widthMinusOne >> 8) & 0x3f) | ((heightMinusOne & 0x03) << 6)
    data[3] = (heightMinusOne >> 2) & 0xff
    data[4] = (heightMinusOne >> 10) & 0x0f

    return data
}

function createVp8WebpBytes(width: number, height: number): Uint8Array {
    return createWebpBytes([{type: 'VP8 ', data: createVp8Data(width, height)}])
}

function createVp8Data(width: number, height: number): Uint8Array {
    const data = new Uint8Array(10)
    data[3] = 0x9d
    data[4] = 0x01
    data[5] = 0x2a
    writeUint16Le(data, 6, width)
    writeUint16Le(data, 8, height)

    return data
}

function createVp8xData(width: number, height: number): Uint8Array {
    const data = new Uint8Array(10)
    writeUint24Le(data, 4, width - 1)
    writeUint24Le(data, 7, height - 1)
    return data
}

function createTruncatedWebpChunk(): Uint8Array {
    return createWebpBytes([
        {type: 'JUNK', data: new Uint8Array(4)},
        {type: 'VP8X', data: new Uint8Array(2), declaredSize: 40},
    ])
}

function createWebpBytes(
    chunks: Array<{type: string; data: Uint8Array; declaredSize?: number}>,
    options: {riffType?: string; containerType?: string} = {},
): Uint8Array {
    const length = chunks.reduce((total, chunk) => total + 8 + chunk.data.length + (chunk.data.length % 2), 12)
    const bytes = new Uint8Array(Math.max(length, 30))
    writeAscii(bytes, 0, options.riffType ?? 'RIFF')
    writeUint32Le(bytes, 4, bytes.length - 8)
    writeAscii(bytes, 8, options.containerType ?? 'WEBP')

    let offset = 12

    for (const chunk of chunks) {
        writeAscii(bytes, offset, chunk.type)
        writeUint32Le(bytes, offset + 4, chunk.declaredSize ?? chunk.data.length)
        bytes.set(chunk.data, offset + 8)
        offset += 8 + chunk.data.length + (chunk.data.length % 2)
    }

    return bytes
}
