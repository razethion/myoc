import {describe, expect, it} from 'vitest'
import {fallbackAvatarDataUrl} from './avatar'

describe('fallbackAvatarDataUrl', () => {
    it('creates a local SVG avatar from the first character', () => {
        const dataUrl = fallbackAvatarDataUrl('nova')
        const svg = decodeURIComponent(dataUrl.slice(dataUrl.indexOf(',') + 1))

        expect(dataUrl.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true)
        expect(svg).toContain('>N</text>')
        expect(svg).toContain('fill="#ccc"')
        expect(svg).toContain('fill="#000"')
    })

    it.each([
        ['&', '&amp;'],
        ['<', '&lt;'],
        ['>', '&gt;'],
        ['"', '&quot;'],
        ["'", '&apos;'],
    ])('escapes the avatar initial %s as text', (name, entity) => {
        const svg = decodeURIComponent(fallbackAvatarDataUrl(name).split(',', 2)[1] ?? '')

        expect(svg).toContain(`>${entity}</text>`)
    })

    it.each([
        ['r', 'R'],
        ['', 'U'],
    ])('uses fallback %s for a blank name', (fallback, initial) => {
        const svg = decodeURIComponent(fallbackAvatarDataUrl(' ', fallback).split(',', 2)[1] ?? '')

        expect(svg).toContain(`>${initial}</text>`)
    })
})
