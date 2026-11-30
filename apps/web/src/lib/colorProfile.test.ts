import {deflateSync} from 'node:zlib'
import {describe, expect, it} from 'vitest'
import {inspectColorFile, MAX_COLOR_FILE_BYTES} from './colorProfile'

const bytes = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts))
const text = (value: string) => new Uint8Array(Buffer.from(value, 'latin1'))
const u32 = (value: number) => {
    const data = new Uint8Array(4)
    new DataView(data.buffer).setUint32(0, value)
    return data
}
const chunk = (name: string, data: Uint8Array) => bytes(u32(data.length), text(name), data, new Uint8Array(4))
const header = bytes(u32(320), u32(180), new Uint8Array([8, 2, 0, 0, 0]))
const png = (...chunks: Uint8Array[]) =>
    bytes(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), ...chunks, chunk('IEND', new Uint8Array()))
const inspect = (data: Uint8Array) => inspectColorFile(new File([new Uint8Array(data)], 'art.png'))
const segment = (marker: number, data: Uint8Array) =>
    bytes(new Uint8Array([255, marker, (data.length + 2) >> 8, (data.length + 2) & 255]), data)
const jpeg = (...segments: Uint8Array[]) =>
    bytes(new Uint8Array([255, 216]), ...segments, segment(0xc0, new Uint8Array([8, 0, 180, 1, 64, 3])), new Uint8Array([255, 218]))

function icc(name = 'Display P3', kind = 'desc', language = 'en'): Uint8Array {
    const label =
        kind === 'desc'
            ? bytes(text('desc'), u32(0), u32(name.length + 1), text(`${name}\0`))
            : bytes(
                  text('mluc'),
                  u32(0),
                  u32(1),
                  u32(12),
                  text(`${language}US`),
                  u32(name.length * 2),
                  u32(28),
                  new Uint8Array(Buffer.from(name, 'utf16le').swap16()),
              )
    const data = new Uint8Array(144 + label.length)
    data.set(u32(data.length))
    data.set([4, 0x30], 8)
    data.set(text('RGB '), 16)
    data.set(text('acsp'), 36)
    data.set(u32(1), 64)
    data.set(u32(1), 128)
    data.set(bytes(text('desc'), u32(144), u32(label.length)), 132)
    data.set(label, 144)
    return data
}

const iccp = (profile: Uint8Array) => chunk('iCCP', bytes(text('Artwork\0'), new Uint8Array([0]), deflateSync(profile)))
const app2 = (profile: Uint8Array, sequence = 1, total = 1) =>
    segment(0xe2, bytes(text('ICC_PROFILE\0'), new Uint8Array([sequence, total]), profile))

function exif(color = 1, little = true): Uint8Array {
    const tiff = new Uint8Array(44)
    const v = new DataView(tiff.buffer)
    tiff.set(text(little ? 'II' : 'MM'))
    v.setUint16(2, 42, little)
    v.setUint32(4, 8, little)
    v.setUint16(8, 1, little)
    v.setUint16(10, 0x8769, little)
    v.setUint16(12, 4, little)
    v.setUint32(14, 1, little)
    v.setUint32(18, 26, little)
    v.setUint16(26, 1, little)
    v.setUint16(28, 0xa001, little)
    v.setUint16(30, 3, little)
    v.setUint32(32, 1, little)
    v.setUint16(36, color, little)
    return segment(0xe1, bytes(text('Exif\0\0'), tiff))
}

