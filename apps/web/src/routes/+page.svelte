<script lang="ts">
import {characterMediaImageUrl, characterMediaPreviewImageUrl, characterProfileImageUrl} from '@myoc/server/media'
import {onMount} from 'svelte'
import type {PageData} from './$types'

let {data}: {data: PageData} = $props()

const HOME_PAGE_TITLE = 'MyOC | High-Resolution Character Gallery'
const HOME_PAGE_KEYWORDS =
    'character art gallery, original character gallery, OC gallery, character reference, character media, art portfolio, furry character gallery'
const HOME_PAGE_IMAGE_PATH = '/assets/myocbanner.webp'
const HOME_PAGE_IMAGE_ALT = 'Easily share character art without losing quality. No fuss.'
const HOME_PAGE_HERO_IMAGE_PATH = '/assets/razfalling.webp'
const HOME_PAGE_HERO_IMAGE_ALT = 'Red dragon character art floating against a purple sky'
const HOME_PAGE_GALLERY_SLOT_COUNT = 48
const HOME_PAGE_INCHES_PER_METER = 39.37007874015748
const HOME_PAGE_SIZE_CHART_VERTICAL_PAD = 18
const HOME_PAGE_SIZE_CHART_HEIGHT = 620
const HOME_PAGE_SIZE_CHART_HEADROOM_METERS = 0.18
const HOME_PAGE_SIZE_CHART_BOTTOM_ROOM_METERS = 0.04

const HOME_PAGE_FEATURE_BLOCKS = [
    {
        title: 'Simple content preferences',
        body: 'Toggle your media preferences as you please. Only see what you want to see.',
    },
    {
        title: 'Adult content friendly',
        body: "And on that note, we know not everybody is an angel. We don't mind.",
    },
    {
        title: 'No CSS arms race',
        body: "Sorry if that's your thing, but it isn't ours. Everyone shares the same profile.",
    },
    {
        title: 'Control visibility',
        body: 'Private accounts. Plain and simple. (Coming soon)',
    },
    {
        title: "Uptime? Yeah I've got time.",
        body: "MyOC runs on serverless infrastructure, backed by Cloudflare. We don't go down unless they do.",
    },
    {
        title: 'Open source',
        body: "We're an open book. Contributions to our project are always welcome.",
    },
    {
        title: 'One clear goal',
        body: 'Make character galleries simple and beautiful. We plan to keep it that way.',
    },
    {
        title: 'Fandom-run',
        body: 'Created and maintained by character owners, just like you.',
    },
]

const HOME_PAGE_GALLERY_FALLBACK_ASPECTS = [
    '1 / 1',
    '4 / 5',
    '5 / 4',
    '3 / 4',
    '1 / 1',
    '2 / 3',
    '4 / 3',
    '5 / 7',
    '1 / 1',
    '3 / 5',
    '6 / 5',
    '4 / 5',
    '1 / 1',
    '5 / 6',
    '3 / 4',
    '7 / 5',
    '2 / 3',
    '1 / 1',
    '5 / 4',
    '4 / 7',
    '6 / 5',
    '3 / 4',
    '7 / 5',
    '1 / 1',
    '2 / 3',
    '5 / 4',
    '4 / 5',
    '6 / 5',
    '3 / 5',
    '1 / 1',
    '5 / 6',
    '7 / 4',
    '4 / 5',
    '1 / 1',
    '2 / 3',
    '6 / 5',
    '5 / 7',
    '7 / 5',
    '3 / 4',
    '1 / 1',
    '5 / 4',
    '4 / 7',
    '1 / 1',
    '3 / 5',
    '6 / 5',
    '4 / 5',
    '5 / 6',
    '7 / 4',
]

function formatCount(value: number): string {
    return Math.max(0, value).toLocaleString('en-US')
}

function characterUrl(character: PageData['discoverCharacters'][number]): string {
    return `/u/${encodeURIComponent(character.ownerUsername)}/${encodeURIComponent(character.name)}`
}

function homePageDescription(stats: PageData['stats']): string {
    return `Hosting over ${formatCount(stats.mediaItems)} images`
}

function niceStep(rawStep: number, candidates: number[]): number {
    const fallback = candidates[candidates.length - 1]

    return candidates.find((candidate) => candidate >= rawStep) ?? fallback ?? rawStep
}

function gridStep(maxMeters: number): number {
    const maxFeet = (maxMeters * HOME_PAGE_INCHES_PER_METER) / 12
    const stepFeet = maxFeet <= 18 ? 1 : niceStep(maxFeet / 14, [2, 5, 10, 20, 50, 100, 200, 500])

    return (stepFeet * 12) / HOME_PAGE_INCHES_PER_METER
}

function gridLines(maxMeters: number): number[] {
    const lines = []
    const stepMeters = gridStep(maxMeters)

    for (let meters = 0; meters <= maxMeters + 0.001; meters += stepMeters) {
        lines.push(meters)
    }

    return lines
}

type ChartCharacter = PageData['heightChartCharacters'][number]

function measuredPixels(character: ChartCharacter): number {
    return Math.max(1, ((character.calibration.footYPercent - character.calibration.headYPercent) / 100) * character.image.naturalHeight)
}

