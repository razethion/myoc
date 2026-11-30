export const MAX_COLOR_FILE_BYTES = 50 * 1024 * 1024
const MAX_PROFILE_BYTES = 4 * 1024 * 1024
const INTENTS = ['Perceptual', 'Relative colorimetric', 'Saturation', 'Absolute colorimetric']

export type ColorInspection = {
    format: 'PNG' | 'JPEG'
    colorSpace: string
    evidence: string
    details: {label: string; value: string}[]
    warnings: string[]
}

function view(bytes: Uint8Array, offset: number, size: number): DataView {
    if (offset < 0 || offset + size > bytes.length) throw new Error('The file contains truncated or invalid metadata.')
    return new DataView(bytes.buffer, bytes.byteOffset + offset, size)
}

function ascii(bytes: Uint8Array, offset: number, size: number): string {
    view(bytes, offset, size)
    return new TextDecoder('latin1')
        .decode(bytes.subarray(offset, offset + size))
        .replace(/\0.*$/s, '')
        .trim()
}

function uint32(bytes: Uint8Array, offset: number): number {
    return view(bytes, offset, 4).getUint32(0)
}

function detail(result: ColorInspection, label: string, value: string | number): void {
    result.details.push({label, value: String(value)})
}

function multilingualDescription(tag: Uint8Array): string {
    const records = uint32(tag, 8)
    const recordSize = uint32(tag, 12)
    if (records < 1 || records > 128 || recordSize < 12) throw new Error('Invalid ICC description.')
    view(tag, 16, records * recordSize)
    let record = 16
    for (let n = 0; n < records; n++) {
        if (ascii(tag, 16 + n * recordSize, 2) === 'en') {
            record = 16 + n * recordSize
            break
        }
    }
    const textLength = uint32(tag, record + 4)
    const textOffset = uint32(tag, record + 8)
    if (textLength % 2 !== 0) throw new Error('Invalid ICC description text.')
    view(tag, textOffset, textLength)
    return new TextDecoder('utf-16be').decode(tag.subarray(textOffset, textOffset + Math.min(textLength, 1024))).trim()
}

function profileDescription(bytes: Uint8Array): string {
    const count = uint32(bytes, 128)
    if (count > 512) throw new Error('Too many ICC tags.')
    view(bytes, 132, count * 12)
    for (let i = 0; i < count; i++) {
        const entry = 132 + i * 12
        const offset = uint32(bytes, entry + 4)
        const length = uint32(bytes, entry + 8)
        view(bytes, offset, length)
        if (ascii(bytes, entry, 4) !== 'desc') continue
        const tag = bytes.subarray(offset, offset + length)
        const type = ascii(tag, 0, 4)
        if (type === 'desc') {
            return ascii(tag, 12, Math.min(uint32(tag, 8), 512))
        }
        if (type === 'mluc') return multilingualDescription(tag)
    }
    return ''
}

function readProfile(bytes: Uint8Array, result: ColorInspection): void {
    const size = uint32(bytes, 0)
    if (size < 132 || size > bytes.length || size > MAX_PROFILE_BYTES || ascii(bytes, 36, 4) !== 'acsp') {
        throw new Error('Invalid ICC profile.')
    }
    const profile = bytes.subarray(0, size)
    const description = profileDescription(profile)
    const model = ascii(profile, 16, 4)
    // Little CMS's compact Display P3 profile uses this abbreviated description.
    const label = description === 'sP3C' ? 'Display P3' : description
    result.colorSpace = label ? `${label} (embedded ICC profile)` : `Embedded ${model} ICC profile`
    result.evidence = 'An ICC profile is embedded. Its description is reported as stored in the file.'
    detail(result, 'ICC profile description', description || 'Not provided')
    detail(result, 'ICC color model', model)
    detail(result, 'ICC version', `${profile[8]}.${(profile[9] as number) >> 4}.${(profile[9] as number) & 15}`)
    detail(result, 'ICC profile size', `${size.toLocaleString()} bytes`)
    const intent = uint32(profile, 64)
    detail(result, 'ICC rendering intent', INTENTS[intent] ?? `Unknown (${intent})`)
}

