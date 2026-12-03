<script lang="ts">
import type {SizeChartCharacterSearchResult} from '@myoc/server/sizeChart'
import {onMount} from 'svelte'
import {exportSizeChartPng} from '../../lib/sizeChart/exportPng'
import {type AlphaMask, alphaChannel, findOpaqueBounds, hitTest, opaqueTopPixel, pendingAlphaMask} from '../../lib/sizeChart/hitTest'
import {
    alphabeticalCharacters,
    CHART_PAD,
    type ChartCharacter,
    type ChartLayout,
    characterLayer,
    characterXPct,
    clamp,
    computeChartLayout,
    formatHeight,
    gridLines,
    LABEL_ROW_HEIGHT,
    layeredCharacters,
    MAX_LAYER,
    MAX_LAYOUT_CHARACTERS,
    maxCharacterLayer,
    normalizeLayoutNumber,
} from '../../lib/sizeChart/layout'
import {encodePackedLayout, isSizeChartId, type PackedPlacement, parseLayoutParam} from '../../lib/sizeChart/packedLayout'

const URL_SYNC_DEBOUNCE_MS = 200
const SEARCH_DEBOUNCE_MS = 220

let query = $state('')
let searchItems = $state<SizeChartCharacterSearchResult[]>([])
let searching = $state(false)
let searchError = $state('')
let characters = $state<ChartCharacter[]>([])
let selectedId = $state('')
let restoreError = $state('')
let isRestoringLayout = $state(false)
let isExporting = $state(false)
let plotCursor = $state('default')
let plotWidth = $state(0)
let plotHeight = $state(0)
let maskVersion = $state(0)

let plotEl = $state<HTMLDivElement | undefined>()

// Canvas pixel access is browser-only imperative work kept outside reactivity.
const alphaMasks = new Map<string, AlphaMask>()
let labelMeasureContext: CanvasRenderingContext2D | null = null
let disposed = false

// URL bookkeeping mirrors the shared-link contract, not presentation state.
let keepIncomingUrl = false
let hasIncomingLayoutUrl = false
let layoutUrlSyncTimer = 0
let searchTimer = 0
let searchToken = 0

function measureLabel(text: string, font: string): number {
    if (!labelMeasureContext) {
        labelMeasureContext = document.createElement('canvas').getContext('2d')
    }
    if (!labelMeasureContext) {
        return String(text).length * 7
    }
    labelMeasureContext.font = font
    return labelMeasureContext.measureText(String(text)).width
}

function maskFor(character: ChartCharacter): AlphaMask {
    const existing = alphaMasks.get(character.id)
    if (existing) return existing

    const mask = pendingAlphaMask()
    alphaMasks.set(character.id, mask)

    const image = new Image()
    image.onload = () => {
        try {
            const width = image.naturalWidth || character.image.naturalWidth || 1
            const height = image.naturalHeight || character.image.naturalHeight || 1
            const canvas = document.createElement('canvas')
            const context = canvas.getContext('2d', {willReadFrequently: true})
            if (!context) throw new Error('Canvas unavailable.')
            canvas.width = width
            canvas.height = height
            context.drawImage(image, 0, 0, width, height)
            const alpha = alphaChannel(context.getImageData(0, 0, width, height).data)
            mask.status = 'ready'
            mask.width = width
            mask.height = height
            mask.alpha = alpha
            mask.opaqueBounds = findOpaqueBounds(alpha, width, height)
        } catch {
            mask.status = 'failed'
        }
        if (!disposed) maskVersion += 1
    }
    image.onerror = () => {
        mask.status = 'failed'
        if (!disposed) maskVersion += 1
    }
    image.crossOrigin = 'anonymous'
    image.src = character.image.url
    return mask
}

const selectedCharacter = $derived(characters.find((character) => character.id === selectedId) ?? null)
const rosterCharacters = $derived(alphabeticalCharacters(characters))
const orderedByLayer = $derived(layeredCharacters(characters))

const layout = $derived.by((): ChartLayout | null => {
    // Reading maskVersion makes the layout recompute when an alpha mask settles.
    const settledVersion = maskVersion
    void settledVersion
    if (characters.length === 0 || plotWidth === 0) return null
    return computeChartLayout({
        characters,
        plotWidth,
        plotHeight,
        measureLabel,
        opaqueTopPixel: (character) => opaqueTopPixel(character, maskFor(character)),
    })
})

