<script lang="ts">
import {type ColorInspection, inspectColorFile} from '../colorProfile'

let result = $state<ColorInspection | null>(null)
let error = $state('')
let busy = $state(false)
let fileName = $state('')
let selection = 0

async function inspect(event: Event): Promise<void> {
    const file = (event.currentTarget as HTMLInputElement).files?.[0]
    const current = ++selection
    result = null
    error = ''
    fileName = file?.name ?? ''
    busy = Boolean(file)
    if (!file) return
    try {
        const inspection = await inspectColorFile(file)
        if (current === selection) result = inspection
    } catch (cause) {
        if (current === selection) error = cause instanceof Error ? cause.message : 'This file could not be inspected.'
    } finally {
        if (current === selection) busy = false
    }
}
</script>

<div class="card border border-base-300 bg-base-200 p-5 sm:p-6">
    <fieldset class="fieldset gap-3">
        <legend class="fieldset-legend text-xl">Check your image’s color profile</legend>
        <p class="text-sm leading-relaxed">Choose a PNG or JPEG, up to 50 MB. Your file is inspected entirely in your browser and is never uploaded.</p>
        <label for="color-profile-file" class="font-semibold">Image file</label>
        <input id="color-profile-file" type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" class="file-input w-full" onchange={inspect} />
    </fieldset>
    <div aria-live="polite" aria-atomic="true" class="mt-4 space-y-3 text-sm leading-relaxed" aria-busy={busy}>
        {#if busy}
            <p>Reading color metadata…</p>
        {:else if error}
            <div role="alert" class="alert"><p>{error}</p></div>
        {:else if result}
            <p class="break-all font-semibold">{fileName}</p>
            <h3 class="break-words text-lg font-bold">{result.colorSpace}</h3>
            <p>{result.evidence}</p>
            <dl class="grid gap-2">
                <div class="grid gap-1 sm:grid-cols-2"><dt class="font-semibold">Format</dt><dd>{result.format}</dd></div>
                {#each result.details as item}
                    <div class="grid gap-1 sm:grid-cols-2"><dt class="font-semibold">{item.label}</dt><dd class="break-words">{item.value}</dd></div>
                {/each}
            </dl>
            {#each result.warnings as warning}
                <p class="rounded-box border border-base-300 p-3">{warning}</p>
            {/each}
        {/if}
    </div>
</div>
