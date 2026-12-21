<script lang="ts">
import {page} from '$app/state'
</script>

<svelte:head>
    <title>{page.status === 404 ? '404' : 'Error'} | MyOC</title>
</svelte:head>

<main class="container mx-auto flex max-w-3xl flex-col items-start gap-6 px-4 py-16">
    <div>
        <p class="text-sm font-semibold uppercase tracking-[0.35em] text-primary">
            {page.status === 404 ? 'Not Found' : 'Error'}
        </p>
        <h1 class="mt-4 text-8xl font-black leading-none">{page.status}</h1>
    </div>
    <p class="max-w-xl text-lg leading-8 text-base-content/75">
        {page.error?.message ?? 'The page you are looking for does not exist or has been moved.'}
    </p>
    <div class="flex flex-col gap-3 sm:flex-row">
        <a class="btn btn-primary" href="/">Go Home</a>
        <a class="btn btn-outline" href="/characters">Manage Characters</a>
    </div>
</main>