const chartGridLines = $derived(layout ? gridLines(layout.chartMax) : [])
const chartStatus = $derived(`${characters.length} ${characters.length === 1 ? 'character' : 'characters'}`)

function scheduleLayoutUrlSync(): void {
    if (isRestoringLayout) return
    keepIncomingUrl = false
    if (layoutUrlSyncTimer) window.clearTimeout(layoutUrlSyncTimer)
    layoutUrlSyncTimer = window.setTimeout(() => {
        layoutUrlSyncTimer = 0
        syncLayoutUrl()
    }, URL_SYNC_DEBOUNCE_MS)
}

function syncLayoutUrl(): void {
    if (disposed || isRestoringLayout || keepIncomingUrl) return
    const url = new URL(window.location.href)
    url.searchParams.delete('characters')
    url.searchParams.delete('character')
    if (characters.length === 0) {
        if (hasIncomingLayoutUrl) return
        url.searchParams.delete('layout')
    } else {
        const packedLayout = encodePackedLayout(characters, selectedId)
        if (!packedLayout) return
        hasIncomingLayoutUrl = false
        url.searchParams.set('layout', packedLayout)
    }
    const nextUrl = url.pathname + url.search + url.hash
    if (nextUrl === window.location.pathname + window.location.search + window.location.hash) return
    window.history.replaceState(window.history.state, '', nextUrl)
}

function createChartCharacter(item: SizeChartCharacterSearchResult, placement?: PackedPlacement | null): ChartCharacter {
    const heightChart = item.heightChart
    if (!heightChart) {
        throw new Error('Character has no height chart.')
    }
    const topLayer = clamp(maxCharacterLayer(characters) + 1, 1, MAX_LAYER)
    return {
        id: item.id,
        sizeChartId: item.sizeChartId,
        name: item.name,
        ownerUsername: item.ownerUsername,
        profileImageUrl: item.profileImageUrl,
        heightMeters: heightChart.height.meters,
        image: heightChart.image,
        calibration: heightChart.calibration,
        xPct: placement ? normalizeLayoutNumber(placement.xPct, 50, 0, 100) : 50,
        flipped: placement ? Boolean(placement.flipped) : false,
        layer: placement ? normalizeLayoutNumber(placement.layer, topLayer, 1, MAX_LAYER) : topLayer,
    }
}

function addCharacter(item: SizeChartCharacterSearchResult | undefined): void {
    if (isRestoringLayout) return
    if (!item?.hasSizeChart || !item.heightChart?.image) return
    if (characters.some((character) => character.id === item.id)) return
    if (characters.length >= MAX_LAYOUT_CHARACTERS) return
    characters.push(createChartCharacter(item))
    selectedId = item.id
    syncLayoutUrl()
}

function removeCharacter(id: string): void {
    alphaMasks.delete(id)
    characters = characters.filter((character) => character.id !== id)
    if (selectedId === id) selectedId = ''
    syncLayoutUrl()
}

function moveCharacterLayer(id: string, direction: 'up' | 'down'): void {
    const ordered = layeredCharacters(characters)
    const fromIndex = ordered.findIndex((character) => character.id === id)
    if (fromIndex === -1) return
    const toIndex = direction === 'up' ? fromIndex - 1 : fromIndex + 1
    if (toIndex < 0 || toIndex >= ordered.length) return
    const [character] = ordered.splice(fromIndex, 1)
    if (!character) return
    ordered.splice(toIndex, 0, character)
    ordered.forEach((item, index) => {
        item.layer = clamp(ordered.length - index, 1, MAX_LAYER)
    })
    selectedId = id
    syncLayoutUrl()
}

function setPlacementX(event: Event): void {
    if (!selectedCharacter) return
    const value = Number((event.target as HTMLInputElement).value)
    selectedCharacter.xPct = clamp(Number.isFinite(value) ? value : 0, 0, 100)
    scheduleLayoutUrlSync()
}

function setFlipped(event: Event): void {
    if (!selectedCharacter) return
    selectedCharacter.flipped = (event.target as HTMLInputElement).checked
    syncLayoutUrl()
}

