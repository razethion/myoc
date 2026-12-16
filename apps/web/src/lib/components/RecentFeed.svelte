<script lang="ts">
import type {RecentMediaItem, RecentMediaPage} from '@myoc/server/recentFeed'
import {tick} from 'svelte'
import RecentMediaTile from '#lib/components/RecentMediaTile.svelte'
import {browser} from '$app/env'
import {
    chunkRecentLayoutEntries,
    groupSequentialRecentMediaItems,
    type RecentLayoutEntry,
    recentLayoutEntries,
    recentMinimumTilesPerRow,
} from '../recentFeedLayout'

type Props = {
    page: RecentMediaPage
    showNsfw: boolean
    showUnapproved: boolean
    signedIn: boolean
    csrfToken: string | null
}

let {page, showNsfw, showUnapproved, signedIn, csrfToken}: Props = $props()

const stackDefaultKey = 'myoc:recent-media:expand-groups'
const statePollMinMs = 51000
const statePollJitterMs = 18001

// The component mounts once per page load; seeding from the initial props is intentional.
// svelte-ignore state_referenced_locally
let items = $state<RecentMediaItem[]>([...page.items])
// svelte-ignore state_referenced_locally
let pageCursor = $state<string | null>(page.nextCursor)
// svelte-ignore state_referenced_locally
let headCursor = $state<string | null>(page.head)
// svelte-ignore state_referenced_locally
let hasMore = $state(page.nextCursor !== null)
let loading = $state(false)
let errorMessage = $state('')
let showError = $state(false)
// svelte-ignore state_referenced_locally
let currentShowNsfw = $state(showNsfw)
// svelte-ignore state_referenced_locally
let currentShowUnapproved = $state(showUnapproved)
let minimumRowSize = $state(4)
let expandedKeys = $state<Set<string>>(new Set())
let frozenRowSizes = $state<number[]>([])
let expandGroupsByDefault = $state(false)
let updateVisible = $state(false)
let updateMessage = $state('New uploads are available.')
let updateCount = $state(0)
let stateInFlight: Promise<StateBody | null> | null = null
let statePollId = 0

type StateBody = {head: string | null; newCount: number}

class FeedPageError extends Error {
    code: string | undefined
}

const groups = $derived(groupSequentialRecentMediaItems(items))
const entries = $derived(recentLayoutEntries(groups, expandedKeys))
const rows = $derived(chunkRecentLayoutEntries(entries, minimumRowSize, frozenRowSizes))
const isEmpty = $derived(items.length === 0)
const loadButtonLabel = $derived(errorMessage && !loading ? 'Try again' : 'Load more')

function readExpandDefault(): boolean {
    if (!browser) return false
    try {
        return localStorage.getItem(stackDefaultKey) === 'true'
    } catch {
        return false
    }
}

function persistExpandDefault(expanded: boolean): void {
    if (!browser) return
    try {
        localStorage.setItem(stackDefaultKey, expanded ? 'true' : 'false')
    } catch {
        // Keep the preference for this page when browser storage is unavailable.
    }
}

function entryStackKey(entry: RecentLayoutEntry): string | null {
    return entry.kind === 'stack' ? entry.group.id : (entry.stack?.group.id ?? null)
}

function toggleStack(key: string, button?: HTMLElement): void {
    const clickedRowIndex = rows.findIndex((row) => row.some((entry) => entryStackKey(entry) === key))
    const anchorTop = button?.getBoundingClientRect().top
    const nextFrozen = clickedRowIndex > 0 ? rows.slice(0, clickedRowIndex).map((row) => row.length) : []
    const next = new Set(expandedKeys)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    frozenRowSizes = nextFrozen
    expandedKeys = next

    if (button) {
        void tick().then(() => {
            if (!browser) return
            const nextButton = Array.from(document.querySelectorAll<HTMLElement>('[data-recent-stack-toggle]')).find(
                (element) => element.dataset.stackRun === key,
            )
            if (!nextButton) return
            if (Number.isFinite(anchorTop)) {
                const offset = nextButton.getBoundingClientRect().top - (anchorTop as number)
                if (Math.abs(offset) >= 1) window.scrollBy(0, offset)
            }
            nextButton.focus({preventScroll: true})
        })
    }
}

function setAllStacksExpanded(expanded: boolean): void {
    frozenRowSizes = []
    expandedKeys = expanded ? new Set(groups.map((group) => group.id)) : new Set()
}