function roundChartMaxMeters(maxMeters: number): number {
    const maxFeet = (maxMeters * HOME_PAGE_INCHES_PER_METER) / 12

    return Math.max(60 / HOME_PAGE_INCHES_PER_METER, (Math.ceil(maxFeet) * 12) / HOME_PAGE_INCHES_PER_METER)
}

function characterFootPixels(character: ChartCharacter): number {
    return (character.calibration.footYPercent / 100) * character.image.naturalHeight
}

function characterTopMeters(character: ChartCharacter): number {
    return (characterFootPixels(character) / measuredPixels(character)) * character.heightMeters
}

function characterBottomMeters(character: ChartCharacter): number {
    return ((characterFootPixels(character) - character.image.naturalHeight) / measuredPixels(character)) * character.heightMeters
}

function chartCharacterXPct(index: number, count: number): number {
    if (count === 1) {
        return 50
    }

    return index === 0 ? 33 : 67
}

function chartLayout(characters: ChartCharacter[]) {
    const plotHeight = Math.max(120, HOME_PAGE_SIZE_CHART_HEIGHT - HOME_PAGE_SIZE_CHART_VERTICAL_PAD * 2)
    const chartMin = Math.min(
        0,
        ...characters.map((character) => characterBottomMeters(character) - HOME_PAGE_SIZE_CHART_BOTTOM_ROOM_METERS),
    )
    const chartMax = roundChartMaxMeters(
        Math.max(
            60 / HOME_PAGE_INCHES_PER_METER,
            ...characters.map((character) => character.heightMeters),
            ...characters.map((character) => characterTopMeters(character) + HOME_PAGE_SIZE_CHART_HEADROOM_METERS),
        ),
    )
    const pxPerMeter = plotHeight / Math.max(0.01, chartMax - chartMin)
    const zeroY = HOME_PAGE_SIZE_CHART_HEIGHT - HOME_PAGE_SIZE_CHART_VERTICAL_PAD - (0 - chartMin) * pxPerMeter
    const items = characters.map((character, index) => {
        const scale = (character.heightMeters * pxPerMeter) / measuredPixels(character)
        const imageWidth = Math.max(24, character.image.naturalWidth * scale)
        const imageHeight = Math.max(24, character.image.naturalHeight * scale)
        const top = zeroY - characterFootPixels(character) * scale

        return {
            character,
            imageWidth,
            imageHeight,
            top,
            layer: characters.length - index,
            xPct: chartCharacterXPct(index, characters.length),
        }
    })

    return {chartMax, chartMin, items, pxPerMeter, zeroY}
}

function chartY(meters: number, layout: ReturnType<typeof chartLayout>): number {
    return HOME_PAGE_SIZE_CHART_HEIGHT - HOME_PAGE_SIZE_CHART_VERTICAL_PAD - (meters - layout.chartMin) * layout.pxPerMeter
}

function chartPercent(value: number): string {
    return ((value / HOME_PAGE_SIZE_CHART_HEIGHT) * 100).toFixed(4)
}

const canonicalUrl = $derived(`${data.siteUrl}/`)
const imageUrl = $derived(data.siteUrl + HOME_PAGE_IMAGE_PATH)
const description = $derived(homePageDescription(data.stats))

const structuredData = $derived({
    '@context': 'https://schema.org',
    '@graph': [
        {
            '@type': 'WebSite',
            '@id': `${canonicalUrl}#website`,
            name: 'MyOC',
            url: canonicalUrl,
            description,
            potentialAction: {
                '@type': 'SearchAction',
                target: `${data.siteUrl}/search?q={search_term_string}`,
                'query-input': 'required name=search_term_string',
            },
        },
        {
            '@type': 'WebApplication',
            '@id': `${canonicalUrl}#app`,
            name: 'MyOC',
            url: canonicalUrl,
            applicationCategory: 'MultimediaApplication',
            operatingSystem: 'Any',
            description,
            image: imageUrl,
        },
    ],
})

const jsonLd = $derived(JSON.stringify(structuredData))

const displayCharacters = $derived(
    data.heightChartCharacters
        .slice()
        .sort((a, b) => b.heightMeters - a.heightMeters)
        .slice(0, 2),
)
const layout = $derived(chartLayout(displayCharacters))

const gallerySlots = $derived(
    Array.from({length: HOME_PAGE_GALLERY_SLOT_COUNT}, (_, index) => ({
        image: data.galleryImages.length > 0 ? data.galleryImages[index % data.galleryImages.length] : undefined,
        index,
    })),
)

function discoverPreviewUrl(character: PageData['discoverCharacters'][number]): string {
    return character.previewThumbnailImageKey
        ? characterMediaPreviewImageUrl(
              data.mediaBaseUrl,
              character.userId,
              character.id,
              character.previewMediaId,
              character.previewThumbnailImageKey,
              'sfw',
              character.previewThumbnailContentType,
          )
        : characterMediaImageUrl(
              data.mediaBaseUrl,
              character.userId,
              character.id,
              character.previewMediaId,
              character.previewImageKey,
              'sfw',
              character.previewContentType,
          )
}

function discoverProfileUrl(character: PageData['discoverCharacters'][number]): string {
    return characterProfileImageUrl(data.mediaBaseUrl, character.userId, character.id, character.profileImageKey)
}

