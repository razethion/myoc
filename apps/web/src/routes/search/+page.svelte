<script lang="ts">
import SearchPage from '#lib/components/SearchPage.svelte'
import type {PageData} from './$types'

let {data}: {data: PageData} = $props()
</script>

<svelte:head>
    <title>{data.results.query ? `Search: ${data.results.query} | MyOC` : 'Search | MyOC'}</title>
</svelte:head>

{#key data.results}
    <SearchPage results={data.results} />
{/key}
