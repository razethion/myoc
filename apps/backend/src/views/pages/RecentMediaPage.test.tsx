import {describe, expect, it} from 'vitest'
import type {CurrentUser} from '../../lib/auth/session'
import type {RecentMediaItem, RecentMediaPage as RecentMediaPageData} from '../../lib/recentMedia'
import {RecentMediaPage} from './RecentMediaPage'

const currentUser: CurrentUser = {
    bio: '',
    csrfToken: 'csrf-token',
    displayNsfwMedia: false,
    showUnapprovedMedia: true,
    email: 'demo@example.test',
    id: 'user-1',
    sessionId: 'session-1',
    authenticatedAt: '2026-06-10 12:00:00',
    lastSeenVersion: null,
    profilePhotoKey: null,
    role: 'user',
    username: 'demo',
}

function mediaItem(id: string, groupId = `group-${id}`, overrides: Partial<RecentMediaItem> = {}): RecentMediaItem {
    return {
        id,
        groupId,
        alt: `${id} character art`,
        height: 900,
        originalSrc: `https://m.example.com/media/${id}/original.webp`,
        previewSrc: `https://m.example.com/media/${id}/preview.webp`,
        width: 1200,
        character: {
            avatarUrl: `https://m.example.com/characters/${id}/avatar.webp`,
            href: `/u/artist/${id}`,
            name: `Character ${id}`,
        },
        user: {
            avatarUrl: `https://m.example.com/users/${id}/avatar.webp`,
            href: `/u/artist-${id}`,
            initial: 'A',
            username: `artist-${id}`,
        },
        ...overrides,
    }
}

function recentPage(overrides: Partial<RecentMediaPageData> = {}): RecentMediaPageData {
    return {
        head: null,
        items: [],
        nextCursor: null,
        ...overrides,
    }
}

function renderRecentMediaPage({
    page = recentPage(),
    showNsfw = false,
    showUnapproved = true,
    user = null,
}: {
    page?: RecentMediaPageData
    showNsfw?: boolean
    showUnapproved?: boolean
    user?: CurrentUser | null
} = {}): string {
    return RecentMediaPage({
        currentUser: user,
        guestInitial: 'G',
        mediaBaseUrl: 'https://m.example.com',
        page,
        showNsfw,
        showUnapproved,
    }).toString()
}

function renderRecentMediaImages(html: string): string[] {
    return [...html.matchAll(/<img[^>]*data-recent-media-image[^>]*>/g)].map((match) => match[0])
}