function readCursor(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 && value.length <= 512 ? value : null
}

async function requestFeedPage(cursor: string | null): Promise<RecentMediaPage> {
    const params = new URLSearchParams({
        limit: '24',
        nsfw: currentShowNsfw ? 'true' : 'false',
        unapproved: currentShowUnapproved ? 'true' : 'false',
    })
    if (cursor) params.set('cursor', cursor)
    const response = await fetch(`/api/recent-media?${params.toString()}`, {headers: {accept: 'application/json'}})
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>

    if (!response.ok) {
        const message = typeof body.error === 'string' ? body.error : 'Could not load uploads.'
        const failure = new FeedPageError(message)
        if (response.status === 400 && cursor) failure.code = 'recent-cursor-invalid'
        throw failure
    }
    if (!Array.isArray(body.items)) throw new Error('The recent uploads response was invalid.')

    return body as unknown as RecentMediaPage
}

function adoptPage(body: RecentMediaPage, append: boolean): void {
    if (!append) {
        frozenRowSizes = []
        items = []
        expandedKeys = expandGroupsByDefault ? new Set(groups.map((group) => group.id)) : new Set()
    } else {
        frozenRowSizes = rows.map((row) => row.length)
    }
    const known = new Set(items.map((item) => item.id))
    items = [...items, ...body.items.filter((item) => !known.has(item.id))]
    pageCursor = readCursor(body.nextCursor)
    hasMore = pageCursor !== null
    if (!append) {
        headCursor = readCursor(body.head)
        updateVisible = false
    }
}

async function loadMore(): Promise<void> {
    if (loading || !hasMore || !pageCursor) return
    loading = true
    showError = false
    try {
        const body = await requestFeedPage(pageCursor)
        adoptPage(body, true)
    } catch (cause) {
        if (cause instanceof FeedPageError && cause.code === 'recent-cursor-invalid') {
            hasMore = false
            updateCount = 0
            updateMessage = 'This upload list changed. Refresh it to keep browsing.'
            updateVisible = true
            return
        }
        errorMessage = cause instanceof Error ? cause.message : 'Could not load more uploads.'
        showError = true
    } finally {
        loading = false
    }
}

async function reloadFeed(): Promise<boolean> {
    const body = await requestFeedPage(null)
    adoptPage(body, false)
    return true
}

async function persistUnapprovedPreference(next: boolean): Promise<void> {
    if (!signedIn || !csrfToken) return
    const response = await fetch('/api/users/me/recent-media-preference', {
        method: 'POST',
        headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            'x-csrf-token': csrfToken,
        },
        body: JSON.stringify({showUnapproved: next}),
    })
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (!response.ok) throw new Error(typeof body.error === 'string' ? body.error : 'Could not save your unapproved media preference.')
}

async function applyFilters(nextNsfw: boolean, nextUnapproved: boolean, persistUnapproved: boolean): Promise<void> {
    if (loading) return
    const previousNsfw = currentShowNsfw
    const previousUnapproved = currentShowUnapproved
    loading = true
    showError = false
    currentShowNsfw = nextNsfw
    currentShowUnapproved = nextUnapproved
    try {
        await reloadFeed()
    } catch (cause) {
        currentShowNsfw = previousNsfw
        currentShowUnapproved = previousUnapproved
        errorMessage = cause instanceof Error ? cause.message : 'Could not update the feed.'
        showError = true
        loading = false
        return
    }
    try {
        if (persistUnapproved) await persistUnapprovedPreference(nextUnapproved)
    } catch (cause) {
        errorMessage = cause instanceof Error ? cause.message : 'Could not save your unapproved media preference.'
        showError = true
    }
    updateMessage = 'New uploads are available.'
    loading = false
}

async function refreshFeed(): Promise<void> {
    if (loading) return
    loading = true
    showError = false
    try {
        await reloadFeed()
    } catch (cause) {
        errorMessage = cause instanceof Error ? cause.message : 'Could not refresh uploads.'
        showError = true
    } finally {
        loading = false
    }
}