async function runSearch(nextQuery: string): Promise<void> {
    const trimmed = nextQuery.trim()
    searchError = ''
    if (!trimmed) {
        searchItems = []
        searching = false
        return
    }
    searching = true
    const token = ++searchToken
    try {
        const response = await fetch(`/api/search/size-chart-characters?q=${encodeURIComponent(trimmed)}`, {
            headers: {accept: 'application/json'},
        })
        const body = (await response.json().catch(() => ({}))) as {error?: string; items?: unknown}
        if (token !== searchToken) return
        if (!response.ok) {
            throw new Error(body.error || 'Search failed.')
        }
        searchItems = Array.isArray(body.items) ? body.items : []
    } catch (error) {
        if (token !== searchToken) return
        searchError = error instanceof Error ? error.message : 'Search failed.'
        searchItems = []
    } finally {
        if (token === searchToken) searching = false
    }
}

function onSearchInput(event: Event): void {
    const value = (event.target as HTMLInputElement).value
    query = value
    window.clearTimeout(searchTimer)
    searchTimer = window.setTimeout(() => void runSearch(value), SEARCH_DEBOUNCE_MS)
}

function characterAt(event: MouseEvent | PointerEvent): string | null {
    const plot = plotEl
    if (!plot || !layout || characters.length === 0) return null
    const rect = plot.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    const plotHeightPx = plot.clientHeight || 0
    if (x < 0 || x > rect.width || y < 0 || y > plotHeightPx) return null
    return hitTest(layout, plotHeightPx, x, y, maskFor)?.character.id ?? null
}

function onPlotClick(event: MouseEvent): void {
    if (characters.length === 0) return
    event.preventDefault()
    event.stopPropagation()
    selectedId = characterAt(event) ?? ''
}

function onPlotPointerMove(event: PointerEvent): void {
    plotCursor = characterAt(event) ? 'pointer' : 'default'
}

async function restoreLayoutFromUrl(): Promise<void> {
    const params = new URLSearchParams(window.location.search)
    hasIncomingLayoutUrl = params.has('layout')
    const sharedLayout = parseLayoutParam(params.get('layout'))
    if (!sharedLayout || sharedLayout.characters.length === 0) return

    isRestoringLayout = true
    try {
        const placements = new Map(sharedLayout.characters.map((character) => [character.lookupId, character]))
        const lookupIds = sharedLayout.characters.map((character) => character.lookupId)
        const response = await fetch(`/api/search/size-chart-characters/by-id?ids=${encodeURIComponent(lookupIds.join(','))}`, {
            headers: {accept: 'application/json'},
        })
        const body = (await response.json().catch(() => ({}))) as {error?: string; items?: unknown}
        if (!response.ok) {
            throw new Error(body.error || 'Could not load shared size chart.')
        }
        const items: SizeChartCharacterSearchResult[] = Array.isArray(body.items) ? body.items : []
        const itemsById = new Map<string, SizeChartCharacterSearchResult>()
        items.forEach((item) => {
            itemsById.set(item.id, item)
            if (isSizeChartId(item.sizeChartId)) {
                itemsById.set(item.sizeChartId, item)
            }
        })
        const restored: ChartCharacter[] = []
        const missingNames: string[] = []
        lookupIds.forEach((lookupId) => {
            const item = itemsById.get(lookupId)
            if (!item?.hasSizeChart || !item.heightChart?.image) {
                missingNames.push(item?.name || lookupId)
                return
            }
            restored.push(createChartCharacter(item, placements.get(lookupId)))
        })
        characters = restored
        if (missingNames.length > 0 && lookupIds.length > missingNames.length) {
            keepIncomingUrl = true
            restoreError = `Missing from this shared size chart: ${missingNames.join(', ')}. The shared link stays unchanged until you edit the chart.`
        }
        const selectedItem = sharedLayout.selectedLookupId ? itemsById.get(sharedLayout.selectedLookupId) : null
        selectedId = selectedItem && restored.some((character) => character.id === selectedItem.id) ? selectedItem.id : ''
        if (restored.length === 0) {
            restoreError = 'Could not load any characters from this shared size chart.'
        }
    } catch (error) {
        restoreError = error instanceof Error ? error.message : 'Could not load shared size chart.'
    } finally {
        isRestoringLayout = false
        syncLayoutUrl()
    }
}

