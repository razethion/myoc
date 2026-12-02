<script lang="ts">
import {fallbackAvatarDataUrl} from '@myoc/server/avatar'
import type {LeaderboardCharacterDataEntry} from '@myoc/server/leaderboard'
import {characterProfileImageUrl, profilePhotoUrl} from '@myoc/server/media'
import {formatBytes, formatCurrency, formatGeneratedAt, leaderboardMonthlyStorageCost} from '../../lib/leaderboardFormat'
import type {PageData} from './$types'

let {data}: {data: PageData} = $props()

const snapshot = $derived(data.snapshot)

function userHref(username: string): string {
    return '/u/' + encodeURIComponent(username)
}

function characterHref(ownerUsername: string, name: string): string {
    return '/u/' + encodeURIComponent(ownerUsername) + '/' + encodeURIComponent(name)
}

function userAvatar(user: {profilePhotoKey: string | null; userId: string; username: string}): string {
    return user.profilePhotoKey
        ? profilePhotoUrl(data.mediaBaseUrl, user.userId, user.profilePhotoKey)
        : fallbackAvatarDataUrl(user.username, 'M')
}

function characterThumbUrl(character: LeaderboardCharacterDataEntry): string {
    return characterProfileImageUrl(data.mediaBaseUrl, character.userId, character.characterId, character.profileImageKey)
}
</script>

<svelte:head>
    <title>Leaderboard | MyOC</title>
</svelte:head>

