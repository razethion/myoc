import {absoluteUrl, compactDescription, formatCount, homePageDescription} from '@myoc/server/pageMeta'
import {
    createNsfwDisplayVariant,
    createSafeMediaDisplay,
    createSfwDisplayVariant,
    displayMediaFor,
    galleryTabsForPage,
    hiddenNsfwPlaceholderUrl,
    imageAltForArtist,
    positiveDimension,
    preferredArtist,
    profileImageFor,
    selectDisplayVariant,
    shouldForceGalleryRowFullWidth,
    visualRowsForTab,
} from '@myoc/server/profileGallery'
import type {ProfileMedia} from '@myoc/server/profilePages'
import {
    decodePathSegment,
    findFolderPath,
    folderUrl,
    getProfilePathSegments,
    includeUnplacedMediaInGalleryTabs,
    type ProfileFolder,
    type ProfileGalleryTab,
    profileRedirectUrl,
    userProfileUrl,
} from '@myoc/server/profilePages'
import {serializeJsonForHtmlScript} from '@myoc/server/scriptJson'
import {describe, expect, it} from 'vitest'

const character = {id: 'char-1', userId: 'user-1'}
const mediaBaseUrl = 'https://media.test'

function media(overrides: Partial<ProfileMedia> = {}): ProfileMedia {
    return {
        id: 'media-1',
        nsfwArtist: '',
        nsfwBlurContentType: 'image/webp',
        nsfwBlurImageKey: null,
        nsfwContentType: null,
        nsfwHeight: null,
        nsfwImageKey: null,
        nsfwPreviewAnimated: false,
        nsfwPreviewContentType: 'image/webp',
        nsfwPreviewHeight: null,
        nsfwPreviewImageKey: null,
        nsfwPreviewWidth: null,
        nsfwWidth: null,
        sfwArtist: '',
        sfwContentType: 'image/png',
        sfwHeight: 600,
        sfwImageKey: 'media-1-sfw',
        sfwPreviewAnimated: false,
        sfwPreviewContentType: 'image/webp',
        sfwPreviewHeight: 300,
        sfwPreviewImageKey: 'media-1-sfw-preview',
        sfwPreviewWidth: 400,
        sfwWidth: 800,
        ...overrides,
    }
}

describe('pageMeta helpers', () => {
    it('builds absolute urls from a site origin', () => {
        expect(absoluteUrl('https://myoc.art', '/u/demo')).toBe('https://myoc.art/u/demo')
    })

    it('uses the stored text when a description exists', () => {
        expect(compactDescription('Original character artist', 'fallback')).toBe('Original character artist')
    })

    it('falls back when the stored text is blank', () => {
        expect(compactDescription('   ', 'fallback text')).toBe('fallback text')
    })

    it('truncates long descriptions without trailing whitespace before the ellipsis', () => {
        const description = compactDescription(`${'a'.repeat(156)}   tail`, 'fallback')

        expect(description).toBe(`${'a'.repeat(156)}...`)
    })

    it('formats counts with thousands separators', () => {
        expect(formatCount(1234567)).toBe('1,234,567')
    })

    it('describes the home page with the media count', () => {
        expect(homePageDescription({mediaItems: 4096})).toContain('4,096')
    })
})

