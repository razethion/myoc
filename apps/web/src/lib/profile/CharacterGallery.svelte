<script lang="ts">
import {absoluteUrl} from '@myoc/server/pageMeta'
import {displayMediaFor, type GalleryVisualRow, galleryTabsForPage, visualRowsForTab} from '@myoc/server/profileGallery'
import {userProfileUrl} from '@myoc/server/profilePages'
import {serializeJsonForHtmlScript} from '@myoc/server/scriptJson'
import {browser} from '$app/env'
import type {ProfileCharacterData} from '../server/profileData'
import CharacterGalleryChrome from './CharacterGalleryChrome.svelte'
import {initCharacterGallery} from './gallery/characterGallery.mjs'
import {loadOpenseadragon} from './gallery/openseadragon'
import './gallery/characterGallery.css'

let {data}: {data: ProfileCharacterData} = $props()

const displayNsfwMedia = $derived(data.displayNsfwMedia)
const mediaById = $derived(
    new Map(data.media.map((item) => [item.id, displayMediaFor(item, data.character, data.mediaBaseUrl, displayNsfwMedia)])),
)
const tabs = $derived(galleryTabsForPage(data.galleryTabs, data.media))
const defaultTabName = $derived(tabs[0]?.name ?? 'default')
const canonicalUrl = $derived(
    absoluteUrl(data.siteUrl, `${userProfileUrl(data.profileUser.username)}/${encodeURIComponent(data.character.name)}`),
)
const imageAlt = $derived(`${data.character.name} thumbnail`)
const jsonLd = $derived(serializeJsonForHtmlScript(data.structuredData))
const sizeChartHref = $derived(sizeChartUrlForCharacter(data.character.id))

function displayGalleryTabName(name: string): string {
    return name === 'default' ? 'Default' : name
}

