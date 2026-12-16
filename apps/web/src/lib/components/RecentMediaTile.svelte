<script lang="ts">
import type {RecentMediaItem} from '@myoc/server/recentFeed'
import type {RecentMediaGroup} from '../recentFeedLayout'

type Props = {
    item: RecentMediaItem
    collapsible?: boolean
    expanded?: boolean
    group?: RecentMediaGroup
    moreCount?: number
    onclick?: (event: MouseEvent) => void
}

let {item, collapsible = false, expanded = false, group, moreCount = 0, onclick}: Props = $props()

let image = $state<HTMLImageElement>()
let revealed = $state(false)
let fallbackAttempted = $state(false)
let skeletonHidden = $state(false)

const aspect = $derived(item.width / item.height)
const style = $derived(`--media-aspect:${aspect};--media-width:${item.width};--media-height:${item.height};`)
const uploadLabel = $derived(moreCount === 1 ? 'upload' : 'uploads')

$effect(() => {
    const element = image
    if (!element) return
    if (element.complete) {
        if (element.naturalWidth > 0) reveal()
        else if (element.src) useOriginal()
    }
})

function reveal(): void {
    revealed = true
    skeletonHidden = true
}

function useOriginal(): void {
    if (!image) return
    if (!fallbackAttempted && image.src !== item.originalSrc) {
        fallbackAttempted = true
        image.src = item.originalSrc
        return
    }
    reveal()
}

const characterAvatar = $derived({
    alt: `${item.character.name} avatar`,
    initial: item.character.name.charAt(0).toUpperCase(),
    url: item.character.avatarUrl,
})
const ownerAvatar = $derived({
    alt: `${item.user.username} avatar`,
    initial: item.user.initial,
    url: item.user.avatarUrl,
})
</script>

<article
    class="recent-media-tile card card-border group relative min-w-0 overflow-hidden bg-base-200 md:block md:border-0"
    data-media-id={item.id}
    style={style}
>
    <a
        aria-label="View {item.character.name}'s character page"
        class="recent-media-image-shell relative block overflow-hidden bg-base-300"
        href={item.character.href}
    >
        <div aria-hidden="true" class="skeleton absolute inset-0 rounded-none" class:hidden={skeletonHidden}></div>
        <img
            bind:this={image}
            alt={item.alt}
            class="absolute inset-0 h-full w-full object-contain transition-opacity motion-reduce:transition-none"
            class:opacity-0={!revealed}
            decoding="async"
            height={item.height}
            loading="lazy"
            onerror={useOriginal}
            onload={reveal}
            src={item.previewSrc}
            width={item.width}
        />
    </a>

    <div class="card-body p-3 md:hidden">
        <div class="grid grid-cols-2 items-center gap-3">
            <a class="flex min-w-0 max-w-full items-center gap-2 text-base-content" href={item.character.href}>
                {#if characterAvatar.url}
                    <div class="avatar shrink-0">
                        <div class="h-9 w-9 rounded-full">
                            <img alt={characterAvatar.alt} class="h-9 w-9 object-cover" height="36" loading="lazy" src={characterAvatar.url} width="36" />
                        </div>
                    </div>
                {:else}
                    <div class="avatar avatar-placeholder shrink-0">
                        <div class="h-9 w-9 rounded-full bg-neutral text-neutral-content">
                            <span class="text-sm font-bold">{characterAvatar.initial}</span>
                        </div>
                    </div>
                {/if}
                <span class="min-w-0">
                    <span class="block text-xs text-base-content/70">Character</span>
                    <span class="block truncate font-semibold">{item.character.name}</span>
                </span>
            </a>
            <a
                class="recent-media-owner-credit flex min-w-0 max-w-full flex-row-reverse items-center gap-2 text-right text-base-content"
                href={item.user.href}
            >
                {#if ownerAvatar.url}
                    <div class="avatar shrink-0">
                        <div class="h-9 w-9 rounded-full">
                            <img alt={ownerAvatar.alt} class="h-9 w-9 object-cover" height="36" loading="lazy" src={ownerAvatar.url} width="36" />
                        </div>
                    </div>
                {:else}
                    <div class="avatar avatar-placeholder shrink-0">
                        <div class="h-9 w-9 rounded-full bg-neutral text-neutral-content">
                            <span class="text-sm font-bold">{ownerAvatar.initial}</span>
                        </div>
                    </div>
                {/if}
                <span class="min-w-0">
                    <span class="block text-xs text-base-content/70">Uploader</span>
                    <span class="block truncate font-semibold">{item.user.username}</span>
                </span>
            </a>
        </div>
    </div>

    <div
        class="pointer-events-none absolute inset-x-0 bottom-0 z-10 hidden translate-y-1 bg-linear-to-t from-neutral/90 via-neutral/50 to-transparent p-3 pt-12 opacity-0 transition md:flex md:group-focus-within:translate-y-0 md:group-focus-within:opacity-100 md:group-hover:translate-y-0 md:group-hover:opacity-100 motion-reduce:transition-none"
    >
        <div class="recent-media-overlay-credits flex w-full items-end justify-between gap-3">
            <a class="pointer-events-auto flex min-w-0 max-w-full items-center gap-2 text-neutral-content drop-shadow-md" href={item.character.href}>
                <span class="min-w-0">
                    <span class="block text-xs text-neutral-content/75">Character</span>
                    <span class="block truncate font-semibold">{item.character.name}</span>
                </span>
            </a>
            <a
                class="recent-media-owner-credit pointer-events-auto flex min-w-0 max-w-full flex-row-reverse items-center gap-2 text-right text-neutral-content drop-shadow-md"
                href={item.user.href}
            >
                <span class="min-w-0">
                    <span class="block text-xs text-neutral-content/75">Uploader</span>
                    <span class="block truncate font-semibold">{item.user.username}</span>
                </span>
            </a>
        </div>
    </div>

    {#if collapsible && group}
        <button
            aria-expanded={expanded ? 'true' : 'false'}
            aria-label={expanded
                ? `Hide ${moreCount} ${uploadLabel} for ${item.character.name} by ${item.user.username}`
                : `Show ${moreCount} more ${uploadLabel} for ${item.character.name} by ${item.user.username}`}
            class="btn btn-neutral absolute inset-x-3 top-3 z-20 h-auto min-h-12 min-w-0 justify-between gap-2 px-3 py-2 opacity-90 transition-opacity hover:opacity-100 focus-visible:opacity-100 motion-reduce:transition-none"
            data-recent-stack-toggle=""
            data-stack-run={group.id}
            onclick={(event) => onclick?.(event)}
            type="button"
        >
            <span class="min-w-0 truncate text-left font-bold">{expanded ? `Hide ${moreCount} ${uploadLabel}` : `Show ${moreCount} more ${uploadLabel}`}</span>
            <svg aria-hidden="true" class="h-5 w-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                <path d="M5 12h14" stroke-linecap="round" stroke-width="2" />
                <path
                    class={expanded
                        ? 'opacity-0 transition-opacity motion-reduce:transition-none'
                        : 'transition-opacity motion-reduce:transition-none'}
                    d="M12 5v14"
                    stroke-linecap="round"
                    stroke-width="2"
                />
            </svg>
        </button>
    {/if}
</article>
