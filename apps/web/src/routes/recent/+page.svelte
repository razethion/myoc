<script lang="ts">
import RecentFeed from '#lib/components/RecentFeed.svelte'
import type {PageData} from './$types'

let {data}: {data: PageData} = $props()
</script>

<svelte:head>
    <title>Recently uploaded media | MyOC</title>
</svelte:head>

<main class="w-full px-3 py-6 sm:px-5 lg:px-6">
    <RecentFeed
        csrfToken={data.csrfToken}
        page={data.page}
        showNsfw={data.showNsfw}
        showUnapproved={data.showUnapproved}
        signedIn={data.signedIn}
    />
</main>