function tileAspectRatio(image: PageData['galleryImages'][number] | undefined, index: number): string {
    return image
        ? `${Math.max(1, image.width)} / ${Math.max(1, image.height)}`
        : (HOME_PAGE_GALLERY_FALLBACK_ASPECTS[index % HOME_PAGE_GALLERY_FALLBACK_ASPECTS.length] ?? '1 / 1')
}

function initHomeHeightChart(): () => void {
    function clamp(value: number, min: number, max: number): number {
        return Math.min(Math.max(value, min), max)
    }

    function layoutPlot(plot: HTMLElement): void {
        const height = Math.max(1, plot.clientHeight || 0)
        const width = Math.max(1, plot.clientWidth || 0)
        const characters = plot.querySelectorAll<HTMLElement>('[data-home-size-chart-character]')

        characters.forEach((character) => {
            const xPct = clamp(Number(character.dataset.homeChartXPct), 0, 100)
            const widthRatio = Number(character.dataset.homeChartWidthRatio)

            if (!Number.isFinite(xPct) || !Number.isFinite(widthRatio) || widthRatio <= 0) {
                return
            }

            const imageWidth = Math.max(24, widthRatio * height)
            const maxLeft = Math.max(0, width - imageWidth)
            const targetCenter = width * (xPct / 100)
            const left = clamp(targetCenter - imageWidth / 2, 0, maxLeft)

            character.style.left = `${left}px`
            character.style.width = `${imageWidth}px`
            character.classList.add('is-positioned')
        })
    }

    function layoutCharts(): void {
        document.querySelectorAll<HTMLElement>('[data-home-size-chart-plot]').forEach(layoutPlot)
    }

    function revealPlot(plot: Element): void {
        plot.classList.add('is-visible')
    }

    function initRevealObserver(): () => void {
        const plots = document.querySelectorAll('[data-home-size-chart-plot]')

        if (typeof IntersectionObserver === 'undefined') {
            plots.forEach(revealPlot)
            return () => {}
        }

        const revealObserver = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    if (!entry.isIntersecting) {
                        return
                    }

                    revealPlot(entry.target)
                    revealObserver.unobserve(entry.target)
                })
            },
            {rootMargin: '0px 0px -12% 0px', threshold: 0.18},
        )

        plots.forEach((plot) => {
            revealObserver.observe(plot)
        })

        return () => revealObserver.disconnect()
    }

    layoutCharts()
    const teardownReveal = initRevealObserver()

    let resizeObserver: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(layoutCharts)
        document.querySelectorAll('[data-home-size-chart-plot]').forEach((plot) => {
            resizeObserver?.observe(plot)
        })
    } else {
        window.addEventListener('resize', layoutCharts)
    }

    window.addEventListener('load', layoutCharts)

    return () => {
        teardownReveal()
        resizeObserver?.disconnect()
        window.removeEventListener('resize', layoutCharts)
        window.removeEventListener('load', layoutCharts)
    }
}

function initHomeApprovedGallery(): () => void {
    const galleries = document.querySelectorAll('[data-home-approved-gallery]')
    const tileQueue: HTMLElement[] = []
    let tileQueueRunning = false
    const tileLoadDelay = 65
    let galleryLoadingStarted = false
    let queueTimer = 0
    let imageObserver: IntersectionObserver | undefined

    function loadTile(tile: HTMLElement): void {
        if (tile.dataset.loaded === 'true') {
            return
        }

        tile.dataset.loaded = 'true'
        const image = tile.querySelector<HTMLImageElement>('img[data-src]')

        if (!image) {
            tile.classList.add('is-loaded')
            return
        }

        function markLoaded(): void {
            window.requestAnimationFrame(() => {
                window.requestAnimationFrame(() => {
                    tile.classList.add('is-loaded')
                })
            })
        }

        image.addEventListener(
            'load',
            () => {
                markLoaded()
            },
            {once: true},
        )

        image.addEventListener('error', () => {
            const fallbackSrc = image.dataset.fallbackSrc

            if (fallbackSrc && image.src !== fallbackSrc) {
                image.src = fallbackSrc
                image.removeAttribute('data-fallback-src')
                return
            }

            markLoaded()
        })

        image.src = image.dataset.src ?? ''
        image.removeAttribute('data-src')

        if (image.complete) {
            markLoaded()
        }
    }

    function processTileQueue(): void {
        if (tileQueue.length === 0) {
            tileQueueRunning = false
            return
        }

        tileQueueRunning = true
        const tile = tileQueue.shift()

        if (tile) {
            loadTile(tile)
        }

        queueTimer = window.setTimeout(processTileQueue, tileLoadDelay)
    }

    function enqueueTile(tile: HTMLElement): void {
        if (tile.dataset.loaded === 'true' || tile.dataset.queued === 'true') {
            return
        }

        tile.dataset.queued = 'true'
        tileQueue.push(tile)

        if (!tileQueueRunning) {
            processTileQueue()
        }
    }

    function tileIsNearViewport(tile: HTMLElement): boolean {
        const rect = tile.getBoundingClientRect()
        const viewportHeight = window.innerHeight || document.documentElement.clientHeight
        const preloadMargin = 400

        return rect.top < viewportHeight + preloadMargin && rect.bottom > -preloadMargin
    }

    function loadVisibleTiles(): void {
        galleries.forEach((gallery) => {
            gallery.querySelectorAll<HTMLElement>('[data-gallery-tile]').forEach((tile) => {
                if (tileIsNearViewport(tile)) {
                    enqueueTile(tile)
                }
            })
        })
    }

    if (galleries.length === 0) {
        return () => {}
    }

    function startGalleryLoading(): void {
        if (galleryLoadingStarted) {
            return
        }

        galleryLoadingStarted = true

        if (typeof IntersectionObserver === 'undefined') {
            window.addEventListener('scroll', loadVisibleTiles, {passive: true})
            window.addEventListener('resize', loadVisibleTiles)
            loadVisibleTiles()
            return
        }

        const observer = new IntersectionObserver(
            (entries) => {
                entries.forEach((entry) => {
                    if (entry.isIntersecting) {
                        enqueueTile(entry.target as HTMLElement)
                        observer.unobserve(entry.target)
                    }
                })
            },
            {rootMargin: '400px 0px', threshold: 0.01},
        )
        imageObserver = observer

        galleries.forEach((gallery) => {
            gallery.querySelectorAll('[data-gallery-tile]').forEach((tile) => {
                observer.observe(tile)
            })
        })
    }

    if ((window.scrollY || document.documentElement.scrollTop) > 0) {
        startGalleryLoading()
    } else {
        window.addEventListener('scroll', startGalleryLoading, {once: true, passive: true})
    }

    return () => {
        window.removeEventListener('scroll', startGalleryLoading)
        imageObserver?.disconnect()
        window.removeEventListener('scroll', loadVisibleTiles)
        window.removeEventListener('resize', loadVisibleTiles)
        if (queueTimer !== 0) {
            window.clearTimeout(queueTimer)
        }
    }
}