describe('profile path helpers', () => {
    it('decodes encoded path segments', () => {
        expect(decodePathSegment('Main%20Characters')).toBe('Main Characters')
    })

    it('keeps malformed segments unchanged', () => {
        expect(decodePathSegment('100%')).toBe('100%')
    })

    it('splits raw paths into decoded segments', () => {
        expect(getProfilePathSegments('/Main%20Characters/Nested%20Folder')).toEqual(['Main Characters', 'Nested Folder'])
    })

    it('encodes usernames in profile urls', () => {
        expect(userProfileUrl('de mo')).toBe('/u/de%20mo')
    })

    it('builds redirect urls for a bare username', () => {
        expect(profileRedirectUrl('demo')).toBe('/u/demo')
    })

    it('re-encodes decoded path segments in redirect urls', () => {
        expect(profileRedirectUrl('demo', 'Main%20Characters')).toBe('/u/demo/Main%20Characters')
        expect(profileRedirectUrl('demo', 'Main%20Characters/RAZETH')).toBe('/u/demo/Main%20Characters/RAZETH')
    })

    it('escapes JSON for HTML script elements', () => {
        const value = {text: '</scr' + 'ipt><style>body{display:none}</style>&>\u2028\u2029'}

        const serialized = serializeJsonForHtmlScript(value)

        expect(serialized).not.toMatch(/[<>&\u2028\u2029]/u)
        expect(JSON.parse(serialized)).toEqual(value)
    })

    it('matches folders by name along the parent chain', () => {
        const folders: ProfileFolder[] = [
            {folderImageKey: null, folderImageUrl: null, id: 'f1', name: 'Main', parentFolderId: null, sortOrder: 0},
            {folderImageKey: null, folderImageUrl: null, id: 'f2', name: 'Nested', parentFolderId: 'f1', sortOrder: 0},
        ]

        expect(findFolderPath(folders, ['Main', 'Nested']).map((folder) => folder.id)).toEqual(['f1', 'f2'])
        expect(findFolderPath(folders, ['Missing'])).toEqual([])
        expect(findFolderPath(folders, ['Main', 'Missing'])).toEqual([folders[0] as ProfileFolder])
    })

    it('uses an explicit folder path only when a root folder name collides with a character', () => {
        const folders: ProfileFolder[] = [
            {folderImageKey: null, folderImageUrl: null, id: 'f1', name: 'Main', parentFolderId: null, sortOrder: 0},
            {folderImageKey: null, folderImageUrl: null, id: 'f2', name: 'Nested', parentFolderId: 'f1', sortOrder: 0},
        ]

        expect(folderUrl('demo', folders)).toBe('/u/demo/Main/Nested')
        expect(folderUrl('demo', folders, [{name: 'Other'}])).toBe('/u/demo/Main/Nested')
        expect(folderUrl('demo', folders, [{name: 'main'}])).toBe('/u/demo/~folder/Main/Nested')
        expect(folderUrl('demo', [], [{name: 'Main'}])).toBe('/u/demo/')
    })
})

describe('gallery row layout', () => {
    it('forces full width for single-image rows that are not last', () => {
        expect(shouldForceGalleryRowFullWidth({mediaIds: ['m1']}, 0, 2)).toBe(true)
        expect(shouldForceGalleryRowFullWidth({mediaIds: ['m1']}, 1, 2)).toBe(false)
        expect(shouldForceGalleryRowFullWidth({forceFullWidth: true, mediaIds: ['m1']}, 1, 2)).toBe(true)
        expect(shouldForceGalleryRowFullWidth({mediaIds: ['m1', 'm2']}, 0, 2)).toBe(false)
    })

    it('places unplaced media into the first tab', () => {
        const tabs: ProfileGalleryTab[] = [{id: 'tab-1', name: 'default', rows: [{forceFullWidth: false, id: 'row-1', mediaIds: ['m1']}]}]

        const result = includeUnplacedMediaInGalleryTabs([{id: 'm1'}, {id: 'm2'}], tabs)

        expect(result[0]?.rows.map((row) => row.mediaIds)).toEqual([['m1'], ['m2']])
    })

    it('keeps tabs unchanged when every media item is placed', () => {
        const tabs: ProfileGalleryTab[] = [{id: 'tab-1', name: 'default', rows: [{forceFullWidth: false, id: 'row-1', mediaIds: ['m1']}]}]

        expect(includeUnplacedMediaInGalleryTabs([{id: 'm1'}], tabs)).toBe(tabs)
    })

    it('creates a default tab when the character has no tabs', () => {
        const result = includeUnplacedMediaInGalleryTabs([{id: 'm1'}], [])

        expect(result).toHaveLength(1)
        expect(result[0]?.name).toBe('default')
        expect(result[0]?.rows.map((row) => row.mediaIds)).toEqual([['m1']])
    })

    it('creates an empty default tab when there is no media', () => {
        const result = includeUnplacedMediaInGalleryTabs([], [])

        expect(result[0]?.rows).toEqual([])
    })
})

