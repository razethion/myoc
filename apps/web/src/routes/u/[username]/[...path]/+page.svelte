<script lang="ts">
import CharacterGallery from '#lib/profile/CharacterGallery.svelte'
import ProfileOverview from '#lib/profile/ProfileOverview.svelte'
import type {PageData} from './$types'

let {data}: {data: PageData} = $props()
</script>

{#if data.view === 'character'}
    <CharacterGallery {data} />
{:else}
    <ProfileOverview {data} />
{/if}