async function inflateProfile(bytes: Uint8Array): Promise<Uint8Array> {
    // Read incrementally so a compressed profile cannot expand without a bound.
    const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new DecompressionStream('deflate'))
    const reader = stream.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
        const next = await reader.read()
        if (next.done) break
        size += next.value.length
        if (size > MAX_PROFILE_BYTES) {
            await reader.cancel()
            throw new Error('Embedded ICC profile exceeds the inspection limit.')
        }
        chunks.push(next.value)
    }
    const output = new Uint8Array(size)
    let offset = 0
    for (const chunk of chunks) {
        output.set(chunk, offset)
        offset += chunk.length
    }
    return output
}

function readCicp(bytes: Uint8Array, result: ColorInspection): void {
    if (bytes.length !== 4 || bytes[2] !== 0 || bytes[3] !== 1) throw new Error('Invalid PNG cICP metadata.')
    const primaries = bytes[0]
    const transfer = bytes[1]
    if (primaries === 1 && transfer === 13) result.colorSpace = 'sRGB'
    else if (primaries === 12 && transfer === 13) result.colorSpace = 'Display P3'
    else if (primaries === 9 && [14, 15, 16, 18].includes(transfer as number)) result.colorSpace = 'Rec. 2020 / BT.2100'
    else result.colorSpace = 'Other color space declared by cICP'
    result.evidence = 'PNG cICP color declaration (takes precedence over ICC and other PNG color tags).'
    detail(result, 'cICP primaries / transfer / matrix / full range', Array.from(bytes).join(' / '))
}

function pngChunks(bytes: Uint8Array): Map<string, Uint8Array> {
    let offset = 8
    const chunks = new Map<string, Uint8Array>()
    let ended = false
    while (offset < bytes.length) {
        const size = uint32(bytes, offset)
        const type = ascii(bytes, offset + 4, 4)
        view(bytes, offset + 8, size + 4)
        if (['IHDR', 'iCCP', 'cICP', 'sRGB', 'gAMA', 'cHRM'].includes(type)) {
            if (chunks.has(type)) throw new Error(`The PNG contains duplicate ${type} metadata.`)
            chunks.set(type, bytes.subarray(offset + 8, offset + 8 + size))
        }
        offset += size + 12
        if (type === 'IEND') {
            ended = true
            break
        }
    }
    if (!ended) throw new Error('The PNG end marker is missing.')
    return chunks
}

async function readPng(bytes: Uint8Array, result: ColorInspection): Promise<void> {
    const chunks = pngChunks(bytes)
    const header = chunks.get('IHDR')
    if (header?.length !== 13 || uint32(header, 0) === 0 || uint32(header, 4) === 0) {
        throw new Error('The PNG header or end marker is missing or invalid.')
    }
    detail(result, 'Dimensions', `${uint32(header, 0)} × ${uint32(header, 4)}`)
    detail(result, 'Bit depth', `${header[8]} bits per sample`)
    const models: Record<number, string> = {0: 'Grayscale', 2: 'RGB', 3: 'Indexed RGB', 4: 'Grayscale with alpha', 6: 'RGB with alpha'}
    detail(result, 'Pixel format', models[header[9] as number] ?? 'Unknown PNG color type')
    const gamma = chunks.get('gAMA')
    if (gamma) detail(result, 'PNG gamma', uint32(gamma, 0) / 100000)
    const chromaticities = chunks.get('cHRM')
    if (chromaticities) {
        if (chromaticities.length !== 32) throw new Error('Invalid PNG chromaticities.')
        detail(
            result,
            'PNG white / red / green / blue xy',
            Array.from({length: 8}, (_, i) => uint32(chromaticities, i * 4) / 100000).join(' / '),
        )
    }
    await readPngColor(chunks, result)
}