describe('RecentMediaPage', () => {
    it('prioritizes the first feed row and keeps later rows lazy', () => {
        const items = Array.from({length: 10}, (_, index) => mediaItem(`tile-${index}`))
        const html = renderRecentMediaPage({page: recentPage({items})})
        const images = renderRecentMediaImages(html)

        expect(images).toHaveLength(10)
        expect(images[0]).toContain('loading="eager"')
        expect(images[0]).toContain('fetchpriority="high"')

        for (const image of images.slice(1, 5)) {
            expect(image).toContain('loading="eager"')
            expect(image).not.toContain('fetchpriority')
        }

        for (const image of images.slice(5)) {
            expect(image).toContain('loading="lazy"')
            expect(image).not.toContain('fetchpriority')
        }
    })

    it('prioritizes the visible card of a stacked upload in the first row', () => {
        const items = [
            mediaItem('stack-top', 'shared-upload'),
            mediaItem('stack-hidden', 'shared-upload'),
            mediaItem('solo-one'),
            mediaItem('solo-two'),
        ]
        const html = renderRecentMediaPage({page: recentPage({items})})
        const images = renderRecentMediaImages(html)

        expect(images).toHaveLength(3)
        expect(images[0]).toContain('loading="eager"')
        expect(images[0]).toContain('fetchpriority="high"')
        expect(images[1]).toContain('loading="eager"')
        expect(images[2]).toContain('loading="eager"')
    })

    it('shows an empty feed and disabled filter states to a guest', () => {
        const html = renderRecentMediaPage({showUnapproved: false})

        expect(html).toContain('<title>Recently uploaded media | MyOC</title>')
        expect(html).toMatch(/<button(?=[^>]*aria-pressed="false")[^>]*>Show NSFW media<\/button>/)
        expect(html).toMatch(/<button(?=[^>]*aria-pressed="false")[^>]*>Show unapproved<\/button>/)
        expect(html).toContain('Show NSFW media')
        expect(html).toContain('Show unapproved')
        expect(html).toContain('No uploads found')
        expect(html).toContain('No character media matches these filters.')
    })

    it('renders active saved media controls and paging data for a signed-in user', () => {
        const html = renderRecentMediaPage({
            page: recentPage({head: 'head-cursor', nextCursor: 'signed-cursor'}),
            showNsfw: true,
            user: currentUser,
        })

        expect(html).toMatch(/<button(?=[^>]*aria-pressed="true")[^>]*>Hide NSFW media<\/button>/)
        expect(html).toMatch(/<button(?=[^>]*aria-pressed="true")[^>]*>Hide unapproved<\/button>/)
        expect(html).toContain('Hide NSFW media')
        expect(html).toContain('Hide unapproved')
        expect(html).toContain('data-next-cursor="signed-cursor"')
        expect(html).toContain('data-head="head-cursor"')
        expect(html).toContain('Load more')
    })

    it('keeps cursor pagination available', () => {
        const html = renderRecentMediaPage({page: recentPage({nextCursor: 'signed-fallback-cursor'})})

        expect(html).toContain('data-has-more="true"')
        expect(html).toContain('data-next-cursor="signed-fallback-cursor"')
        expect(html).toContain('Load more')
    })

    it('renders media links, dimensions, and image and fallback credit avatars', () => {
        const item = mediaItem('solo', undefined, {
            height: 600,
            width: 900,
            user: {
                avatarUrl: null,
                href: '/u/example-artist',
                initial: 'E',
                username: 'example-artist',
            },
        })
        const html = renderRecentMediaPage({page: recentPage({items: [item]})})

        expect(html).toContain('aria-label="View Character solo&#39;s character page"')
        expect(html).toContain('alt="solo character art"')
        expect(html).toContain('height="600"')
        expect(html).toContain('src="https://m.example.com/media/solo/preview.webp"')
        expect(html).toContain('width="900"')
        expect(html).toContain('alt="Character solo avatar"')
        expect(html).toContain('src="https://m.example.com/characters/solo/avatar.webp"')
        expect(html).not.toContain('alt="example-artist avatar"')
        expect(html).toContain('>E</span>')
        expect(html).toContain('You’re all caught up.')
    })

    it('stacks sequential uploads and safely embeds the remaining item data', () => {
        const scriptInjection = ['</scr', 'ipt><scr', 'ipt>alert(1)</scr', 'ipt>'].join('')
        const unsafeText = `${scriptInjection}&`
        const items = [
            mediaItem('stack-1', 'shared-group'),
            mediaItem('stack-2', 'shared-group', {alt: unsafeText}),
            mediaItem('stack-3', 'shared-group'),
        ]
        const html = renderRecentMediaPage({page: recentPage({items})})

        expect(html).toContain('aria-label="Show 2 more uploads for Character stack-1 by artist-stack-1"')
        expect(html).toContain('Show 2 more uploads')
        const payload = html.match(/data-recent-stack-items="([^"]*)"/)?.[1]
        const decodedPayload = payload?.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&')
        const remainingItems = JSON.parse(decodedPayload ?? '[]') as RecentMediaItem[]
        expect(remainingItems.map((item) => item.alt)).toEqual([unsafeText, 'stack-3 character art'])
        expect(html).not.toContain('type="application/json"')
        expect(html).not.toContain(scriptInjection.slice('</script>'.length))
    })

    it('uses a singular upload label for a two-item stack', () => {
        const html = renderRecentMediaPage({
            page: recentPage({items: [mediaItem('pair-1', 'pair'), mediaItem('pair-2', 'pair')]}),
        })

        expect(html).toContain('aria-label="Show 1 more upload for Character pair-1 by artist-pair-1"')
        expect(html).toContain('Show 1 more upload')
    })

    it('keeps nonsequential uploads as separate cards', () => {
        const items = Array.from({length: 9}, (_, index) => mediaItem(`balanced-${index}`))
        items[0] = mediaItem('first', 'repeated-group')
        items[2] = mediaItem('repeat', 'repeated-group')
        const html = renderRecentMediaPage({page: recentPage({items})})

        expect(html.match(/aria-label="View [^"]+&#39;s character page"/g)).toHaveLength(9)
        expect(html).not.toContain('Show 1 more upload')
    })

    it('renders every item when the final row is short', () => {
        const items = Array.from({length: 6}, (_, index) => mediaItem(`uneven-${index}`))
        const html = renderRecentMediaPage({page: recentPage({items})})

        expect(html.match(/aria-label="View [^"]+&#39;s character page"/g)).toHaveLength(6)
    })
})

type FakeClassList = {
    add(...names: string[]): void
    contains(name: string): boolean
    remove(...names: string[]): void
    toggle(): void
}

type FakeElement = {
    addEventListener(): void
    classList: FakeClassList
    classes: Set<string>
    dataset: Record<string, string>
    getBoundingClientRect(): {bottom: number; top: number}
    querySelector(): FakeElement
    querySelectorAll(): FakeElement[]
    setAttribute(): void
    textContent: string
}

type FakeImage = FakeElement & {
    complete: boolean
    naturalWidth: number
    parentElement: {querySelector(): FakeElement}
    src: string
}

function createFakeElement(): FakeElement {
    const classes = new Set<string>()
    return {
        addEventListener() {},
        classList: {
            add(...names: string[]) {
                for (const name of names) classes.add(name)
            },
            contains(name: string) {
                return classes.has(name)
            },
            remove(...names: string[]) {
                for (const name of names) classes.delete(name)
            },
            toggle() {},
        },
        classes,
        dataset: {},
        getBoundingClientRect: () => ({bottom: 1_000_000, top: 1_000_000}),
        querySelector() {
            return createFakeElement()
        },
        querySelectorAll: () => [],
        setAttribute() {},
        textContent: '',
    }
}

function createFakeImage({
    complete,
    naturalWidth,
    skeleton,
    src,
}: {
    complete: boolean
    naturalWidth: number
    skeleton: FakeElement
    src: string
}): FakeImage {
    return {
        ...createFakeElement(),
        complete,
        naturalWidth,
        parentElement: {
            querySelector: () => skeleton,
        },
        src,
    }
}

function extractRecentFeedScript(html: string): string {
    for (const match of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script[^>]*>/gi)) {
        const script = match[1]
        if (script?.includes('bindRecentImage')) return script
    }
    throw new Error('Recent media page did not render its feed script')
}

