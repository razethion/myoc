let openseadragonLoader: Promise<void> | null = null

export function loadOpenseadragon(): Promise<void> {
    openseadragonLoader ??= loadScript('/vendor/openseadragon/openseadragon.min.js')
        .then(() => loadScript('/vendor/openseadragon/openseadragon-bookmark-url.js'))
        .catch((cause) => {
            openseadragonLoader = null
            throw cause
        })

    return openseadragonLoader
}

function loadScript(src: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`)

        if (existing?.dataset.loaded === 'true') {
            resolve()
            return
        }

        const script = existing ?? document.createElement('script')

        script.addEventListener('load', () => {
            script.dataset.loaded = 'true'
            resolve()
        })
        script.addEventListener('error', () => {
            reject(new Error(`Unable to load ${src}`))
        })

        if (!existing) {
            script.src = src
            document.body.appendChild(script)
        }
    })
}
