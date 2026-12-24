const ADMISSION_TOKEN_TTL_MS = 55_000
const ADMISSION_TOKEN_OPERATION_MAX_LENGTH = 64
const ADMISSION_TOKEN_SUBJECT_MAX_LENGTH = 200

type ImageAdmissionKind = 'admission' | 'overflow'

type ImageAdmissionPayload = {
    kind: ImageAdmissionKind
    operation: string
    subject: string
    expiresAt: number
    nonce: string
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

async function createImageToken(secret: string, kind: ImageAdmissionKind, operation: string, subject: string): Promise<string> {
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
    const encodedPayload = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)))
    const key = await importAdmissionKey(secret)
    const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encodedPayload))
    return `${encodedPayload}.${base64UrlEncode(new Uint8Array(signature))}`
}

export async function createImageAdmissionToken(secret: string, operation: string, subject: string): Promise<string> {
    return await createImageToken(secret, 'admission', operation, subject)
}

export async function createImageOverflowToken(secret: string, operation: string, subject: string): Promise<string> {
    return await createImageToken(secret, 'overflow', operation, subject)
}

async function verifyImageToken(
    secret: string,
    token: string,
    kind: ImageAdmissionKind,
    operation: string,
    expectedSubject?: string,
): Promise<{nonce: string; subject: string} | null> {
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

    let valid: boolean

    try {
        const key = await importAdmissionKey(secret)
        valid = await crypto.subtle.verify('HMAC', key, signature, new TextEncoder().encode(encodedPayload))
    } catch {
        return null
    }

    if (!valid) {
        return null
    }

    let payload: unknown

    try {
        payload = JSON.parse(new TextDecoder().decode(payloadBytes))
    } catch {
        return null
    }

    if (!payload || typeof payload !== 'object') {
        return null
    }

    const record = payload as Partial<ImageAdmissionPayload>
    const now = Date.now()

    if (
        record.kind !== kind ||
        typeof record.operation !== 'string' ||
        record.operation.length > ADMISSION_TOKEN_OPERATION_MAX_LENGTH ||
        record.operation !== operation ||
        typeof record.subject !== 'string' ||
        record.subject.length === 0 ||
        record.subject.length > ADMISSION_TOKEN_SUBJECT_MAX_LENGTH ||
        (expectedSubject !== undefined && record.subject !== expectedSubject) ||
        typeof record.expiresAt !== 'number' ||
        !Number.isFinite(record.expiresAt) ||
        record.expiresAt <= now ||
        record.expiresAt > now + ADMISSION_TOKEN_TTL_MS + 5_000 ||
        typeof record.nonce !== 'string' ||
        record.nonce.length === 0
    ) {
        return null
    }

    return {nonce: record.nonce, subject: record.subject}
}

export async function verifyImageAdmissionToken(
    secret: string,
    token: string,
    operation: string,
): Promise<{nonce: string; subject: string} | null> {
    return await verifyImageToken(secret, token, 'admission', operation)
}

export async function verifyImageOverflowToken(
    secret: string,
    token: string,
    operation: string,
): Promise<{nonce: string; subject: string} | null> {
    return await verifyImageToken(secret, token, 'overflow', operation)
}
