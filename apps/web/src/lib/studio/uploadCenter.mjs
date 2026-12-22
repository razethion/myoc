const pollDelays = [1000, 2000, 3000, 5000]

/**
 * @typedef {{message?: string} | null | undefined} UploadError
 */
/**
 * @typedef {{
 *     id?: string,
 *     state?: string,
 *     error?: UploadError,
 *     result?: {key?: string | null, url?: string | null} | null
 * }} UploadJob
 */
/**
 * @typedef {{
 *     id: string,
 *     label: string,
 *     statusUrl: string,
 *     csrfToken: string,
 *     onReady: ((result: {key?: string | null, url?: string | null}) => void) | undefined,
 *     onFailed: ((error: UploadError) => void) | undefined,
 *     delayIndex: number,
 *     etag: string,
 *     error: string,
 *     state?: string
 * }} UploadRecord
 */

/**
 * Mounts the upload progress center over the `[data-upload-center]` markup.
 * Returns a dispose function that removes every listener this module added.
 *
 * @returns {() => void}
 */
export function initUploadCenter() {
    const root = /** @type {HTMLElement | null} */ (document.querySelector('[data-upload-center]'))
    const list = /** @type {HTMLElement | null} */ (document.querySelector('[data-upload-center-list]'))
    const clearButton = /** @type {HTMLButtonElement | null} */ (document.querySelector('[data-upload-center-clear]'))

    if (!root || !list || !clearButton) {
        return () => {}
    }

    const centerRoot = root
    const centerList = list

    /** @type {Map<string, UploadRecord>} */
    const records = new Map()
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null
    let disposed = false

    /**
     * @param {string | undefined} state
     * @returns {string}
     */
    function stateText(state) {
        if (state === 'ready') return 'Ready'
        if (state === 'failed') return 'Failed'
        if (state === 'canceled') return 'Canceled'
        if (state === 'processing') return 'Processing'
        if (state === 'uploading') return 'Uploading'
        return 'Waiting'
    }

    function render() {
        const active = [...records.values()]
        centerRoot.classList.toggle('hidden', active.length === 0)
        centerList.replaceChildren()

        for (const record of active) {
            const item = document.createElement('div')
            item.className =
                record.state === 'failed'
                    ? 'alert alert-error alert-soft flex items-center justify-between gap-3'
                    : 'flex items-center justify-between gap-3 rounded-box bg-base-200 p-3'
            const copy = document.createElement('div')
            const label = document.createElement('p')
            label.className = 'font-medium'
            label.textContent = record.label
            const status = document.createElement('p')
            status.className = 'text-sm text-base-content/70'
            status.textContent = record.error || stateText(record.state)
            copy.appendChild(label)
            copy.appendChild(status)
            item.appendChild(copy)

            if (!['ready', 'failed', 'canceled'].includes(/** @type {string} */ (record.state))) {
                const actions = document.createElement('div')
                actions.className = 'flex items-center gap-2'
                const spinner = document.createElement('span')
                spinner.className = 'loading loading-spinner loading-sm shrink-0'
                spinner.setAttribute('aria-label', 'Processing')
                actions.appendChild(spinner)
                if (record.csrfToken) {
                    const cancel = document.createElement('button')
                    cancel.className = 'btn btn-ghost btn-xs'
                    cancel.type = 'button'
                    cancel.textContent = 'Cancel'
                    cancel.addEventListener('click', () => cancelJob(record))
                    actions.appendChild(cancel)
                }
                item.appendChild(actions)
            } else if (record.state === 'failed' && record.csrfToken) {
                const retry = document.createElement('button')
                retry.className = 'btn btn-sm'
                retry.type = 'button'
                retry.textContent = 'Retry'
                retry.addEventListener('click', () => retryJob(record))
                item.appendChild(retry)
            }

            centerList.appendChild(item)
        }
    }

    /**
     * @param {UploadRecord} record
     */
    async function retryJob(record) {
        const response = await fetch(record.statusUrl + '/retry', {
            method: 'POST',
            headers: {
                accept: 'application/json',
                'idempotency-key': crypto.randomUUID(),
                'x-csrf-token': record.csrfToken,
            },
        })
        const body = await response.json().catch(() => ({}))
        if (!response.ok || !body.job) {
            record.error = body.error || 'Could not retry the upload.'
            render()
            return
        }
        updateRecord(record, body.job)
        schedule(0)
    }

    /**
     * @param {UploadRecord} record
     */
    async function cancelJob(record) {
        const response = await fetch(record.statusUrl, {
            method: 'DELETE',
            headers: {'x-csrf-token': record.csrfToken},
        })
        const body = await response.json().catch(() => ({}))
        if (!response.ok || !body.job) {
            record.error = body.error || 'Could not cancel the upload.'
            render()
            return
        }
        updateRecord(record, body.job)
    }

    /**
     * @param {UploadRecord} record
     * @param {UploadJob} job
     */
    function updateRecord(record, job) {
        if (disposed) return
        if (record.state === 'ready') return
        // Double-clicking Cancel sends two DELETEs; both responses carry the
        // canceled job, but the awaiting flow must learn about it only once.
        if (job.state === 'canceled' && record.state === 'canceled') return
        record.state = job.state
        record.error = job.error && job.error.message ? job.error.message : ''
        record.delayIndex = job.state === 'processing' ? Math.min(record.delayIndex + 1, pollDelays.length - 1) : 0
        render()
        if (job.state === 'ready' && typeof record.onReady === 'function') record.onReady(job.result || {})
        if (job.state === 'failed' && typeof record.onFailed === 'function') record.onFailed(job.error || {})
        if (job.state === 'canceled' && typeof record.onFailed === 'function') {
            // The editor flow awaiting this job must not wait forever on a job
            // that will never become ready.
            record.onFailed(job.error && job.error.message ? job.error : {message: 'Upload canceled.'})
        }
    }

    /**
     * @param {UploadRecord} record
     */
    async function pollRecord(record) {
        /** @type {Record<string, string>} */
        const headers = {accept: 'application/json'}
        if (record.etag) headers['if-none-match'] = record.etag
        const response = await fetch(record.statusUrl, {headers})
        if (response.status === 304) return
        if (!response.ok) throw new Error('Could not read upload status.')
        record.etag = response.headers.get('etag') || ''
        const body = await response.json()
        if (!body.job) throw new Error('Upload status was invalid.')
        // A cancel can land while this status request is in flight; the stale
        // response must not revive a job that already reached a final state.
        if (['ready', 'failed', 'canceled'].includes(String(record.state))) return
        updateRecord(record, body.job)
    }

    async function poll() {
        timer = null
        if (document.hidden) return
        const active = [...records.values()].filter(
            (record) => !['ready', 'failed', 'canceled'].includes(/** @type {string} */ (record.state)),
        )
        await Promise.all(
            active.map(async (record) => {
                try {
                    await pollRecord(record)
                } catch (error) {
                    record.error = error instanceof Error ? error.message : 'Could not read upload status.'
                    record.delayIndex = Math.min(record.delayIndex + 1, pollDelays.length - 1)
                    render()
                }
            }),
        )
        if (active.length > 0) {
            const delay = Math.max(...active.map((record) => pollDelays[record.delayIndex] || 5000))
            schedule(delay + Math.floor(Math.random() * 400))
        }
    }

    /**
     * @param {number} delay
     */
    function schedule(delay) {
        if (disposed) return
        if (timer !== null) clearTimeout(timer)
        timer = setTimeout(poll, delay)
    }

    function handleClearClick() {
        for (const [id, record] of records) {
            if (['ready', 'canceled'].includes(/** @type {string} */ (record.state))) records.delete(id)
        }
        render()
    }

    function handleVisibilityChange() {
        if (!document.hidden) schedule(0)
    }

    clearButton.addEventListener('click', handleClearClick)
    document.addEventListener('visibilitychange', handleVisibilityChange)

    render()

    /** @type {NonNullable<Window['myocUploadCenter']>} */
    const api = {
        track(payload, options = {}) {
            if (!payload || !payload.job || typeof payload.statusUrl !== 'string') return
            const record = {
                id: /** @type {string} */ (payload.job.id),
                label: options.label || 'Image upload',
                statusUrl: payload.statusUrl,
                csrfToken: options.csrfToken || '',
                onReady: options.onReady,
                onFailed: options.onFailed,
                delayIndex: 0,
                etag: '',
                error: '',
            }
            records.set(record.id, record)
            updateRecord(record, payload.job)
            schedule(0)
        },
    }
    window.myocUploadCenter = api

    return () => {
        disposed = true
        clearButton.removeEventListener('click', handleClearClick)
        document.removeEventListener('visibilitychange', handleVisibilityChange)
        if (timer !== null) {
            clearTimeout(timer)
            timer = null
        }
        if (window.myocUploadCenter === api) {
            delete window.myocUploadCenter
        }
    }
}