let started = false

onMount(() => {
    if (started) {
        return
    }

    started = true
    const teardownChart = initHomeHeightChart()
    const teardownGallery = initHomeApprovedGallery()

    return () => {
        started = false
        teardownChart()
        teardownGallery()
    }
})
</script>

<svelte:head>
    <title>{HOME_PAGE_TITLE}</title>
    <meta content={description} name="description" />
    <meta content={HOME_PAGE_KEYWORDS} name="keywords" />
    <meta content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" name="robots" />
    <meta content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" name="googlebot" />
    <meta content="MyOC" name="application-name" />
    <meta content="MyOC" name="apple-mobile-web-app-title" />
    <meta content="#0f172a" name="theme-color" />
    <meta content="dark light" name="color-scheme" />
    <meta content="telephone=no" name="format-detection" />
    <meta content="strict-origin-when-cross-origin" name="referrer" />
    <link href={canonicalUrl} rel="canonical" />

    <meta content={HOME_PAGE_TITLE} property="og:title" />
    <meta content={description} property="og:description" />
    <meta content="website" property="og:type" />
    <meta content={canonicalUrl} property="og:url" />
    <meta content="MyOC" property="og:site_name" />
    <meta content={imageUrl} property="og:image" />
    <meta content="1200" property="og:image:width" />
    <meta content="630" property="og:image:height" />
    <meta content="image/webp" property="og:image:type" />
    <meta content={HOME_PAGE_IMAGE_ALT} property="og:image:alt" />
    <meta content="en_US" property="og:locale" />

    <meta content="summary_large_image" name="twitter:card" />
    <meta content={HOME_PAGE_TITLE} name="twitter:title" />
    <meta content={description} name="twitter:description" />
    <meta content={imageUrl} name="twitter:image" />
    <meta content={HOME_PAGE_IMAGE_ALT} name="twitter:image:alt" />

    {@html '<scr' + 'ipt type="application/ld+json">' + jsonLd + '</scr' + 'ipt>'}
</svelte:head>