describe('gallery display media', () => {
    it('labels unknown artists in alt text', () => {
        expect(preferredArtist('', '')).toBe('Unknown artist')
        expect(preferredArtist('', 'backup')).toBe('backup')
        expect(preferredArtist('primary', 'backup')).toBe('primary')
        expect(imageAltForArtist('Unknown artist')).toBe('Character media by an unknown artist')
        expect(imageAltForArtist('Jane')).toBe('Character media by Jane')
    })

    it('treats non-positive dimensions as missing', () => {
        expect(positiveDimension(0)).toBeNull()
        expect(positiveDimension(-4)).toBeNull()
        expect(positiveDimension(null)).toBeNull()
        expect(positiveDimension(12)).toBe(12)
    })

    it('builds an SFW variant with preview and source urls', () => {
        const variant = createSfwDisplayVariant(media(), character, mediaBaseUrl)

        expect(variant).toEqual(
            expect.objectContaining({
                artist: 'Unknown artist',
                displayHeight: 600,
                displayPreviewUrl: 'https://media.test/characters/user-1/char-1/media/media-1/sfw/preview/media-1-sfw-preview.webp',
                displayUrl: 'https://media.test/characters/user-1/char-1/media/media-1/sfw/media-1-sfw.png',
                displayWidth: 800,
                rating: 'sfw',
            }),
        )
    })

    it('skips the SFW preview for animated sources that are not marked animated', () => {
        const variant = createSfwDisplayVariant(media({sfwContentType: 'image/gif'}), character, mediaBaseUrl)

        expect(variant?.displayPreviewUrl).toBeNull()
    })

    it('keeps the SFW preview for animated sources marked animated', () => {
        const variant = createSfwDisplayVariant(media({sfwContentType: 'image/gif', sfwPreviewAnimated: true}), character, mediaBaseUrl)

        expect(variant?.displayPreviewUrl).toContain('/preview/')
    })

    it('returns no SFW variant when the media has no SFW image', () => {
        expect(createSfwDisplayVariant(media({sfwImageKey: null}), character, mediaBaseUrl)).toBeNull()
    })

    it('builds an NSFW variant from the NSFW image', () => {
        const variant = createNsfwDisplayVariant(
            media({nsfwArtist: 'Nina', nsfwContentType: 'image/png', nsfwHeight: 500, nsfwImageKey: 'media-1-nsfw', nsfwWidth: 700}),
            character,
            mediaBaseUrl,
        )

        expect(variant).toEqual(
            expect.objectContaining({
                artist: 'Nina',
                displayUrl: 'https://media.test/characters/user-1/char-1/media/media-1/nsfw/media-1-nsfw.png',
                rating: 'nsfw',
            }),
        )
    })

    it('returns no NSFW variant when the media has no NSFW image', () => {
        expect(createNsfwDisplayVariant(media(), character, mediaBaseUrl)).toBeNull()
    })

    it('skips the NSFW preview for animated sources that are not marked animated', () => {
        const variant = createNsfwDisplayVariant(
            media({nsfwContentType: 'image/gif', nsfwImageKey: 'media-1-nsfw', nsfwPreviewImageKey: 'media-1-nsfw-preview'}),
            character,
            mediaBaseUrl,
        )

        expect(variant?.displayPreviewUrl).toBeNull()
    })

    it('keeps the NSFW preview for animated sources marked animated', () => {
        const variant = createNsfwDisplayVariant(
            media({
                nsfwContentType: 'image/gif',
                nsfwImageKey: 'media-1-nsfw',
                nsfwPreviewAnimated: true,
                nsfwPreviewImageKey: 'media-1-nsfw-preview',
            }),
            character,
            mediaBaseUrl,
        )

        expect(variant?.displayPreviewUrl).toContain('/nsfw/preview/media-1-nsfw-preview.webp')
    })

    it('selects the NSFW variant only when the viewer shows NSFW media', () => {
        const sfw = createSfwDisplayVariant(media(), character, mediaBaseUrl)
        const nsfw = createNsfwDisplayVariant(media({nsfwImageKey: 'media-1-nsfw', sfwImageKey: null}), character, mediaBaseUrl)

        expect(selectDisplayVariant(sfw, nsfw, false)).toBe(sfw)
        expect(selectDisplayVariant(sfw, nsfw, true)).toBe(nsfw)
        expect(selectDisplayVariant(null, nsfw, false)).toBe(nsfw)
        expect(selectDisplayVariant(sfw, null, true)).toBe(sfw)
        expect(selectDisplayVariant(null, null, true)).toBeNull()
    })

    it('shows the NSFW source when the viewer enabled NSFW media', () => {
        const display = displayMediaFor(
            media({nsfwArtist: 'Nina', nsfwContentType: 'image/png', nsfwImageKey: 'media-1-nsfw'}),
            character,
            mediaBaseUrl,
            true,
        )

        expect(display?.isNsfw).toBe(true)
        expect(display?.isNsfwHidden).toBe(false)
        expect(display?.displayUrl).toContain('/nsfw/media-1-nsfw.png')
    })

    it('shows the SFW variant when the media has both ratings and the viewer hides NSFW media', () => {
        const display = displayMediaFor(media({nsfwImageKey: 'media-1-nsfw'}), character, mediaBaseUrl, false)

        expect(display?.isNsfw).toBe(false)
        expect(display?.isNsfwHidden).toBe(false)
        expect(display?.displayUrl).toContain('/sfw/media-1-sfw.png')
        expect(display?.nsfwDisplayUrl).toContain('/nsfw/media-1-nsfw.png')
    })

    it('hides NSFW media behind the blur variant when available', () => {
        const display = displayMediaFor(
            media({nsfwBlurContentType: 'image/avif', nsfwBlurImageKey: 'media-1-blur', nsfwImageKey: 'media-1-nsfw', sfwImageKey: null}),
            character,
            mediaBaseUrl,
            false,
        )

        expect(display?.isNsfwHidden).toBe(true)
        expect(display?.displayUrl).toContain('/nsfw/blur/media-1-blur.avif')
        expect(display?.safeDisplayUrl).toBe(display?.displayUrl)
    })

    it('hides NSFW media behind the placeholder when no blur variant exists', () => {
        const display = displayMediaFor(media({nsfwImageKey: 'media-1-nsfw', sfwImageKey: null}), character, mediaBaseUrl, false)

        expect(display?.isNsfwHidden).toBe(true)
        expect(display?.displayUrl).toBe(hiddenNsfwPlaceholderUrl())
    })

    it('returns no display media when the item has no usable image', () => {
        expect(displayMediaFor(media({nsfwImageKey: null, sfwImageKey: null}), character, mediaBaseUrl, false)).toBeNull()
    })

    it('falls back to the NSFW artist credit when the SFW artist is blank', () => {
        const display = displayMediaFor(media({nsfwArtist: 'Nina'}), character, mediaBaseUrl, false)

        expect(display?.artist).toBe('Nina')
        expect(display?.imageAlt).toBe('Character media by Nina')
    })

    it('keeps the SFW display as the safe display for SFW media', () => {
        const sfw = createSfwDisplayVariant(media(), character, mediaBaseUrl)
        const safe = createSafeMediaDisplay(media(), character, mediaBaseUrl, sfw, null)

        expect(safe.displayUrl).toContain('/sfw/media-1-sfw.png')
        expect(safe.isNsfwHidden).toBe(false)
    })
})