<main class="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
    <header class="border-b border-base-300 pb-6">
        <div class="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
                <p class="text-sm font-semibold uppercase text-primary">Leaderboard</p>
                <h1 class="mt-2 text-4xl font-bold sm:text-5xl">Daily rankings</h1>
                <p>This is just for fun, and not meant to shame or target anyone! MyOC is free to use.</p>
            </div>
            {#if snapshot}
                <div class="flex flex-wrap gap-2">
                    <span class="badge badge-outline badge-lg">Updated {formatGeneratedAt(snapshot.generatedAt)}</span>
                </div>
            {/if}
        </div>
    </header>

    {#if snapshot}
        <div class="mt-6 grid gap-4 sm:grid-cols-2">
            <div class="stats w-full border border-base-300 bg-base-200">
                <div class="stat">
                    <div class="stat-title">Total data stored</div>
                    <div class="stat-value text-3xl">{formatBytes(snapshot.totalManagedBytes)}</div>
                    <div class="stat-desc">{formatCurrency(leaderboardMonthlyStorageCost(snapshot.totalManagedBytes, snapshot.costPerGbMonthUsd))}/mo</div>
                </div>
            </div>
            <div class="stats w-full border border-base-300 bg-base-200">
                <div class="stat">
                    <div class="stat-title">Total characters</div>
                    <div class="stat-value text-3xl">{snapshot.totalCharacters.toLocaleString('en-US')}</div>
                    <div class="stat-desc">created profiles</div>
                </div>
            </div>
            <div class="stats w-full border border-base-300 bg-base-200">
                <div class="stat">
                    <div class="stat-title">Total users</div>
                    <div class="stat-value text-3xl">{snapshot.totalUsers.toLocaleString('en-US')}</div>
                    <div class="stat-desc">registered accounts</div>
                </div>
            </div>
            <div class="stats w-full border border-base-300 bg-base-200">
                <div class="stat">
                    <div class="stat-title">Total images</div>
                    <div class="stat-value text-3xl">{snapshot.totalImages.toLocaleString('en-US')}</div>
                    <div class="stat-desc">uploaded character images</div>
                </div>
            </div>
        </div>

        <div class="mt-8 grid gap-8 xl:grid-cols-2">
            <section class="overflow-hidden rounded border border-base-300 bg-base-200">
                <div class="border-b border-base-300 px-4 py-3"><h2 class="text-xl font-bold">Users with the most characters</h2></div>
                {#if snapshot.usersByCharacters.length === 0}
                    <div class="p-6 text-center text-sm text-base-content/60"><p>No character rankings yet.</p></div>
                {:else}
                    <div class="overflow-x-auto">
                        <table class="table table-sm">
                            <thead><tr><th>#</th><th>User</th><th class="text-right">Total</th></tr></thead>
                            <tbody>
                                {#each snapshot.usersByCharacters as item (item.userId)}
                                    <tr>
                                        <th class="w-12">{item.rank}</th>
                                        <td>
                                            <a class="flex min-w-48 items-center gap-3" href={userHref(item.username)}>
                                                <div class="avatar"><div class="h-10 w-10 rounded"><img alt={item.username + ' avatar'} src={userAvatar(item)} /></div></div>
                                                <span class="font-semibold">{item.username}</span>
                                            </a>
                                        </td>
                                        <td class="text-right font-semibold">{item.characterCount.toLocaleString('en-US')}</td>
                                    </tr>
                                {/each}
                            </tbody>
                        </table>
                    </div>
                {/if}
            </section>

            <section class="overflow-hidden rounded border border-base-300 bg-base-200">
                <div class="border-b border-base-300 px-4 py-3"><h2 class="text-xl font-bold">Users with the most images</h2></div>
                {#if snapshot.usersByImages.length === 0}
                    <div class="p-6 text-center text-sm text-base-content/60"><p>No image rankings yet.</p></div>
                {:else}
                    <div class="overflow-x-auto">
                        <table class="table table-sm">
                            <thead><tr><th>#</th><th>User</th><th class="text-right">Total</th></tr></thead>
                            <tbody>
                                {#each snapshot.usersByImages as item (item.userId)}
                                    <tr>
                                        <th class="w-12">{item.rank}</th>
                                        <td>
                                            <a class="flex min-w-48 items-center gap-3" href={userHref(item.username)}>
                                                <div class="avatar"><div class="h-10 w-10 rounded"><img alt={item.username + ' avatar'} src={userAvatar(item)} /></div></div>
                                                <span class="font-semibold">{item.username}</span>
                                            </a>
                                        </td>
                                        <td class="text-right font-semibold">{item.imageCount.toLocaleString('en-US')}</td>
                                    </tr>
                                {/each}
                            </tbody>
                        </table>
                    </div>
                {/if}
            </section>

            <section class="overflow-hidden rounded border border-base-300 bg-base-200">
                <div class="border-b border-base-300 px-4 py-3"><h2 class="text-xl font-bold">Users consuming the most data</h2></div>
                {#if snapshot.usersByData.length === 0}
                    <div class="p-6 text-center text-sm text-base-content/60"><p>No user storage rankings yet.</p></div>
                {:else}
                    <div class="overflow-x-auto">
                        <table class="table table-sm">
                            <thead><tr><th>#</th><th>Name</th><th class="text-right">Data</th><th class="text-right">Storage Cost</th></tr></thead>
                            <tbody>
                                {#each snapshot.usersByData as item (item.userId)}
                                    <tr>
                                        <th class="w-12">{item.rank}</th>
                                        <td>
                                            <a class="flex min-w-48 items-center gap-3" href={userHref(item.username)}>
                                                <div class="avatar"><div class="h-10 w-10 rounded"><img alt={item.username + ' avatar'} src={userAvatar(item)} /></div></div>
                                                <span class="font-semibold">{item.username}</span>
                                            </a>
                                        </td>
                                        <td class="text-right font-semibold">{formatBytes(item.bytes)}</td>
                                        <td class="text-right">{formatCurrency(item.monthlyStorageCostUsd)}/mo</td>
                                    </tr>
                                {/each}
                            </tbody>
                        </table>
                    </div>
                {/if}
            </section>

            <section class="overflow-hidden rounded border border-base-300 bg-base-200">
                <div class="border-b border-base-300 px-4 py-3"><h2 class="text-xl font-bold">Characters with the most data uploaded</h2></div>
                {#if snapshot.charactersByData.length === 0}
                    <div class="p-6 text-center text-sm text-base-content/60"><p>No character storage rankings yet.</p></div>
                {:else}
                    <div class="overflow-x-auto">
                        <table class="table table-sm">
                            <thead><tr><th>#</th><th>Name</th><th class="text-right">Data</th><th class="text-right">Storage Cost</th></tr></thead>
                            <tbody>
                                {#each snapshot.charactersByData as item (item.characterId)}
                                    <tr>
                                        <th class="w-12">{item.rank}</th>
                                        <td>
                                            <a class="flex min-w-56 items-center gap-3" href={characterHref(item.ownerUsername, item.name)}>
                                                <div class="avatar"><div class="h-10 w-10 rounded"><img alt={item.name + ' character thumbnail'} src={characterThumbUrl(item)} /></div></div>
                                                <span class="min-w-0">
                                                    <span class="block truncate font-semibold">{item.name}</span>
                                                    <span class="block truncate text-xs text-base-content/60">by {item.ownerUsername}</span>
                                                </span>
                                            </a>
                                        </td>
                                        <td class="text-right font-semibold">{formatBytes(item.bytes)}</td>
                                        <td class="text-right">{formatCurrency(item.monthlyStorageCostUsd)}/mo</td>
                                    </tr>
                                {/each}
                            </tbody>
                        </table>
                    </div>
                {/if}
            </section>
        </div>
    {:else}
        <section class="mt-8 rounded border border-dashed border-base-300 bg-base-200 p-8 text-center text-base-content/70">
            <h2 class="text-xl font-bold text-base-content">No leaderboard snapshot</h2>
            <p class="mt-2 text-sm">Run the Leaderboard Refresh admin job or wait for the next daily refresh.</p>
        </section>
    {/if}
</main>