async function onExportClick(): Promise<void> {
    if (!layout || characters.length === 0 || isExporting) return
    isExporting = true
    try {
        await exportSizeChartPng(layout, plotWidth, plotHeight)
    } catch (error) {
        window.alert(error instanceof Error ? error.message : 'Could not export the chart.')
    } finally {
        isExporting = false
    }
}

onMount(() => {
    void restoreLayoutFromUrl()
    return () => {
        disposed = true
        window.clearTimeout(searchTimer)
        if (layoutUrlSyncTimer) window.clearTimeout(layoutUrlSyncTimer)
    }
})

function isAdded(item: SizeChartCharacterSearchResult): boolean {
    return characters.some((character) => character.id === item.id)
}

function isChartFull(): boolean {
    return characters.length >= MAX_LAYOUT_CHARACTERS
}

function isActionDisabled(item: SizeChartCharacterSearchResult): boolean {
    return !item.hasSizeChart || isAdded(item) || isChartFull() || isRestoringLayout
}

function addActionLabel(item: SizeChartCharacterSearchResult): string {
    if (isAdded(item)) return 'Added'
    if (isRestoringLayout) return 'Loading...'
    if (isChartFull()) return 'Chart full'
    return 'Add'
}
</script>

<svelte:head>
    <title>Size Chart | MyOC</title>
</svelte:head>