async function readPngIcc(icc: Uint8Array, result: ColorInspection): Promise<void> {
    result.colorSpace = 'Embedded ICC profile could not be read'
    result.evidence = 'PNG iCCP chunk found; color space is unknown until its profile can be read.'
    try {
        const separator = icc.indexOf(0)
        if (separator < 1 || separator > 79 || icc[separator + 1] !== 0) throw new Error('Invalid iCCP header.')
        detail(result, 'PNG profile label', ascii(icc, 0, separator))
        readProfile(await inflateProfile(icc.subarray(separator + 2)), result)
    } catch {
        result.warnings.push(
            'The embedded ICC profile is invalid, too large, or could not be decompressed in this browser. No color space was assumed.',
        )
    }
}

async function readPngColor(chunks: Map<string, Uint8Array>, result: ColorInspection): Promise<void> {
    const icc = chunks.get('iCCP')
    const srgb = chunks.get('sRGB')
    if (icc) {
        await readPngIcc(icc, result)
    } else if (srgb) {
        if (srgb.length !== 1 || (srgb[0] as number) > 3) throw new Error('Invalid PNG sRGB declaration.')
        result.colorSpace = 'sRGB'
        result.evidence = 'Explicit PNG sRGB declaration.'
        detail(result, 'PNG rendering intent', INTENTS[srgb[0] as number] as string)
    } else if (chunks.has('gAMA') || chunks.has('cHRM')) {
        result.colorSpace = 'Custom or incomplete PNG color metadata'
        result.evidence = 'Gamma and/or chromaticities are present, but no named profile is declared.'
    }
    if (icc && srgb) result.warnings.push('Both ICC and sRGB declarations are present. ICC takes precedence unless cICP is present.')
    const cicp = chunks.get('cICP')
    if (cicp) readCicp(cicp, result)
}

function readExif(bytes: Uint8Array): number | undefined {
    const tiff = bytes.subarray(6)
    const order = ascii(tiff, 0, 2)
    if (order !== 'II' && order !== 'MM') throw new Error('Invalid EXIF byte order.')
    const little = order === 'II'
    const short = (offset: number) => view(tiff, offset, 2).getUint16(0, little)
    const long = (offset: number) => view(tiff, offset, 4).getUint32(0, little)
    if (short(2) !== 42) throw new Error('Invalid EXIF TIFF header.')
    const find = (offset: number, tag: number, type: number): number | undefined => {
        const count = short(offset)
        if (count > 256) throw new Error('Too many EXIF entries.')
        view(tiff, offset + 2, count * 12)
        for (let i = 0; i < count; i++) {
            const entry = offset + 2 + i * 12
            if (short(entry) === tag && short(entry + 2) === type && long(entry + 4) === 1) {
                return type === 3 ? short(entry + 8) : long(entry + 8)
            }
        }
        return undefined
    }
    const exif = find(long(4), 0x8769, 4)
    return exif === undefined ? undefined : find(exif, 0xa001, 3)
}

function* jpegSegments(bytes: Uint8Array): Generator<{marker: number; data: Uint8Array}> {
    let offset = 2
    while (offset < bytes.length) {
        if (bytes[offset++] !== 0xff) throw new Error('Invalid JPEG marker.')
        while (bytes[offset] === 0xff) offset++
        const marker = view(bytes, offset++, 1).getUint8(0)
        if (marker === 0xda || marker === 0xd9) break
        if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue
        const size = view(bytes, offset, 2).getUint16(0)
        if (size < 2) throw new Error('Invalid JPEG segment length.')
        view(bytes, offset, size)
        const data = bytes.subarray(offset + 2, offset + size)
        offset += size
        yield {marker, data}
    }
}

type JpegMetadata = {profiles: Map<number, Uint8Array>; total: number; exifColor?: number; components: number}