function encodeLayoutValue(layout: unknown): string {
    const bytes = new TextEncoder().encode(JSON.stringify(layout))
    let binary = ''

    bytes.forEach((byte) => {
        binary += String.fromCharCode(byte)
    })

    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function sizeChartUrlForCharacter(characterId: string): string {
    const layout = {
        version: 1,
        selectedId: characterId,
        characters: [
            {
                id: characterId,
                xPct: 50,
                flipped: false,
                layer: 1,
            },
        ],
    }

    return `/size-chart?layout=${encodeLayoutValue(layout)}`
}

function rowsForTab(tab: (typeof tabs)[number]): GalleryVisualRow[] {
    return visualRowsForTab(tab, mediaById)
}

$effect(() => {
    if (!browser || !data.character.id) {
        return
    }

    let disposed = false
    let disposeGallery: (() => void) | undefined

    async function initializeGallery() {
        try {
            await loadOpenseadragon()
        } catch {
            // The core gallery still works without the zoom viewer library.
        }

        if (disposed) {
            return
        }

        disposeGallery = initCharacterGallery({
            allowNsfwToggle: data.allowNsfwToggle,
            defaultTabName,
            persistNsfwTogglePreference: !data.signedIn,
        })
    }

    void initializeGallery()

    return () => {
        disposed = true
        disposeGallery?.()
    }
})
</script>

<svelte:head>
    <title>{data.pageTitle}</title>
    <meta content={data.description} name="description" />
    <link href={canonicalUrl} rel="canonical" />

    <meta content={data.pageTitle} property="og:title" />
    <meta content={data.description} property="og:description" />
    <meta content="article" property="og:type" />
    <meta content={canonicalUrl} property="og:url" />
    <meta content="MyOC" property="og:site_name" />
    <meta content={data.characterThumbnailUrl} property="og:image" />
    <meta content="512" property="og:image:width" />
    <meta content="512" property="og:image:height" />
    <meta content="image/webp" property="og:image:type" />
    <meta content={imageAlt} property="og:image:alt" />

    <meta content="summary" name="twitter:card" />
    <meta content={data.pageTitle} name="twitter:title" />
    <meta content={data.description} name="twitter:description" />
    <meta content={data.characterThumbnailUrl} name="twitter:image" />
    <meta content={imageAlt} name="twitter:image:alt" />

    {@html '<scr' + 'ipt type="application/ld+json">' + jsonLd + '</scr' + 'ipt>'}
</svelte:head>

<main class="container mx-auto px-3 py-4 sm:px-4 lg:px-6">
    <header class="relative flex flex-col gap-5 border-b border-base-300 pb-6 lg:flex-row lg:items-end lg:justify-between">
        {#if data.canEdit}
            <a
                aria-label="Content settings"
                class="btn btn-square btn-ghost absolute right-0 top-0"
                data-sveltekit-reload=""
                href={`/edit/${encodeURIComponent(data.character.id)}`}
                title="Settings"
            >
                <span class="sr-only">Content settings</span>
                <svg aria-hidden="true" class="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                    <path
                        d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 0 0 2.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 0 0 1.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 0 0-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 0 0-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 0 0-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 0 0-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 0 0 1.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.607 2.296.07 2.572-1.065Z"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="2"
                    />
                    <path d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" />
                </svg>
            </a>
        {/if}

        <div class="flex min-w-0 items-center gap-4 sm:gap-5">
            <div class="avatar shrink-0">
                <div class="w-24 rounded-box bg-base-300 ring-1 ring-base-content/15 sm:w-32">
                    <img
                        alt={`${data.character.name} portrait`}
                        class="h-full w-full object-contain"
                        decoding="async"
                        height="128"
                        loading="lazy"
                        src={data.characterThumbnailUrl}
                        width="128"
                    />
                </div>
            </div>

            <div class="min-w-0">
                <h1 class="mt-2 wrap-break-word text-2xl font-bold tracking-tight sm:text-5xl">{data.character.name}</h1>
                <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-base-content/70">
                    <span aria-hidden="true">by</span>
                    <a
                        class="inline-flex min-w-0 items-center gap-2 font-semibold text-base-content transition-colors hover:text-base-content/70"
                        href={userProfileUrl(data.profileUser.username)}
                    >
                        <span class="avatar shrink-0">
                            <div class="h-8 w-8 rounded-full ring-1 ring-base-content/10">
                                <img
                                    alt={`${data.profileUser.username} avatar`}
                                    class="h-full w-full object-cover"
                                    decoding="async"
                                    height="28"
                                    loading="lazy"
                                    src={data.ownerProfileImageUrl}
                                    width="28"
                                />
                            </div>
                        </span>
                        <span class="truncate">{data.profileUser.username}</span>
                    </a>
                </div>
            </div>
        </div>

        {#if data.character.hasHeightChart || data.allowNsfwToggle}
            <div class="flex flex-wrap gap-2 lg:justify-end">
                {#if data.character.hasHeightChart}
                    <a class="btn btn-primary btn-sm" data-sveltekit-reload="" href={sizeChartHref}>View in Size Chart</a>
                {/if}
                {#if data.allowNsfwToggle}
                    <button
                        aria-pressed={displayNsfwMedia ? 'true' : 'false'}
                        class="btn btn-outline btn-sm"
                        data-display-nsfw-media={displayNsfwMedia ? 'true' : 'false'}
                        type="button"
                    >
                        {displayNsfwMedia ? 'Hide 18+ media' : 'Load 18+ media'}
                    </button>
                {/if}
            </div>
        {/if}
    </header>

    {#if data.character.description}
        <div class="pt-5">
            <p class="whitespace-pre-wrap text-base leading-7 text-base-content/70">{data.character.description}</p>
        </div>
    {/if}

    <section aria-labelledby="gallery-heading" class="mb-5">
        <div class="flex flex-col gap-3 border-b border-base-300 pb-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
                <h2 class="mt-1 text-2xl font-semibold" id="gallery-heading">Gallery</h2>
            </div>

            {#if tabs.length > 1}
                <div aria-label="Gallery sort options" class="tabs tabs-border max-w-full gap-1 overflow-x-auto" role="tablist">
                    {#each tabs as tab, index}
                        <label class="shrink-0 cursor-pointer">
                            <input checked={index === 0} class="peer sr-only" name="gallery-sort" type="radio" value={tab.name} />
                            <span class="tab inline-flex border-b-2 px-3 peer-checked:border-base-content peer-checked:font-semibold">
                                {displayGalleryTabName(tab.name)}
                            </span>
                        </label>
                    {/each}
                </div>
            {/if}
        </div>
    </section>

    {#each tabs as tab, tabIndex}
        <section class="gallery-tab-panel justified-gallery" data-gallery-tab-panel={tab.name} hidden={tabIndex > 0}>
            {#each rowsForTab(tab) as row, rowIndex}
                <div class="justified-row {row.forceFullWidth ? 'row-force-full-width' : ''}">
                    {#each row.mediaItems as item, itemIndex}
                        {@const priority = tabIndex === 0 && rowIndex === 0 ? (itemIndex === 0 ? 'high' : 'eager') : undefined}
                        {@const deferMediaLoad = tabs.length > 1 && tabIndex > 0}
                        {@const aspect = item.displayWidth / item.displayHeight}
                        {@const style = `--media-width:${item.displayWidth};--media-height:${item.displayHeight};--media-aspect:${aspect};`}
                        {@const revealWidth = item.nsfwDisplayWidth ?? item.displayWidth}
                        {@const revealHeight = item.nsfwDisplayHeight ?? item.displayHeight}
                        {@const initialSrc = item.displayPreviewUrl ?? item.displayUrl}
                        {@const canToggleNsfw = Boolean(data.allowNsfwToggle && item.nsfwDisplayUrl && item.safeDisplayUrl)}
                        {@const bookmarkId = `${item.id}:${item.isNsfw && !item.isNsfwHidden ? 'nsfw' : 'sfw'}`}
                        <div
                            class="gallery-media image-loading rounded {item.isNsfwHidden ? 'nsfw-media' : ''}"
                            data-nsfw-alt={canToggleNsfw ? item.nsfwImageAlt ?? undefined : undefined}
                            data-nsfw-bookmark-id={canToggleNsfw ? `${item.id}:nsfw` : undefined}
                            data-nsfw-height={canToggleNsfw ? String(revealHeight) : undefined}
                            data-nsfw-preview-url={canToggleNsfw ? item.nsfwDisplayPreviewUrl ?? undefined : undefined}
                            data-nsfw-title={canToggleNsfw ? item.nsfwArtist : undefined}
                            data-nsfw-toggle-target={canToggleNsfw ? 'true' : undefined}
                            data-nsfw-url={canToggleNsfw ? item.nsfwDisplayUrl ?? undefined : undefined}
                            data-nsfw-width={canToggleNsfw ? String(revealWidth) : undefined}
                            data-safe-alt={canToggleNsfw ? item.safeImageAlt : undefined}
                            data-safe-bookmark-id={canToggleNsfw ? `${item.id}:sfw` : undefined}
                            data-safe-height={canToggleNsfw && item.safeDisplayHeight ? String(item.safeDisplayHeight) : undefined}
                            data-safe-hidden={canToggleNsfw ? String(item.safeDisplayIsNsfwHidden) : undefined}
                            data-safe-preview-url={canToggleNsfw ? item.safeDisplayPreviewUrl ?? undefined : undefined}
                            data-safe-title={canToggleNsfw ? item.safeDisplayTitle : undefined}
                            data-safe-url={canToggleNsfw ? item.safeDisplayUrl : undefined}
                            data-safe-width={canToggleNsfw && item.safeDisplayWidth ? String(item.safeDisplayWidth) : undefined}
                            style={style}
                        >
                            <div aria-hidden="true" class="gallery-image-placeholder skeleton absolute inset-0"></div>
                            <img
                                alt={item.imageAlt}
                                class="gallery-image"
                                crossorigin="anonymous"
                                data-bookmark-id={bookmarkId}
                                data-deferred-original-url={deferMediaLoad ? item.displayUrl : undefined}
                                data-deferred-preview-src={deferMediaLoad ? item.displayPreviewUrl ?? undefined : undefined}
                                data-deferred-src={deferMediaLoad ? initialSrc : undefined}
                                data-nsfw-displayed={item.isNsfw && !item.isNsfwHidden ? 'true' : 'false'}
                                data-nsfw-hidden={item.isNsfwHidden ? 'true' : 'false'}
                                data-original-url={deferMediaLoad ? undefined : item.displayUrl}
                                data-title={item.artist}
                                decoding="async"
                                draggable={false}
                                fetchpriority={priority === 'high' ? 'high' : undefined}
                                height={item.displayHeight}
                                loading={priority ? 'eager' : 'lazy'}
                                src={deferMediaLoad ? undefined : initialSrc}
                                width={item.displayWidth}
                            />
                            {#if item.isNsfwHidden || item.safeDisplayIsNsfwHidden}
                                <div aria-hidden="true" class="nsfw-media-warning" hidden={!item.isNsfwHidden}>
                                    <div class="nsfw-media-badge">
                                        <svg aria-hidden="true" class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                                            <path d="M16 10V7a4 4 0 0 0-8 0v3" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" />
                                            <path d="M6 10h12v10H6V10Z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" />
                                        </svg>
                                        <span>18+</span>
                                    </div>
                                </div>
                            {/if}
                        </div>
                    {/each}
                </div>
            {/each}
        </section>
    {/each}

    {#if data.media.length === 0}
        <section class="rounded-box border border-base-300 bg-base-200 p-8 text-center text-base-content/70">
            <p>No gallery media has been added for this character yet.</p>
        </section>
    {/if}
</main>

<CharacterGalleryChrome />
