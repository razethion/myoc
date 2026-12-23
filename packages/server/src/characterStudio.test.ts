import {describe, expect, it, vi} from 'vitest'
import {getUploadedImageCount} from './characterStudio'

function fakeDb(row: {uploaded_image_count: number | null} | null) {
    const first = vi.fn(async () => row)
    const bind = vi.fn(() => ({first}))
    const prepare = vi.fn(() => ({bind}))
    return {db: {prepare} as unknown as Parameters<typeof getUploadedImageCount>[0], prepare, bind, first}
}

describe('getUploadedImageCount', () => {
    it('returns the counted images for the user', async () => {
        const {db, bind} = fakeDb({uploaded_image_count: 7})
        await expect(getUploadedImageCount(db, 'user-1')).resolves.toBe(7)
        expect(bind).toHaveBeenCalledWith('user-1')
    })

    it('falls back to zero when the database gives no usable count', async () => {
        await expect(getUploadedImageCount(fakeDb({uploaded_image_count: null}).db, 'user-1')).resolves.toBe(0)
        await expect(getUploadedImageCount(fakeDb(null).db, 'user-1')).resolves.toBe(0)
    })
})