function collectJpegProfile(data: Uint8Array, state: JpegMetadata): void {
    const sequence = view(data, 12, 2).getUint8(0)
    const count = data[13] as number
    if (sequence < 1 || sequence > count || state.profiles.has(sequence) || (state.total !== 0 && state.total !== count)) {
        throw new Error('The JPEG ICC profile segments are inconsistent.')
    }
    state.total = count
    state.profiles.set(sequence, data.subarray(14))
}

function collectJpegMetadata(bytes: Uint8Array, result: ColorInspection): JpegMetadata {
    const state: JpegMetadata = {profiles: new Map(), total: 0, components: 0}
    for (const {marker, data} of jpegSegments(bytes)) {
        if (marker === 0xe2 && data.length >= 12 && ascii(data, 0, 12) === 'ICC_PROFILE') {
            collectJpegProfile(data, state)
        }
        if (marker === 0xe1 && data.length >= 6 && ascii(data, 0, 6) === 'Exif') {
            try {
                state.exifColor = readExif(data)
            } catch {
                result.warnings.push('EXIF metadata could not be read.')
            }
        }
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
            view(data, 0, 6)
            detail(result, 'Dimensions', `${view(data, 3, 2).getUint16(0)} × ${view(data, 1, 2).getUint16(0)}`)
            detail(result, 'Bit depth', `${data[0]} bits per sample`)
            state.components = data[5] as number
            detail(result, 'JPEG components', state.components)
        }
    }
    if (state.components === 0) throw new Error('The JPEG image header is missing.')
    return state
}

function assembleJpegProfile(profiles: Map<number, Uint8Array>, total: number): Uint8Array {
    if (profiles.size !== total) throw new Error('The JPEG embedded ICC profile is incomplete.')
    const size = Array.from(profiles.values()).reduce((sum, chunk) => sum + chunk.length, 0)
    if (size > MAX_PROFILE_BYTES) throw new Error('The embedded ICC profile exceeds the inspection limit.')
    const profile = new Uint8Array(size)
    let cursor = 0
    for (let i = 1; i <= total; i++) {
        const chunk = profiles.get(i) as Uint8Array
        profile.set(chunk, cursor)
        cursor += chunk.length
    }
    return profile
}

function readJpeg(bytes: Uint8Array, result: ColorInspection): void {
    const {profiles, total, exifColor, components} = collectJpegMetadata(bytes, result)
    if (exifColor !== undefined) {
        detail(
            result,
            'EXIF ColorSpace',
            exifColor === 1 ? 'sRGB (1)' : exifColor === 65535 ? 'Uncalibrated (65535)' : `Unrecognized (${exifColor})`,
        )
        if (exifColor === 1) {
            result.colorSpace = 'sRGB (EXIF declaration)'
            result.evidence = 'EXIF declares sRGB; no ICC profile was found.'
        }
    }
    if (total) {
        readProfile(assembleJpegProfile(profiles, total), result)
    } else if (components > 3 && exifColor !== 1) {
        result.colorSpace = 'Unknown multi-component JPEG color space'
        result.evidence = 'No ICC profile was found. This may be CMYK or YCCK; sRGB cannot safely describe these components.'
    }
}

export async function inspectColorFile(file: Pick<File, 'size' | 'arrayBuffer'>): Promise<ColorInspection> {
    if (file.size > MAX_COLOR_FILE_BYTES) throw new Error('Choose a PNG or JPEG smaller than 50 MB.')
    const bytes = new Uint8Array(await file.arrayBuffer())
    const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10]
    const isPng = pngSignature.every((value, i) => bytes[i] === value)
    const isJpeg = bytes[0] === 255 && bytes[1] === 216
    if (!isPng && !isJpeg) throw new Error('This checker supports PNG and JPEG files only.')
    const result: ColorInspection = {
        format: isPng ? 'PNG' : 'JPEG',
        colorSpace: 'No color space declared',
        evidence:
            'No supported color-space declaration was found. Browsers generally assume sRGB for untagged RGB images; a missing profile cannot be recovered from the pixels.',
        details: [],
        warnings: [],
    }
    if (isPng) await readPng(bytes, result)
    else readJpeg(bytes, result)
    return result
}