describe('browser color metadata inspection', () => {
    it('reports missing metadata without inventing an embedded sRGB profile', async () => {
        const result = await inspect(png())
        expect(result.colorSpace).toBe('No color space declared')
        expect(result.evidence).toContain('missing profile cannot be recovered')
        expect(result.details).toContainEqual({label: 'Dimensions', value: '320 × 180'})
    })

    it.each([0, 1, 2, 3])('reads a PNG sRGB declaration and rendering intent %s', async (intent) => {
        const result = await inspect(png(chunk('sRGB', new Uint8Array([intent]))))
        expect(result.colorSpace).toBe('sRGB')
        expect(result.details.some((item) => item.label === 'PNG rendering intent')).toBe(true)
    })

    it.each([
        [1, 13, 'sRGB'],
        [12, 13, 'Display P3'],
        [9, 16, 'Rec. 2020 / BT.2100'],
        [2, 2, 'Other color space declared by cICP'],
    ])('reads cICP %s / %s as %s', async (primaries, transfer, expected) => {
        const result = await inspect(png(chunk('cICP', new Uint8Array([Number(primaries), Number(transfer), 0, 1]))))
        expect(result.colorSpace).toBe(expected)
    })

    it('gives cICP priority and still reports embedded ICC details', async () => {
        const result = await inspect(
            png(iccp(icc('sRGB')), chunk('sRGB', new Uint8Array([0])), chunk('cICP', new Uint8Array([12, 13, 0, 1]))),
        )
        expect(result.colorSpace).toBe('Display P3')
        expect(result.details).toContainEqual({label: 'ICC color model', value: 'RGB'})
        expect(result.warnings[0]).toContain('Both ICC and sRGB')
    })

    it.each(['Display P3', 'Adobe RGB (1998)', 'ProPhoto RGB', '<script>arbitrary profile name</script>'])(
        'reads the actual ICC description %s',
        async (name) => {
            const result = await inspect(png(iccp(icc(name))))
            expect(result.colorSpace).toBe(`${name} (embedded ICC profile)`)
            expect(result.details).toContainEqual({label: 'ICC version', value: '4.3.0'})
            expect(result.details).toContainEqual({label: 'PNG profile label', value: 'Artwork'})
        },
    )

    it.each(['en', 'fr'])('reads ICC multilingual text with %s as its language', async (language) => {
        expect((await inspect(png(iccp(icc('Écran P3', 'mluc', language))))).colorSpace).toContain('Écran P3')
    })

    it('identifies the compact P3 name while retaining the stored description', async () => {
        const result = await inspect(jpeg(app2(icc('sP3C'))))
        expect(result.colorSpace).toBe('Display P3 (embedded ICC profile)')
        expect(result.details).toContainEqual({label: 'ICC profile description', value: 'sP3C'})
    })

    it('reports unnamed ICC profiles and unknown rendering intents', async () => {
        const profile = icc()
        profile.set(u32(0), 128)
        profile.set(u32(99), 64)
        const result = await inspect(png(iccp(profile)))
        expect(result.colorSpace).toBe('Embedded RGB ICC profile')
        expect(result.details).toContainEqual({label: 'ICC rendering intent', value: 'Unknown (99)'})
    })

    it('reports gamma/chromaticities without assuming they identify sRGB', async () => {
        const result = await inspect(png(chunk('gAMA', u32(45455)), chunk('cHRM', new Uint8Array(32))))
        expect(result.colorSpace).toBe('Custom or incomplete PNG color metadata')
        expect(result.details).toContainEqual({label: 'PNG gamma', value: '0.45455'})
    })

    it.each([
        bytes(text('Bad\0'), new Uint8Array([1, 0])),
        bytes(text('Bad\0'), new Uint8Array([0, 0])),
        bytes(text('Bad\0'), new Uint8Array([0]), deflateSync(new Uint8Array(150))),
    ])('keeps an unreadable ICC distinct from an untagged image', async (data) => {
        const result = await inspect(png(chunk('iCCP', data)))
        expect(result.colorSpace).toBe('Embedded ICC profile could not be read')
        expect(result.warnings[0]).toContain('No color space was assumed')
    })

    it('bounds profile decompression', async () => {
        const result = await inspect(png(iccp(new Uint8Array(4 * 1024 * 1024 + 1))))
        expect(result.warnings[0]).toContain('too large')
    })

    it('reassembles JPEG ICC segments in sequence order', async () => {
        const profile = icc('Display P3', 'mluc')
        const result = await inspect(jpeg(app2(profile.subarray(90), 2, 2), exif(), app2(profile.subarray(0, 90), 1, 2)))
        expect(result.colorSpace).toBe('Display P3 (embedded ICC profile)')
        expect(result.details).toContainEqual({label: 'EXIF ColorSpace', value: 'sRGB (1)'})
        expect(result.evidence).not.toContain('EXIF declares')
    })

    it.each([true, false])('reads EXIF with little-endian = %s', async (little) => {
        expect((await inspect(jpeg(exif(1, little)))).colorSpace).toBe('sRGB (EXIF declaration)')
    })

    it.each([65535, 2])('does not confuse EXIF value %s with an ICC profile', async (color) => {
        const result = await inspect(jpeg(exif(color)))
        expect(result.colorSpace).toBe('No color space declared')
        expect(result.details.find((item) => item.label === 'EXIF ColorSpace')?.value).toContain(String(color))
    })

    it('does not label untagged four-component JPEG as sRGB', async () => {
        const image = jpeg()
        image[11] = 4
        expect((await inspect(image)).colorSpace).toBe('Unknown multi-component JPEG color space')
    })

    it('survives malformed EXIF, marker fill bytes and standalone markers', async () => {
        const image = jpeg(segment(0xe1, text('Exif\0\0bad')))
        const result = await inspect(bytes(image.subarray(0, 2), new Uint8Array([255, 1, 255, 208, 255]), image.subarray(2)))
        expect(result.warnings).toEqual(['EXIF metadata could not be read.'])
    })

    it.each([
        jpeg(app2(icc(), 0, 1)),
        jpeg(app2(icc(), 1, 2)),
        jpeg(app2(icc()), app2(icc())),
        jpeg(app2(icc(), 1, 2), app2(icc(), 2, 3)),
        bytes(new Uint8Array([255, 216, 1])),
        bytes(new Uint8Array([255, 216, 255, 225, 0, 1])),
        bytes(new Uint8Array([255, 216, 255, 217])),
    ])('rejects malformed or incomplete JPEG metadata', async (image) => {
        await expect(inspect(image)).rejects.toThrow()
    })

    it.each([
        png(chunk('sRGB', new Uint8Array([4]))),
        png(chunk('sRGB', new Uint8Array())),
        png(chunk('cICP', new Uint8Array([12, 13, 1, 1]))),
        png(chunk('cICP', new Uint8Array([12, 13, 0, 0]))),
        png(chunk('cHRM', new Uint8Array(4))),
        png(chunk('gAMA', new Uint8Array(1))),
        png(chunk('sRGB', new Uint8Array([0])), chunk('sRGB', new Uint8Array([0]))),
        png().subarray(0, 20),
        png().subarray(0, 33),
    ])('rejects malformed PNG metadata', async (image) => {
        await expect(inspect(image)).rejects.toThrow()
    })

    it('rejects unsupported files and oversized inputs before reading', async () => {
        await expect(inspect(text('GIF89a'))).rejects.toThrow('PNG and JPEG')
        await expect(
            inspectColorFile({
                size: MAX_COLOR_FILE_BYTES + 1,
                arrayBuffer: () => {
                    throw new Error('Should not read')
                },
            }),
        ).rejects.toThrow('50 MB')
    })

    it('rejects PNGs without usable dimensions or an IHDR', async () => {
        const zeroWidth = new Uint8Array(header)
        zeroWidth.set(u32(0))
        const signature = png().subarray(0, 8)
        await expect(inspect(bytes(signature, chunk('IEND', new Uint8Array())))).rejects.toThrow('PNG header')
        await expect(inspect(bytes(signature, chunk('IHDR', zeroWidth), chunk('IEND', new Uint8Array())))).rejects.toThrow('PNG header')
    })

    it('treats EXIF with no color declaration as unknown', async () => {
        const noPointer = exif()
        noPointer[20] = 0
        expect((await inspect(jpeg(noPointer))).colorSpace).toBe('No color space declared')
        const noColor = exif()
        noColor[38] = 0
        expect((await inspect(jpeg(noColor))).colorSpace).toBe('No color space declared')
    })
})