async function requestState(): Promise<StateBody | null> {
    if (stateInFlight) return await stateInFlight
    const requestedHead = headCursor
    const params = new URLSearchParams({
        nsfw: currentShowNsfw ? 'true' : 'false',
        unapproved: currentShowUnapproved ? 'true' : 'false',
    })
    if (requestedHead) params.set('cursor', requestedHead)
    const request = (async () => {
        const response = await fetch(`/api/recent-media/state?${params.toString()}`, {headers: {accept: 'application/json'}})
        const body = (await response.json().catch(() => ({}))) as Record<string, unknown>
        if (requestedHead !== headCursor) return null
        if (!response.ok || (body.head !== null && typeof body.head !== 'string') || !Number.isSafeInteger(body.newCount)) return null
        return body as unknown as StateBody
    })()
    stateInFlight = request
    try {
        return await request
    } finally {
        if (stateInFlight === request) stateInFlight = null
    }
}

function stopPolling(): void {
    if (statePollId) window.clearTimeout(statePollId)
    statePollId = 0
}

function schedulePoll(): void {
    if (!browser || document.visibilityState === 'hidden') return
    statePollId = window.setTimeout(
        async () => {
            await checkState()
            schedulePoll()
        },
        statePollMinMs + Math.floor(Math.random() * statePollJitterMs),
    )
}

async function checkState(): Promise<void> {
    if (document.visibilityState === 'hidden') return
    try {
        const body = await requestState()
        if (!body) return
        const currentHead = body.head === null ? '' : body.head
        if (currentHead !== (headCursor ?? '')) {
            updateCount = body.newCount
            updateMessage =
                body.newCount > 0
                    ? `${body.newCount} new upload${body.newCount === 1 ? '' : 's'} available.`
                    : 'This upload list changed. Refresh it to keep browsing.'
            updateVisible = true
        }
    } catch {
        // Keep the current list when the optional update check is unavailable.
    }
}

function handleVisibility(): void {
    if (document.visibilityState === 'hidden') stopPolling()
    else {
        void checkState()
        schedulePoll()
    }
}

let sentinel: HTMLDivElement | undefined = $state()
let resizeCleanup: (() => void) | null = null

$effect(() => {
    if (!browser) return
    expandGroupsByDefault = readExpandDefault()
    if (expandGroupsByDefault) setAllStacksExpanded(true)

    const applyWidth = () => {
        minimumRowSize = recentMinimumTilesPerRow(window.innerWidth)
    }
    applyWidth()
    const mediaQueries = ['(min-width: 768px)', '(min-width: 1024px)', '(min-width: 1280px)'].map((query) => window.matchMedia(query))
    for (const mediaQuery of mediaQueries) mediaQuery.addEventListener('change', applyWidth)
    resizeCleanup = () => {
        for (const mediaQuery of mediaQueries) mediaQuery.removeEventListener('change', applyWidth)
    }

    const observer = new IntersectionObserver(
        (records) => {
            if (records.at(-1)?.isIntersecting) void loadMore()
        },
        {rootMargin: '400px 0px'},
    )
    if (sentinel) observer.observe(sentinel)
    document.addEventListener('visibilitychange', handleVisibility)
    void checkState()
    schedulePoll()

    return () => {
        observer.disconnect()
        document.removeEventListener('visibilitychange', handleVisibility)
        stopPolling()
        resizeCleanup?.()
    }
})

function entryKey(entry: RecentLayoutEntry): string {
    return entry.kind === 'card' ? entry.item.id : `stack-${entry.group.id}`
}
</script>

<style>
    :global(.recent-media-image-shell) {
        aspect-ratio: var(--media-width) / var(--media-height);
    }

    @media (min-width: 768px) {
        :global(.recent-media-row) {
            align-items: stretch;
            display: flex;
            gap: 0.5rem;
            width: 100%;
        }

        :global(.recent-media-tile) {
            aspect-ratio: var(--media-width) / var(--media-height);
            container-type: inline-size;
            flex: var(--media-aspect) 1 0;
        }

        :global(.recent-media-row .recent-media-tile:only-child) {
            flex: 0 1 min(100%, 34rem);
        }

        :global(.recent-media-image-shell) {
            aspect-ratio: auto;
            inset: 0;
            position: absolute;
        }
    }

    @container (max-width: 15rem) {
        :global(.recent-media-overlay-credits) {
            align-items: stretch;
            flex-direction: column;
        }

        :global(.recent-media-owner-credit) {
            align-self: flex-end;
        }
    }
</style>

