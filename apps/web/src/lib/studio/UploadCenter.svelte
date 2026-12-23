<script lang="ts">
import {browser} from '$app/env'
import {initUploadCenter} from './uploadCenter.mjs'

$effect(() => {
    if (!browser) {
        return
    }

    return initUploadCenter()
})
</script>

<div
    aria-live="polite"
    class="toast toast-end toast-bottom z-50 hidden max-w-[min(24rem,calc(100vw-2rem))]"
    data-upload-center
>
    <section class="card card-sm border border-base-300 bg-base-100 shadow-xl" data-upload-center-card>
        <div class="card-body gap-3">
            <div class="flex items-center justify-between gap-4">
                <h2 class="card-title text-base">Uploads</h2>
                <button aria-label="Hide completed uploads" class="btn btn-ghost btn-xs" data-upload-center-clear type="button">
                    Clear
                </button>
            </div>
            <div class="space-y-2" data-upload-center-list></div>
        </div>
    </section>
</div>
