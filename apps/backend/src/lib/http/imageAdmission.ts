const ADMISSION_TOKEN_TTL_MS = 55_000
const ADMISSION_TOKEN_RENEWAL_TTL_MS = 5 * 60_000
const ADMISSION_TOKEN_OPERATION_MAX_LENGTH = 64
const ADMISSION_TOKEN_SUBJECT_MAX_LENGTH = 200
const ADMISSION_TOKEN_SOURCE_HASH_MAX_LENGTH = 64

type ImageAdmissionKind = 'admission' | 'overflow'

type ImageAdmissionPayload = {
    kind: ImageAdmissionKind
    operation: string
    subject: string
    expiresAt: number
    nonce: string
    sourceHash?: string
    renewableUntil?: number
}

type VerifiedImageAdmissionPayload = {
    kind: ImageAdmissionKind
    operation: string
    subject: string
    expiresAt: number
    nonce: string
    sourceHash?: string
    renewableUntil?: number
}

type ImageTokenVerification = {
    nonce: string
    subject: string
    sourceHash: string | null
}

function base64UrlEncode(bytes: Uint8Array): string {
    let binary = ''

    for (const byte of bytes) {
        binary += String.fromCharCode(byte)
    }

    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlDecode(value: string): Uint8Array | null {
    try {
        const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (value.length % 4)) % 4)
        const binary = atob(padded)
        return Uint8Array.from(binary, (character) => character.charCodeAt(0))
    } catch {
        return null
    }
}

async function importAdmissionKey(secret: string): Promise<CryptoKey> {
    const keyBytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`myoc-image-admission:${secret}`))
    return await crypto.subtle.importKey('raw', keyBytes, {name: 'HMAC', hash: 'SHA-256'}, false, ['sign', 'verify'])
}

export async function digestImageSourceUrl(sourceUrl: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sourceUrl))
    return base64UrlEncode(new Uint8Array(digest))
}

async function createImageToken(
    secret: string,
    kind: ImageAdmissionKind,
    operation: string,
    subject: string,
    sourceHash?: string,
    renewableUntil?: number,
): Promise<string> {
    if (!secret) {
        throw new Error('Image processing admission signing secret is unavailable')
    }

    const payload: ImageAdmissionPayload = {
        kind,
        operation,
        subject,
        expiresAt: Date.now() + ADMISSION_TOKEN_TTL_MS,
        nonce: crypto.randomUUID(),
    }

    if (sourceHash) {
        payload.sourceHash = sourceHash
    }

    if (renewableUntil !== undefined) {
        payload.renewableUntil = renewableUntil
    }

    const encodedPayload = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)))
    const key = await importAdmissionKey(secret)
    const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encodedPayload))
    return `${encodedPayload}.${base64UrlEncode(new Uint8Array(signature))}`
}

export async function createImageAdmissionToken(
    secret: string,
    operation: string,
    subject: string,
    sourceHash?: string,
    renewableUntil = Date.now() + ADMISSION_TOKEN_RENEWAL_TTL_MS,
): Promise<string> {
    return await createImageToken(secret, 'admission', operation, subject, sourceHash, renewableUntil)
}

export async function createImageOverflowToken(secret: string, operation: string, subject: string, sourceHash?: string): Promise<string> {
    return await createImageToken(secret, 'overflow', operation, subject, sourceHash)
}

function isValidTokenKind(value: unknown): value is ImageAdmissionKind {
    return value === 'admission' || value === 'overflow'
}

function isValidTokenString(value: unknown, maxLength: number): value is string {
    return typeof value === 'string' && value.length > 0 && value.length <= maxLength
}

function isValidFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value)
}

function parseVerifiedImagePayload(payload: unknown): VerifiedImageAdmissionPayload | null {
    if (!payload || typeof payload !== 'object') {
        return null
    }

    const record = payload as Record<string, unknown>
    const sourceHashValid = record.sourceHash === undefined || isValidTokenString(record.sourceHash, ADMISSION_TOKEN_SOURCE_HASH_MAX_LENGTH)
    const renewableValid = record.renewableUntil === undefined || isValidFiniteNumber(record.renewableUntil)

    if (
        !isValidTokenKind(record.kind) ||
        !isValidTokenString(record.operation, ADMISSION_TOKEN_OPERATION_MAX_LENGTH) ||
        !isValidTokenString(record.subject, ADMISSION_TOKEN_SUBJECT_MAX_LENGTH) ||
        !isValidFiniteNumber(record.expiresAt) ||
        !isValidTokenString(record.nonce, 200) ||
        !sourceHashValid ||
        !renewableValid
    ) {
        return null
    }

    return {
        kind: record.kind,
        operation: record.operation,
        subject: record.subject,
        expiresAt: record.expiresAt,
        nonce: record.nonce,
        sourceHash: record.sourceHash as string | undefined,
        renewableUntil: record.renewableUntil as number | undefined,
    }
}

async function decodeVerifiedImageToken(secret: string, token: string): Promise<VerifiedImageAdmissionPayload | null> {
    if (!secret) {
        return null
    }

    const separator = token.indexOf('.')
    if (separator <= 0 || separator !== token.lastIndexOf('.')) {
        return null
    }

    const encodedPayload = token.slice(0, separator)
    const encodedSignature = token.slice(separator + 1)
    const signature = base64UrlDecode(encodedSignature)
    const payloadBytes = base64UrlDecode(encodedPayload)

    if (!signature || !payloadBytes) {
        return null
    }

    try {
        const key = await importAdmissionKey(secret)
        const valid = await crypto.subtle.verify('HMAC', key, signature, new TextEncoder().encode(encodedPayload))
        if (!valid) {
            return null
        }

        return parseVerifiedImagePayload(JSON.parse(new TextDecoder().decode(payloadBytes)))
    } catch {
        return null
    }
}

async function verifyImageToken(
    secret: string,
    token: string,
    kind: ImageAdmissionKind,
    operation: string,
): Promise<ImageTokenVerification | null> {
    const record = await decodeVerifiedImageToken(secret, token)
    const now = Date.now()

    if (
        !record ||
        record.kind !== kind ||
        record.operation !== operation ||
        record.expiresAt <= now ||
        record.expiresAt > now + ADMISSION_TOKEN_TTL_MS + 5_000
    ) {
        return null
    }

    return {nonce: record.nonce, subject: record.subject, sourceHash: record.sourceHash ?? null}
}

export async function verifyImageAdmissionToken(secret: string, token: string, operation: string): Promise<ImageTokenVerification | null> {
    return await verifyImageToken(secret, token, 'admission', operation)
}

export async function verifyImageOverflowToken(secret: string, token: string, operation: string): Promise<ImageTokenVerification | null> {
    return await verifyImageToken(secret, token, 'overflow', operation)
}

export async function verifyImageRenewalToken(
    secret: string,
    token: string,
    operation: string,
    subject: string,
    sourceHash: string | null,
): Promise<{nonce: string; renewableUntil: number} | null> {
    const record = await decodeVerifiedImageToken(secret, token)
    const now = Date.now()

    if (
        record?.kind !== 'admission' ||
        record.operation !== operation ||
        record.subject !== subject ||
        (record.sourceHash ?? null) !== sourceHash ||
        record.renewableUntil === undefined ||
        record.renewableUntil <= now ||
        record.renewableUntil < record.expiresAt
    ) {
        return null
    }

    return {nonce: record.nonce, renewableUntil: record.renewableUntil}
}