<main class="size-chart-page px-3 py-6 sm:px-6">
    <div class="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
            <p class="text-sm font-bold uppercase tracking-wide text-base-content/60">Browse</p>
            <h1 class="text-4xl font-bold">Size Chart</h1>
        </div>
    </div>
    <div class="alert alert-warning alert-dash mb-4" role="alert">
        <span>This feature does not yet support content preferences. You may see NSFW media unexpectedly.</span>
    </div>
    <div class="size-chart-shell">
        <section class="size-chart-panel">
            <div class="flex items-center justify-between gap-3 border-b border-base-300 px-4 py-3">
                <strong>{chartStatus}</strong>
                <button class="btn btn-outline btn-sm" disabled={characters.length === 0 || isExporting} onclick={() => void onExportClick()} type="button">
                    {isExporting ? 'Exporting...' : 'Export PNG'}
                </button>
            </div>
            <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
            <div
                bind:this={plotEl}
                bind:clientHeight={plotHeight}
                bind:clientWidth={plotWidth}
                class="size-chart-plot"
                onclick={onPlotClick}
                onpointerleave={() => (plotCursor = 'default')}
                onpointermove={onPlotPointerMove}
                style:cursor={plotCursor}
            >
                {#if !layout}
                    <div class="size-chart-empty">Add characters to build a size chart</div>
                {:else}
                    {#each chartGridLines as line (line.meters)}
                        <div class="size-chart-grid-line" style:bottom="{CHART_PAD + line.meters * layout.pxPerMeter}px">
                            <span>{line.label}</span>
                        </div>
                    {/each}
                    {#each layout.items as item (item.character.id)}
                        <button
                            class="size-chart-character"
                            class:is-selected={item.character.id === selectedId}
                            style:bottom="{CHART_PAD}px"
                            style:left="{item.left}px"
                            style:width="{item.imageWidth}px"
                            style:z-index={item.layer}
                            tabindex="-1"
                            type="button"
                        >
                            {#if item.virtualFootGap > 0}
                                <div class="size-chart-virtual-foot" style:height="{item.virtualFootGap + item.imageHeight / 2}px"></div>
                            {/if}
                            <img
                                alt={item.character.name}
                                src={item.character.image.url}
                                style:bottom="{item.imageBottomOffset}px"
                                style:height="{item.imageHeight}px"
                                style:transform={item.character.flipped ? 'scaleX(-1)' : 'none'}
                                style:width="{item.imageWidth}px"
                            />
                        </button>
                    {/each}
                {/if}
            </div>
            {#if layout}
                <div class="size-chart-label-row" style:height="{layout.labelRows * LABEL_ROW_HEIGHT}px">
                    {#each layout.items as item (item.character.id)}
                        <div
                            aria-hidden="true"
                            class="size-chart-label-connector"
                            style:height="{item.labelTop}px"
                            style:left="{item.labelLeft + item.labelAnchorX}px"
                            style:z-index={item.layer}
                        ></div>
                        <button
                            class="size-chart-label"
                            onclick={() => (selectedId = item.character.id)}
                            style:left="{item.labelLeft}px"
                            style:top="{item.labelTop}px"
                            style:width="{item.labelWidth}px"
                            style:z-index={item.layer}
                            type="button"
                        >
                            <strong>{item.character.name}</strong>
                            <span>{formatHeight(item.character.heightMeters)}</span>
                        </button>
                    {/each}
                </div>
            {/if}
        </section>
        <aside class="size-chart-side">
            <section class="size-chart-panel p-4">
                <label class="fieldset">
                    <span class="fieldset-label">Search Characters</span>
                    <input autocomplete="off" class="input input-bordered w-full" oninput={onSearchInput} placeholder="username character name" type="search" />
                </label>
                <div class="size-chart-results mt-3">
                    {#if restoreError}
                        <div class="alert alert-error" role="alert">{restoreError}</div>
                    {/if}
                    {#if searchError}
                        <div class="alert alert-error" role="alert">{searchError}</div>
                    {/if}
                    {#if isRestoringLayout}
                        <div class="size-chart-muted">Loading your shared size chart. Adding is paused until it finishes.</div>
                    {:else if isChartFull()}
                        <div class="size-chart-muted">This size chart is full. Remove a character before adding another.</div>
                    {/if}
                    {#if searching}
                        <div class="size-chart-muted">Searching...</div>
                    {:else if !query.trim()}
                        {#if !isRestoringLayout && !isChartFull()}
                            <div class="size-chart-muted">Search for a character to add.</div>
                        {/if}
                    {:else if searchItems.length === 0 && !restoreError && !searchError}
                        <div class="size-chart-muted">No characters found.</div>
                    {:else}
                        {#each searchItems as item (item.id)}
                            <button class="size-chart-result" class:is-disabled={isActionDisabled(item)} disabled={isActionDisabled(item)} onclick={() => addCharacter(item)} type="button">
                                <img alt={item.name} src={item.profileImageUrl} />
                                <span><strong>{item.name}</strong><small>by {item.ownerUsername}</small></span>
                                {#if item.hasSizeChart && item.heightChart}
                                    <span class="badge badge-primary badge-sm">{formatHeight(item.heightChart.height.meters)}</span>
                                {:else}
                                    <span class="badge badge-outline badge-sm">no size chart</span>
                                {/if}
                                <em>{addActionLabel(item)}</em>
                            </button>
                        {/each}
                    {/if}
                </div>
            </section>
            <section class="size-chart-panel p-4">
                <div class="mb-3 flex items-center justify-between">
                    <h2 class="font-bold">On Chart</h2>
                </div>
                <div class="size-chart-roster">
                    {#if rosterCharacters.length === 0}
                        <div class="size-chart-muted">No characters on the chart.</div>
                    {/if}
                    {#each rosterCharacters as character (character.id)}
                        <div class="size-chart-roster-item" class:is-selected={character.id === selectedId}>
                            <button class="size-chart-roster-thumb" onclick={() => (selectedId = character.id)} type="button">
                                <img alt={character.name} src={character.profileImageUrl} style:transform={character.flipped ? 'scaleX(-1)' : 'none'} />
                            </button>
                            <button class="size-chart-roster-meta" onclick={() => (selectedId = character.id)} type="button">
                                <strong>{character.name}</strong>
                                <small>{character.ownerUsername} / {formatHeight(character.heightMeters)} / layer {characterLayer(character)}</small>
                            </button>
                            <button class="btn btn-ghost btn-xs" onclick={() => removeCharacter(character.id)} type="button">Remove</button>
                        </div>
                    {/each}
                </div>
            </section>
            <section class="size-chart-panel p-4">
                <div class="mb-3 flex items-center justify-between">
                    <h2 class="font-bold">Placement</h2>
                </div>
                {#if selectedCharacter}
                    <div class="size-chart-placement-editor">
                        <div class="size-chart-placement-head">
                            <strong>{selectedCharacter.name}</strong>
                            <span>{formatHeight(selectedCharacter.heightMeters)}</span>
                        </div>
                        <label class="size-chart-range-row">
                            <span><span>Left / Right</span><output>{Math.round(characterXPct(selectedCharacter))}%</output></span>
                            <input max="100" min="0" step="1" type="range" value={characterXPct(selectedCharacter)} oninput={setPlacementX} />
                        </label>
                        <label class="size-chart-switch-row">
                            <span>Flip horizontal</span>
                            <input type="checkbox" checked={selectedCharacter.flipped} onchange={setFlipped} />
                        </label>
                        <div class="size-chart-layer-row">
                            <button
                                class="btn btn-outline btn-sm"
                                disabled={selectedCharacter.id === orderedByLayer[0]?.id}
                                onclick={() => moveCharacterLayer(selectedCharacter.id, 'up')}
                                type="button"
                            >
                                Layer up
                            </button>
                            <button
                                class="btn btn-outline btn-sm"
                                disabled={selectedCharacter.id === orderedByLayer[orderedByLayer.length - 1]?.id}
                                onclick={() => moveCharacterLayer(selectedCharacter.id, 'down')}
                                type="button"
                            >
                                Layer down
                            </button>
                            <span>Layer {characterLayer(selectedCharacter)}</span>
                        </div>
                        <button class="btn btn-ghost btn-sm" onclick={() => (selectedId = '')} type="button">Clear selection</button>
                    </div>
                {:else}
                    <div class="size-chart-muted">Select a character to adjust placement.</div>
                {/if}
            </section>
        </aside>
    </div>
</main>

<style>
    :global {
    .size-chart-page { min-height: calc(100vh - 4rem); }
    .size-chart-shell { display: grid; grid-template-columns: minmax(0, 1fr) minmax(320px, 390px); gap: 1rem; align-items: start; width: 100%; }
    .size-chart-panel { border: 1px solid var(--color-base-300); background: var(--color-base-200); border-radius: var(--radius-box, 0.5rem); overflow: hidden; }
    .size-chart-plot { background: linear-gradient(90deg, rgb(255 255 255 / 0.06) 1px, transparent 1px), linear-gradient(180deg, rgb(255 255 255 / 0.05) 1px, transparent 1px), #000; background-size: 64px 64px; height: clamp(460px, 68vh, 800px); overflow: hidden; position: relative; }
    .size-chart-grid-line { background: rgb(255 255 255 / 0.72); height: 1px; left: 0; position: absolute; right: 0; transform: translateY(50%); }
    .size-chart-grid-line span { background: rgb(0 0 0 / 0.86); color: white; display: inline-flex; font-size: 0.75rem; font-weight: 800; line-height: 1; padding: 0.15rem 0.45rem; transform: translateY(-50%); }
    .size-chart-character { appearance: none; background: transparent; border: 0; color: inherit; cursor: pointer; padding: 0; position: absolute; top: 0; }
    .size-chart-character.is-selected img { filter: drop-shadow(0 0 0.75rem rgb(56 245 212 / 0.34)); }
    .size-chart-character img { max-width: none; object-fit: contain; pointer-events: none; position: absolute; user-select: none; }
    .size-chart-virtual-foot { background: linear-gradient(180deg, rgb(255 255 255 / 0.08), transparent); border-left: 1px dashed rgb(255 255 255 / 0.32); border-right: 1px dashed rgb(255 255 255 / 0.32); bottom: 0; left: 50%; opacity: 0.72; pointer-events: none; position: absolute; transform: translateX(-50%); width: min(2.4rem, 44%); }
    .size-chart-empty { align-items: center; color: rgb(255 255 255 / 0.58); display: flex; font-size: 1.1rem; font-weight: 800; height: 100%; justify-content: center; padding: 1rem; text-align: center; text-transform: uppercase; }
    .size-chart-label-row { min-height: 3.5rem; overflow: hidden; position: relative; }
    .size-chart-label-connector { background: rgb(255 255 255 / 0.46); pointer-events: none; position: absolute; top: 0; transform: translateX(-50%); width: 1px; }
    .size-chart-label { appearance: none; background: rgb(0 0 0 / 0.68); border: 1px solid rgb(255 255 255 / 0.26); border-radius: var(--radius-field, 0.25rem); color: inherit; cursor: pointer; display: grid; gap: 0.05rem; justify-items: center; padding: 0.28rem 0.45rem 0.32rem; position: absolute; text-align: center; top: 0; }
    .size-chart-label:hover, .size-chart-label:focus-visible { border-color: var(--color-primary); outline: none; }
    .size-chart-label strong, .size-chart-label span { display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .size-chart-label strong { font-size: 0.82rem; line-height: 1.05; }
    .size-chart-label span { color: rgb(255 255 255 / 0.62); font-size: 0.72rem; font-weight: 800; line-height: 1.05; }
    .size-chart-side { display: grid; gap: 1rem; }
    .size-chart-results, .size-chart-roster { display: grid; gap: 0.5rem; max-height: 22rem; overflow: auto; }
    .size-chart-result, .size-chart-roster-item { align-items: center; background: var(--color-base-100); border: 1px solid var(--color-base-300); border-radius: var(--radius-field, 0.25rem); color: inherit; display: grid; gap: 0.65rem; grid-template-columns: 3rem minmax(0, 1fr) auto auto; min-height: 4rem; padding: 0.5rem; text-align: left; }
    .size-chart-result:not(.is-disabled):hover { border-color: var(--color-primary); cursor: pointer; }
    .size-chart-result.is-disabled { opacity: 0.58; }
    .size-chart-roster-item { grid-template-columns: 3rem minmax(0, 1fr) auto; }
    .size-chart-roster-item.is-selected { border-color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 10%, var(--color-base-100)); }
    .size-chart-result img, .size-chart-roster-thumb img { aspect-ratio: 1; border-radius: var(--radius-field, 0.25rem); object-fit: cover; width: 3rem; }
    .size-chart-roster-thumb, .size-chart-roster-meta { appearance: none; background: transparent; border: 0; color: inherit; min-width: 0; padding: 0; text-align: left; }
    .size-chart-roster-thumb { cursor: pointer; height: 3rem; overflow: hidden; width: 3rem; }
    .size-chart-roster-thumb img { height: 100%; object-fit: contain; }
    .size-chart-roster-meta { cursor: pointer; }
    .size-chart-result span, .size-chart-roster-item span { min-width: 0; }
    .size-chart-result strong, .size-chart-result small, .size-chart-roster-meta strong, .size-chart-roster-meta small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .size-chart-result small, .size-chart-roster-item small { color: rgb(255 255 255 / 0.62); font-size: 0.75rem; }
    .size-chart-result em { color: rgb(255 255 255 / 0.58); font-size: 0.75rem; font-style: normal; font-weight: 800; text-transform: uppercase; }
    .size-chart-placement-editor { display: grid; gap: 0.8rem; }
    .size-chart-placement-head { display: grid; gap: 0.15rem; }
    .size-chart-placement-head span { color: rgb(255 255 255 / 0.62); font-size: 0.78rem; font-weight: 800; }
    .size-chart-range-row { display: grid; gap: 0.35rem; }
    .size-chart-range-row > span { align-items: center; color: rgb(255 255 255 / 0.72); display: flex; font-size: 0.78rem; font-weight: 900; justify-content: space-between; text-transform: uppercase; }
    .size-chart-range-row input { accent-color: var(--color-primary); width: 100%; }
    .size-chart-switch-row { align-items: center; background: var(--color-base-100); border: 1px solid var(--color-base-300); border-radius: var(--radius-field, 0.25rem); display: flex; font-weight: 800; gap: 1rem; justify-content: space-between; min-height: 2.7rem; padding: 0.55rem 0.65rem; }
    .size-chart-switch-row input { accent-color: var(--color-primary); height: 1.35rem; width: 2.7rem; }
    .size-chart-layer-row { align-items: center; display: grid; gap: 0.45rem; grid-template-columns: 1fr 1fr auto; }
    .size-chart-layer-row span { color: rgb(255 255 255 / 0.62); font-size: 0.75rem; font-weight: 800; white-space: nowrap; }
    .size-chart-muted { border: 1px dashed var(--color-base-300); border-radius: var(--radius-field, 0.25rem); color: rgb(255 255 255 / 0.58); padding: 1rem; text-align: center; }
    @media (max-width: 1000px) { .size-chart-shell { grid-template-columns: 1fr; } }
    }
</style>
