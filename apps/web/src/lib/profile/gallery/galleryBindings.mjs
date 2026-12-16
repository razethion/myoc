/** @param {Document} root */
export function clearGalleryBindings(root) {
    const lightbox = root.getElementById('gallery-lightbox')
    if (lightbox) delete lightbox.dataset.controlsBound

    const contextMenu = root.getElementById('gallery-context-menu')
    if (contextMenu) delete contextMenu.dataset.bound

    root.querySelectorAll('[data-gallery-tab-panel]').forEach((panel) => {
        const element = /** @type {HTMLElement} */ (panel)
        delete element.dataset.galleryTabActivated
    })

    root.querySelectorAll('.gallery-image').forEach((image) => {
        const element = /** @type {HTMLElement} */ (image)
        delete element.dataset.loadingBound
        delete element.dataset.longPressTriggered
        const interactionTarget = /** @type {HTMLElement | null} */ (element.closest('.gallery-media')) ?? element
        delete interactionTarget.dataset.lightboxBound
    })
}