<header class="mb-5 border-b border-base-300 pb-5">
    <div class="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
            <p class="text-sm font-semibold uppercase tracking-widest text-primary">Browse</p>
            <h1 class="mt-1 text-4xl font-bold sm:text-5xl">Recently uploaded</h1>
        </div>
        <fieldset class="flex flex-wrap gap-2">
            <legend class="sr-only">Media filters</legend>
            <button
                aria-controls="recent-media-feed"
                aria-pressed={currentShowNsfw ? 'true' : 'false'}
                class={currentShowNsfw ? 'btn btn-sm btn-active' : 'btn btn-sm'}
                disabled={loading}
                onclick={() => void applyFilters(!currentShowNsfw, currentShowUnapproved, false)}
                type="button">{currentShowNsfw ? 'Hide NSFW media' : 'Show NSFW media'}</button
            >
            <button
                aria-controls="recent-media-feed"
                aria-pressed={currentShowUnapproved ? 'true' : 'false'}
                class={currentShowUnapproved ? 'btn btn-sm btn-active' : 'btn btn-sm'}
                disabled={loading}
                onclick={() => void applyFilters(currentShowNsfw, !currentShowUnapproved, true)}
                type="button">{currentShowUnapproved ? 'Hide unapproved' : 'Show unapproved'}</button
            >
            <button
                aria-controls="recent-media-feed"
                aria-label={expandGroupsByDefault ? 'Collapse multiple uploads by default' : 'Expand multiple uploads by default'}
                aria-pressed={expandGroupsByDefault ? 'true' : 'false'}
                class={expandGroupsByDefault ? 'btn btn-sm btn-active' : 'btn btn-sm'}
                disabled={loading}
                onclick={() => {
                    expandGroupsByDefault = !expandGroupsByDefault
                    persistExpandDefault(expandGroupsByDefault)
                    setAllStacksExpanded(expandGroupsByDefault)
                }}
                type="button">{expandGroupsByDefault ? 'Collapse uploads' : 'Expand uploads'}</button
            >
        </fieldset>
    </div>
</header>

<div class="alert mb-5 hidden sm:alert-horizontal" class:hidden={!updateVisible} data-recent-update role="status">
    <span>{updateMessage}</span>
    <button class="btn btn-sm" disabled={loading} onclick={() => void refreshFeed()} type="button"
        >{updateCount > 0 ? 'Show new uploads' : 'Refresh uploads'}</button
    >
</div>

<section
    aria-busy={loading ? 'true' : 'false'}
    aria-label="Recently uploaded character media"
    class="mx-auto grid max-w-xl gap-5 md:max-w-none md:gap-2"
    id="recent-media-feed"
>
    {#each rows as row}
        <div class="recent-media-row min-w-0 max-w-full contents md:flex">
            {#each row as entry (entryKey(entry))}
                {#if entry.kind === 'card' && entry.stack}
                    {@const stack = entry.stack}
                    <RecentMediaTile
                        collapsible
                        expanded
                        group={stack.group}
                        item={entry.item}
                        moreCount={stack.group.items.length - 1}
                        onclick={(event) => toggleStack(stack.group.id, event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined)}
                    />
                {:else if entry.kind === 'card'}
                    <RecentMediaTile item={entry.item} />
                {:else}
                    <RecentMediaTile
                        collapsible
                        group={entry.group}
                        item={entry.head}
                        moreCount={entry.group.items.length - 1}
                        onclick={(event) => toggleStack(entry.group.id, event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined)}
                    />
                {/if}
            {/each}
        </div>
    {/each}
</section>

<div class="card card-border mx-auto mt-10 max-w-lg bg-base-200 text-center" class:hidden={!isEmpty || loading || hasMore}>
    <div class="card-body">
        <h2 class="card-title justify-center">No uploads found</h2>
        <p>No character media matches these filters.</p>
    </div>
</div>

<div bind:this={sentinel} class="mt-6 min-h-12 items-center justify-center gap-3 flex" class:hidden={!hasMore}>
    <span class="loading loading-spinner loading-md" class:hidden={!loading}></span>
    <button class="btn btn-sm" class:hidden={loading} disabled={loading} onclick={() => void loadMore()} type="button"
        >{loadButtonLabel}</button
    >
</div>
<div class="mt-3 hidden text-center text-error" class:hidden={!showError} role="status">
    <p>{errorMessage || 'Could not load more uploads.'}</p>
</div>
<p class="mt-6 text-center text-sm text-base-content/60" class:hidden={hasMore || isEmpty}>You’re all caught up.</p>