describe('gallery tabs for the page', () => {
    it('keeps stored tabs', () => {
        const tabs: ProfileGalleryTab[] = [{id: 'tab-1', name: 'art', rows: []}]

        expect(galleryTabsForPage(tabs, [])).toBe(tabs)
    })

    it('builds a default tab from media when no tabs exist', () => {
        const tabs = galleryTabsForPage([], [{id: 'm1'}, {id: 'm2'}] as ProfileMedia[])

        expect(tabs[0]?.rows[0]?.mediaIds).toEqual(['m1', 'm2'])
    })

    it('chunks tab rows and drops missing media', () => {
        const display = displayMediaFor(media(), character, mediaBaseUrl, false)
        const mediaById = new Map([['media-1', display]])
        const tab: ProfileGalleryTab = {
            id: 'tab-1',
            name: 'default',
            rows: [
                {forceFullWidth: false, id: 'row-1', mediaIds: ['media-1', 'missing']},
                {forceFullWidth: true, id: 'row-2', mediaIds: ['media-1']},
            ],
        }

        const rows = visualRowsForTab(tab, mediaById)

        expect(rows).toHaveLength(2)
        expect(rows[0]?.mediaItems).toHaveLength(1)
        expect(rows[1]?.forceFullWidth).toBe(true)
    })

    it('falls back to all display media when the tab has no rows', () => {
        const display = displayMediaFor(media(), character, mediaBaseUrl, false)
        const mediaById = new Map([['media-1', display]])

        const rows = visualRowsForTab({id: 'tab-1', name: 'default', rows: []}, mediaById)

        expect(rows).toHaveLength(1)
        expect(rows[0]?.mediaItems).toHaveLength(1)
    })

    it('splits rows that hold more than one screen row of images', () => {
        const many = Array.from({length: 7}, (_, index) => `media-${index}`)
        const mediaById = new Map(many.map((id) => [id, displayMediaFor(media({id}), character, mediaBaseUrl, false)]))
        const tab: ProfileGalleryTab = {id: 'tab-1', name: 'default', rows: [{forceFullWidth: false, id: 'row-1', mediaIds: many}]}

        const rows = visualRowsForTab(tab, mediaById)

        expect(rows.map((row) => row.mediaItems.length)).toEqual([5, 2])
    })

    it('drops rows whose media is missing from the display map', () => {
        const tab: ProfileGalleryTab = {id: 'tab-1', name: 'default', rows: [{forceFullWidth: false, id: 'row-1', mediaIds: ['gone']}]}

        expect(visualRowsForTab(tab, new Map([['gone', null]]))).toEqual([])
    })
})

describe('profile image urls', () => {
    it('uses the stored profile photo', () => {
        expect(profileImageFor({id: 'user-1', profilePhotoKey: 'photo.png', username: 'demo'}, mediaBaseUrl)).toContain('/photo.png')
    })

    it('falls back to a generated avatar', () => {
        expect(profileImageFor({id: 'user-1', profilePhotoKey: null, username: 'demo'}, mediaBaseUrl)).toContain('data:image/svg+xml')
    })
})
