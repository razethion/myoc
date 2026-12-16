import {describe, expect, it} from 'vitest'
import {clearGalleryBindings} from './galleryBindings.mjs'

type FakeElement = {
    dataset: Record<string, string>
    closest: () => FakeElement | null
}

function fakeElement(dataset: Record<string, string>, closest?: () => FakeElement | null): FakeElement {
    return {
        closest: () => closest?.() ?? null,
        dataset,
    }
}

function fakeDocument(options: {
    lightbox?: FakeElement | null
    contextMenu?: FakeElement | null
    panels?: FakeElement[]
    images?: FakeElement[]
}): Document {
    return {
        getElementById: (id: string) => {
            if (id === 'gallery-lightbox') return options.lightbox ?? null
            if (id === 'gallery-context-menu') return options.contextMenu ?? null
            return null
        },
        querySelectorAll: (selector: string) => {
            if (selector === '[data-gallery-tab-panel]') return options.panels ?? []
            if (selector === '.gallery-image') return options.images ?? []
            return []
        },
    } as unknown as Document
}

describe('clearGalleryBindings', () => {
    it('clears controller binding flags while preserving unrelated element data', () => {
        const media = fakeElement({lightboxBound: 'true', nsfwToggleTarget: 'true'})
        const imageWithMedia = fakeElement(
            {
                mediaId: 'media-1:sfw',
                loadingBound: 'true',
                longPressTriggered: 'true',
            },
            () => media,
        )
        const standaloneImage = fakeElement({loadingBound: 'true', longPressTriggered: 'true'})
        const lightbox = fakeElement({lightboxState: 'lightbox-state', controlsBound: 'true'})
        const contextMenu = fakeElement({bound: 'true'})
        const panels = [fakeElement({galleryTabActivated: 'true', galleryTabPanel: 'default'})]

        clearGalleryBindings(
            fakeDocument({
                contextMenu,
                images: [imageWithMedia, standaloneImage],
                lightbox,
                panels,
            }),
        )

        expect(media.dataset).toEqual({nsfwToggleTarget: 'true'})
        expect(imageWithMedia.dataset).toEqual({mediaId: 'media-1:sfw'})
        expect(standaloneImage.dataset).toEqual({})
        expect(lightbox.dataset).toEqual({lightboxState: 'lightbox-state'})
        expect(contextMenu.dataset).toEqual({})
        expect(panels[0]?.dataset).toEqual({galleryTabPanel: 'default'})
    })

    it('ignores documents without the lightbox or context menu', () => {
        const image = fakeElement({loadingBound: 'true'})

        expect(() => clearGalleryBindings(fakeDocument({images: [image]}))).not.toThrow()
        expect(image.dataset).toEqual({})
    })
})
