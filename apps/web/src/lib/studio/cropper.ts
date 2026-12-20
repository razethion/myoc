let cropperLoader: Promise<void> | null = null

export function loadCropper(): Promise<void> {
    cropperLoader ??= loadScript('/vendor/cropperjs/cropper.min.js').catch((cause) => {
        cropperLoader = null
        throw cause
    })

    return cropperLoader
}

function loadScript(src: string): Promise<void> {
    return new Promise((resolve, reject) => {
        const existing = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`)

        if (existing?.dataset.loaded === 'true') {
            resolve()
            return
        }

        const script = existing ?? document.createElement('script')

        function cleanup() {
            script.removeEventListener('load', handleLoad)
            script.removeEventListener('error', handleError)
        }
        function handleLoad() {
            cleanup()
            script.dataset.loaded = 'true'
            resolve()
        }
        function handleError() {
            cleanup()
            script.remove()
            reject(new Error(`Unable to load ${src}`))
        }

        script.addEventListener('load', handleLoad)
        script.addEventListener('error', handleError)

        if (!existing) {
            script.src = src
            document.body.appendChild(script)
        }
    })
}