<style>
    :global {
        @keyframes home-fade-up {
            from {
                opacity: 0;
                transform: translate3d(0, 1.5rem, 0);
            }

            to {
                opacity: 1;
                transform: translate3d(0, 0, 0);
            }
        }

        @keyframes home-float {
            0%,
            100% {
                transform: translate3d(0, 0, 0) rotate(var(--home-rotate, 0deg));
            }

            50% {
                transform: translate3d(var(--home-float-x, 0.5rem), var(--home-float-y, -0.75rem), 0) rotate(var(--home-rotate, 0deg));
            }
        }

        @keyframes home-grid-drift {
            from {
                transform: translate3d(-4rem, -4rem, 0);
            }

            to {
                transform: translate3d(0, 0, 0);
            }
        }

        .home-reveal {
            animation: home-fade-up 520ms ease both;
        }

        .home-float {
            animation: none;
        }

        .home-hero-grid {
            animation: home-grid-drift 28s linear infinite;
        }

        .home-approved-gallery-tile {
            contain: layout paint;
            content-visibility: auto;
            transition: border-color 180ms ease;
        }

        .home-approved-gallery-tile.is-loaded {
            border-color: transparent;
        }

        .home-approved-gallery-tile img {
            opacity: 0;
            transition: opacity 300ms ease;
        }

        .home-approved-gallery-tile.is-loaded img {
            opacity: 1;
        }

        .home-size-chart-panel {
            background: #000;
            height: max(18rem, calc(100vw * 620 / 760));
            overflow: hidden;
            position: relative;
            width: 100%;
        }

        .home-size-chart-plot {
            background: #000;
            height: 100%;
            overflow: hidden;
            position: relative;
            width: 100%;
        }

        .home-size-chart-grid-line {
            background: rgb(255 255 255 / 0.28);
            height: 1px;
            left: 0;
            position: absolute;
            right: 0;
            transform: translateY(-50%);
        }

        .home-size-chart-zero-line {
            background: rgb(255 255 255 / 0.52);
        }

        .home-size-chart-character {
            display: block;
            height: calc(var(--home-chart-image-height, 0) * 1%);
            left: calc(var(--home-chart-x, 50) * 1%);
            max-width: none;
            object-fit: contain;
            pointer-events: none;
            position: absolute;
            top: calc(var(--home-chart-image-top, 0) * 1%);
            transform: translateX(-50%);
            user-select: none;
            width: auto;
            z-index: var(--home-chart-layer, 1);
        }

        .home-size-chart-character.is-positioned {
            opacity: 0;
            transform: translate3d(-5rem, 0, 0);
            transition: opacity 480ms ease, transform 680ms cubic-bezier(0.16, 1, 0.3, 1);
            transition-delay: var(--home-chart-enter-delay, 0ms);
        }

        .home-size-chart-plot.is-visible .home-size-chart-character.is-positioned {
            opacity: 1;
            transform: translate3d(0, 0, 0);
        }

        .home-size-chart-empty {
            align-items: center;
            color: rgb(255 255 255 / 0.58);
            display: flex;
            font-size: 1rem;
            font-weight: 800;
            height: 100%;
            justify-content: center;
            padding: 1rem;
            text-align: center;
            text-transform: uppercase;
        }

        @media (min-width: 1024px) {
            .home-size-chart-panel {
                height: 100%;
                min-height: clamp(32rem, 62vh, 44rem);
            }

            .home-float {
                animation: home-float var(--home-float-duration, 7s) ease-in-out infinite;
            }
        }

        @media (prefers-reduced-motion: reduce) {
            .home-reveal,
            .home-float,
            .home-hero-grid {
                animation: none;
            }

            .home-size-chart-character.is-positioned {
                opacity: 1;
                transform: translate3d(0, 0, 0);
                transition: none;
                transition-delay: 0ms;
            }

            .home-approved-gallery-tile img {
                transition: none;
            }
        }

        @media (min-width: 1024px) and (max-height: 760px) {
            .home-hero-section {
                padding-bottom: 1.25rem;
                padding-top: 1.25rem;
            }

            .home-hero-title {
                font-size: clamp(3rem, 8vh, 4.25rem);
            }

            .home-hero-lead,
            .home-hero-search,
            .home-hero-actions,
            .home-hero-stats {
                margin-top: 1rem;
            }

            .home-hero-stat {
                padding-bottom: 0.5rem;
                padding-top: 0.5rem;
            }

            .home-hero-art-card {
                bottom: 1rem;
                padding: 0.75rem;
            }
        }

        @media (min-width: 1024px) and (max-height: 680px) {
            .home-hero-lead,
            .home-hero-art-card {
                display: none;
            }
        }
    }
</style>