function runRecentFeedScript(html: string, images: FakeImage[]): void {
    const evaluate = new Function('document', 'window', 'fetch', extractRecentFeedScript(html)) as (...args: unknown[]) => void
    const documentStub = {
        addEventListener() {},
        createElement: () => createFakeElement(),
        querySelector: () => createFakeElement(),
        querySelectorAll: (selector: unknown) => (selector === '[data-recent-media-image]' ? images : []),
        visibilityState: 'visible',
    }
    const windowStub = {
        addEventListener() {},
        clearTimeout() {},
        innerHeight: 900,
        innerWidth: 1440,
        matchMedia: () => ({addEventListener() {}}),
        requestAnimationFrame: () => 0,
        scrollBy() {},
        setTimeout: () => 0,
    }
    const fetchStub = async () => ({json: async () => ({}), ok: true, status: 200})
    evaluate(documentStub, windowStub, fetchStub)
}

describe('recent feed image binding', () => {
    const html = renderRecentMediaPage({page: recentPage({items: [mediaItem('bind-1')]})})

    it('reveals a preview that finished loading before the script bound its listeners', () => {
        const skeleton = createFakeElement()
        const image = createFakeImage({
            complete: true,
            naturalWidth: 120,
            skeleton,
            src: 'https://m.example.com/media/bind-1/preview.webp',
        })

        runRecentFeedScript(html, [image])

        expect(image.classes.has('opacity-0')).toBe(false)
        expect(skeleton.classes.has('hidden')).toBe(true)
    })

    it('falls back to the original image when the preview failed before the script bound its listeners', () => {
        const skeleton = createFakeElement()
        const image = createFakeImage({
            complete: true,
            naturalWidth: 0,
            skeleton,
            src: 'https://m.example.com/media/bind-1/preview.webp',
        })
        image.dataset.originalSrc = 'https://m.example.com/media/bind-1/original.webp'

        runRecentFeedScript(html, [image])

        expect(image.src).toBe('https://m.example.com/media/bind-1/original.webp')
        expect(image.dataset.fallbackAttempted).toBe('true')
        expect(skeleton.classes.has('hidden')).toBe(false)
    })

    it('leaves images without a source untouched until their deferred load starts', () => {
        const skeleton = createFakeElement()
        const image = createFakeImage({
            complete: true,
            naturalWidth: 0,
            skeleton,
            src: '',
        })
        image.dataset.originalSrc = 'https://m.example.com/media/bind-1/original.webp'

        runRecentFeedScript(html, [image])

        expect(image.src).toBe('')
        expect(image.dataset.fallbackAttempted).toBeUndefined()
        expect(skeleton.classes.has('hidden')).toBe(false)
    })
})