<main>
    <section
        class="home-hero-section relative isolate overflow-visible bg-base-100 px-4 pt-10 pb-8 sm:px-6 sm:pt-14 sm:pb-8 lg:h-[calc(100dvh-4rem)] lg:overflow-hidden lg:px-8 lg:py-8"
    >
        <div aria-hidden="true" class="pointer-events-none absolute inset-0 z-0 overflow-hidden">
            <svg
                aria-hidden="true"
                class="home-hero-grid absolute -inset-16 h-[calc(100%+8rem)] w-[calc(100%+8rem)]"
                preserveAspectRatio="none"
            >
                <defs>
                    <pattern height="64" id="home-hero-grid-pattern" patternUnits="userSpaceOnUse" width="64">
                        <path d="M 64 0 H 0 V 64" fill="none" stroke="rgba(0, 195, 255, 0.19)" stroke-width="1"></path>
                    </pattern>
                </defs>
                <rect fill="url(#home-hero-grid-pattern)" height="100%" width="100%"></rect>
            </svg>
        </div>
        <div
            class="relative z-10 mx-auto grid max-w-7xl gap-8 lg:h-full lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1.18fr)] lg:items-center xl:gap-12"
        >
            <div>
                <h1 class="home-hero-title font-display home-reveal mt-4 text-5xl leading-none [animation-delay:60ms] sm:text-6xl xl:text-7xl">
                    Easy maintenance. Easy browsing.
                </h1>
                <p
                    class="home-hero-lead home-reveal mt-5 max-w-2xl text-base leading-7 text-base-content/75 [animation-delay:90ms] lg:text-lg lg:leading-8"
                >
                    Easily build and share a high-quality character media gallery. No BS.
                </p>
                <form action="/search" class="home-hero-search home-reveal mt-5 w-full [animation-delay:120ms] lg:mt-6" method="get">
                    <label class="input flex w-full min-w-0 items-center gap-3 lg:input-lg">
                        <svg
                            aria-hidden="true"
                            class="h-5 w-5 opacity-70"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                            xmlns="http://www.w3.org/2000/svg"
                        >
                            <path
                                d="M21 21l-4.35-4.35M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14z"
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                stroke-width="2"></path>
                        </svg>
                        <input
                            class="min-w-0 grow"
                            maxlength={80}
                            name="q"
                            placeholder="Search characters, artists, accounts..."
                            type="search"
                        />
                    </label>
                </form>
                <div
                    class="home-hero-actions home-reveal mt-4 flex flex-col gap-3 [animation-delay:160ms] sm:flex-row sm:items-center lg:mt-5"
                >
                    <div class="full sm:w-auto">
                        <a class="btn btn-primary h-auto min-h-10 w-full whitespace-normal text-center sm:w-auto lg:btn-lg" href="/register">
                            Start a gallery
                        </a>
                    </div>
                    <a class="btn btn-outline h-auto min-h-10 w-full whitespace-normal text-center sm:w-auto lg:btn-lg" href="/search">
                        Explore profiles
                    </a>
                </div>
                <div class="home-hero-stats home-reveal mt-5 [animation-delay:220ms] lg:mt-6">
                    <div class="stats stats-vertical w-full min-w-0 border border-base-300 bg-base-100/70 sm:stats-horizontal">
                        <div class="home-hero-stat stat min-w-0 place-items-center px-4 py-3 text-center lg:py-4">
                            <div class="stat-value max-w-full truncate text-3xl lg:text-4xl">{formatCount(data.stats.users)}</div>
                            <div class="stat-title text-xs uppercase tracking-wide">Users</div>
                        </div>
                        <div class="home-hero-stat stat min-w-0 place-items-center px-4 py-3 text-center lg:py-4">
                            <div class="stat-value max-w-full truncate text-3xl lg:text-4xl">{formatCount(data.stats.characters)}</div>
                            <div class="stat-title text-xs uppercase tracking-wide">Characters</div>
                        </div>
                        <div class="home-hero-stat stat min-w-0 place-items-center px-4 py-3 text-center lg:py-4">
                            <div class="stat-value max-w-full truncate text-3xl lg:text-4xl">{formatCount(data.stats.mediaItems)}</div>
                            <div class="stat-title text-xs uppercase tracking-wide">Images</div>
                        </div>
                    </div>
                </div>
            </div>
            <div
                class="home-reveal relative z-20 aspect-4/5 w-full [animation-delay:140ms] lg:h-full lg:min-h-0 lg:aspect-auto"
                data-home-gallery-wall
            >
                <figure
                    class="home-float absolute inset-0 overflow-visible bg-transparent [--home-float-duration:9s] [--home-float-x:0.35rem] [--home-float-y:-0.65rem] [--home-rotate:-1deg] lg:overflow-hidden lg:rounded-lg lg:bg-base-200"
                >
                    <img
                        alt={HOME_PAGE_HERO_IMAGE_ALT}
                        class="h-full w-full object-contain object-center lg:object-cover"
                        decoding="async"
                        fetchpriority="high"
                        loading="eager"
                        src={HOME_PAGE_HERO_IMAGE_PATH}
                    />
                    <figcaption
                        class="home-hero-art-card absolute bottom-1 left-3 z-10 max-w-60 rounded-lg border border-base-300 bg-base-100/85 p-3 sm:bottom-3 sm:left-4 lg:bottom-6 lg:left-8 lg:p-4"
                    >
                        <p class="text-xs font-bold uppercase text-base-content/60">credit</p>
                        <p class="mt-1 text-lg font-black">@NU_M00N</p>
                    </figcaption>
                </figure>
            </div>
        </div>
    </section>

    {#if data.discoverCharacters.length > 0}
        <section class="bg-base-100 px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
            <div class="mx-auto max-w-7xl">
                <div class="grid gap-8 border-b border-base-content/10 pb-8 lg:grid-cols-[minmax(0,0.82fr)_minmax(0,1fr)] lg:items-end">
                    <div>
                        <p class="text-sm font-bold uppercase text-base-content/55">Discover</p>
                        <h2 class="font-display mt-4 text-4xl leading-tight sm:text-5xl">Galleries worth browsing.</h2>
                    </div>
                    <div class="max-w-2xl lg:justify-self-end">
                        <p class="text-base leading-7 text-base-content/70 lg:text-lg lg:leading-8">
                            Browse real character galleries with approved preview art, clear ownership, and enough media to actually explore.
                        </p>
                        <a class="btn btn-outline mt-5 h-auto min-h-10 whitespace-normal text-center" href="/search">Search all profiles</a>
                    </div>
                </div>

                <div class="grid grid-cols-2 border-l border-t border-base-content/10 lg:grid-cols-3">
                    {#each data.discoverCharacters as character (character.id)}
                        {@const artist = character.previewArtist || 'Unknown artist'}
                        <a
                            class="group border-b border-r border-base-content/10 bg-base-100 transition-colors hover:bg-base-200/80"
                            href={characterUrl(character)}
                        >
                            <figure class="relative aspect-4/3 overflow-hidden bg-black">
                                <img
                                    alt={character.name + ' gallery preview by ' + artist}
                                    class="h-full w-full object-cover transition duration-200 group-hover:scale-[1.02]"
                                    decoding="async"
                                    loading="lazy"
                                    src={discoverPreviewUrl(character)}
                                />
                                <figcaption class="absolute inset-x-0 bottom-0 bg-black/85 p-2 text-white sm:p-4">
                                    <p class="text-[0.65rem] font-bold uppercase tracking-wide text-white/70 sm:text-xs">Featured gallery</p>
                                    <p class="mt-1 text-xs font-semibold">{formatCount(character.imageCount)} images</p>
                                </figcaption>
                            </figure>
                            <div class="flex min-w-0 items-center gap-2 p-3 sm:gap-4 sm:p-5">
                                <img
                                    alt={character.name + ' portrait'}
                                    class="h-10 w-10 shrink-0 rounded-lg bg-base-300 object-cover sm:h-14 sm:w-14"
                                    decoding="async"
                                    loading="lazy"
                                    src={discoverProfileUrl(character)}
                                />
                                <div class="min-w-0">
                                    <h3 class="truncate text-sm font-bold sm:text-xl">{character.name}</h3>
                                    <p class="truncate text-sm text-base-content/65">by @{character.ownerUsername}</p>
                                </div>
                            </div>
                        </a>
                    {/each}
                </div>
            </div>
        </section>
    {/if}

    <section class="relative isolate overflow-hidden bg-[#141414] px-4 py-16 sm:px-6 lg:px-8 lg:py-24">
        <div class="relative mx-auto grid max-w-7xl gap-10 lg:grid-cols-2 lg:items-center">
            <div class="relative z-20 max-w-xl">
                <p class="text-sm font-bold uppercase text-base-content/55">Gallery Management</p>
                <h2 class="font-display mt-4 text-4xl leading-tight sm:text-5xl">Your art, front and center.</h2>
                <p class="mt-5 text-base leading-7 text-base-content/75 lg:text-lg lg:leading-8">
                    Display your character's full resolution art instantly, with no cropped thumbs or extra clicks.
                </p>
                <dl class="mt-8 grid gap-5 sm:grid-cols-3 lg:grid-cols-1">
                    <div>
                        <dt class="font-bold">Quality first</dt>
                        <dd class="mt-2 text-sm leading-6 text-base-content/65">
                            Instantly see the gallery as it should be, and get served the original quality media seconds later.
                        </dd>
                    </div>
                    <div>
                        <dt class="font-bold">Totally Tabular</dt>
                        <dd class="mt-2 text-sm leading-6 text-base-content/65">
                            Divide your art into multiple sub-galleries for easy organization. Or don't, I'm not your dad.
                        </dd>
                    </div>
                    <div>
                        <dt class="font-bold">Easy setup</dt>
                        <dd class="mt-2 text-sm leading-6 text-base-content/65">
                            Choose exactly how you want your gallery arranged; display one piec.
                        </dd>
                    </div>
                </dl>
            </div>
            <div class="relative -mx-4 mt-8 max-h-[50vh] overflow-hidden sm:-mx-6 lg:mx-0 lg:mt-0 lg:max-h-none lg:min-h-160 lg:overflow-visible">
                <div
                    class="home-approved-gallery relative -left-8 -top-6 w-[calc(100%+4rem)] max-w-none columns-4 gap-2 lg:absolute lg:left-0 lg:top-1/2 lg:z-0 lg:w-[calc(50vw+24rem)] lg:-translate-y-1/2 lg:columns-6 xl:w-[calc(50vw+34rem)] 2xl:w-[calc(50vw+42rem)]"
                    data-home-approved-gallery
                >
                    {#each gallerySlots as slot (slot.index)}
                        {@const tileClass =
                            'home-approved-gallery-tile relative mb-2 block break-inside-avoid overflow-hidden rounded-lg border border-white bg-black'}
                        {#if slot.image}
                            <a
                                aria-label={slot.image.alt}
                                class={tileClass}
                                data-gallery-tile
                                href={slot.image.href}
                                style={'aspect-ratio:' + tileAspectRatio(slot.image, slot.index)}
                            >
                                <div aria-hidden="true" class="absolute inset-0 bg-black"></div>
                                <img
                                    alt={slot.image.alt}
                                    class="relative z-10 h-full w-full object-contain"
                                    data-fallback-src={slot.image.fallbackSrc ?? undefined}
                                    data-src={slot.image.src}
                                    decoding="async"
                                    height={slot.image.height}
                                    loading="lazy"
                                    width={slot.image.width}
                                />
                            </a>
                        {:else}
                            <figure class={tileClass} data-gallery-tile style={'aspect-ratio:' + tileAspectRatio(undefined, slot.index)}>
                                <div aria-hidden="true" class="absolute inset-0 bg-black"></div>
                            </figure>
                        {/if}
                    {/each}
                </div>
            </div>
        </div>
    </section>

    <section class="relative isolate overflow-hidden bg-base-100">
        <div class="grid lg:min-h-176 lg:grid-cols-2">
            <div class="relative lg:min-h-full">
                <div class="home-size-chart-panel">
                    <div class="home-size-chart-plot" data-home-size-chart-plot="true">
                        {#if displayCharacters.length > 0}
                            {#each gridLines(layout.chartMax) as meters (meters)}
                                <div
                                    class={'home-size-chart-grid-line' + (meters === 0 ? ' home-size-chart-zero-line' : '')}
                                    style={'top:' + chartPercent(chartY(meters, layout)) + '%'}
                                ></div>
                            {/each}
                            {#each layout.items.slice().sort((a, b) => a.layer - b.layer) as item, index (item.character.id)}
                                <img
                                    alt=""
                                    aria-hidden="true"
                                    class="home-size-chart-character"
                                    data-home-chart-width-ratio={(item.imageWidth / HOME_PAGE_SIZE_CHART_HEIGHT).toFixed(6)}
                                    data-home-chart-x-pct={item.xPct}
                                    data-home-size-chart-character="true"
                                    decoding="async"
                                    loading="lazy"
                                    src={item.character.image.url}
                                    style={
                                        '--home-chart-enter-delay:' +
                                        index * 110 +
                                        'ms;--home-chart-image-height:' +
                                        chartPercent(item.imageHeight) +
                                        ';--home-chart-image-top:' +
                                        chartPercent(item.top) +
                                        ';--home-chart-layer:' +
                                        item.layer +
                                        ';--home-chart-x:' +
                                        item.xPct +
                                        ';'
                                    }
                                />
                            {/each}
                        {:else}
                            <div class="home-size-chart-empty">Height chart preview unavailable</div>
                        {/if}
                    </div>
                </div>
            </div>
            <div class="relative z-20 flex px-4 py-16 sm:px-6 lg:items-center lg:px-8 lg:py-24">
                <div class="max-w-xl">
                    <p class="text-sm font-bold uppercase text-base-content/55">Height Charts</p>
                    <h2 class="font-display mt-4 text-4xl leading-tight sm:text-5xl">How do you stack up?</h2>
                    <p class="mt-5 text-base leading-7 text-base-content/75 lg:text-lg lg:leading-8">
                        Quickly and easily see your characters compared to others.
                    </p>
                    <dl class="mt-8 grid gap-5 sm:grid-cols-3 lg:grid-cols-1">
                        <div>
                            <dt class="font-bold">Easy calibration</dt>
                            <dd class="mt-2 text-sm leading-6 text-base-content/65">
                                No need to be pixel pefect. Tell us exactly where your characters' head and feet are, and we'll do the rest... that
                                is, once you decide how tall your characters are ;)
                            </dd>
                        </div>
                        <div>
                            <dt class="font-bold">Searchable and Scalable</dt>
                            <dd class="mt-2 text-sm leading-6 text-base-content/65">
                                Stack any of your characters up against any of your other characters... or your friends characters... or even your
                                enemies!
                            </dd>
                        </div>
                        <div>
                            <dt class="font-bold">Save and share</dt>
                            <dd class="mt-2 text-sm leading-6 text-base-content/65">
                                Save charts as an image, or share the link to your layout with others.
                            </dd>
                        </div>
                    </dl>
                    <div class="mt-8 flex justify-start">
                        <a class="btn btn-outline h-auto min-h-10 whitespace-normal text-center" href="/size-chart">Open size chart</a>
                    </div>
                </div>
            </div>
        </div>
    </section>

    <section class="bg-base-200 px-4 py-14 sm:px-6 lg:px-8 lg:py-18">
        <div class="mx-auto max-w-7xl">
            <div class="grid gap-8 border-b border-base-content/10 pb-8 lg:grid-cols-[minmax(0,0.72fr)_minmax(0,1fr)] lg:items-end">
                <div>
                    <p class="text-sm font-bold uppercase text-base-content/55">OTHER FEATURES</p>
                    <h2 class="font-display mt-3 text-3xl leading-tight sm:text-4xl">And more and more and more and more and more and...</h2>
                </div>
                <p class="max-w-2xl text-sm leading-6 text-base-content/70 lg:justify-self-end">
                    Designed to be simple and easy to use, not bloated with junk.
                </p>
            </div>
            <div class="grid border-l border-t border-base-content/10 sm:grid-cols-2 lg:grid-cols-4">
                {#each HOME_PAGE_FEATURE_BLOCKS as feature (feature.title)}
                    <article class="border-b border-r border-base-content/10 p-6">
                        <div class="flex items-baseline justify-between gap-4">
                            <h3 class="text-base font-bold leading-6">{feature.title}</h3>
                        </div>
                        <p class="mt-3 text-sm leading-6 text-base-content/65">{feature.body}</p>
                    </article>
                {/each}
            </div>
        </div>
    </section>

    <section class="border-t border-base-content/10 bg-base-100 px-4 py-12 sm:px-6 lg:px-8">
        <div
            class="mx-auto flex max-w-5xl flex-col items-stretch gap-3 sm:grid sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] sm:items-center sm:gap-5"
        >
            <a class="btn btn-outline h-auto min-h-10 whitespace-normal text-center sm:justify-self-end" href="/product-vision">Product Vision</a>
            <a class="btn btn-primary btn-lg h-auto min-h-14 whitespace-normal px-8 text-center sm:btn-xl sm:min-w-72" href="/register">
                Start your profile
            </a>
            <a class="btn btn-outline h-auto min-h-10 whitespace-normal text-center sm:justify-self-start" href="/site-policies">Site Policies</a>
        </div>
    </section>
</main>
