<!-- Gallery lightbox, context menu, and fullscreen loader markup. The viewer script binds these ids at runtime. -->
<dialog class="modal backdrop:bg-black/75" id="gallery-lightbox">
    <div class="modal-box gallery-lightbox-shell max-w-none border border-base-content/20 bg-base-200 p-0 shadow-2xl">
        <div class="gallery-lightbox-toolbar">
            <h2 class="gallery-lightbox-title text-base font-semibold" id="lightbox-title">
                <span class="sr-only">Selected gallery item</span>
            </h2>
            <div class="flex flex-wrap items-center gap-2">
                <div class="tooltip tooltip-bottom" data-tip="Zoom in">
                    <button aria-label="Zoom in" class="btn btn-square btn-sm" id="lightbox-zoom-in" type="button">
                        <svg
                            aria-hidden="true"
                            class="h-5 w-5"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                            xmlns="http://www.w3.org/2000/svg"
                        >
                            <path d="M12 5v14M5 12h14" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" />
                        </svg>
                    </button>
                </div>
                <div class="tooltip tooltip-bottom" data-tip="Zoom out">
                    <button aria-label="Zoom out" class="btn btn-square btn-sm" id="lightbox-zoom-out" type="button">
                        <svg
                            aria-hidden="true"
                            class="h-5 w-5"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                            xmlns="http://www.w3.org/2000/svg"
                        >
                            <path d="M5 12h14" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" />
                        </svg>
                    </button>
                </div>
                <div class="tooltip tooltip-bottom" data-tip="Fit image">
                    <button aria-label="Fit image" class="btn btn-square btn-sm" id="lightbox-reset" type="button">
                        <svg
                            aria-hidden="true"
                            class="h-5 w-5"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                            xmlns="http://www.w3.org/2000/svg"
                        >
                            <path
                                d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                stroke-width="2"
                            />
                        </svg>
                    </button>
                </div>
                <div class="tooltip tooltip-bottom" data-tip="Pick color" id="lightbox-color-picker-wrap">
                    <button
                        aria-label="Pick color"
                        aria-pressed="false"
                        class="btn btn-square btn-sm"
                        id="lightbox-color-picker"
                        type="button"
                    >
                        <svg
                            aria-hidden="true"
                            class="h-5 w-5"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                            xmlns="http://www.w3.org/2000/svg"
                        >
                            <path d="m2 22 1-1h3l9-9" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" />
                            <path d="M3 21v-3l9-9" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" />
                            <path d="m15 6 3-3 3 3-3 3" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" />
                            <path d="m11 10 3 3 6-6-3-3-6 6Z" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" />
                        </svg>
                    </button>
                </div>
                <div class="tooltip tooltip-bottom" data-tip="Download">
                    <a aria-label="Download image" class="btn btn-square btn-sm" href="/" id="lightbox-download">
                        <span class="sr-only">Download image</span>
                        <svg
                            aria-hidden="true"
                            class="h-5 w-5"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                            xmlns="http://www.w3.org/2000/svg"
                        >
                            <path d="M12 3v12M7 10l5 5 5-5" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" />
                            <path d="M5 21h14" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" />
                        </svg>
                    </a>
                </div>
                <div class="tooltip tooltip-bottom" data-tip="Close">
                    <button aria-label="Close" class="btn btn-square btn-sm" id="lightbox-close" type="button">
                        <svg
                            aria-hidden="true"
                            class="h-5 w-5"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                            xmlns="http://www.w3.org/2000/svg"
                        >
                            <path d="M6 6l12 12M18 6 6 18" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" />
                        </svg>
                    </button>
                </div>
            </div>
        </div>
        <div class="gallery-lightbox-viewer-wrap" id="lightbox-viewer-wrap">
            <div
                aria-label="Gallery image viewer"
                class="gallery-lightbox-viewer"
                id="lightbox-viewer"
                role="application"
            ></div>
            <div class="gallery-lightbox-empty-state">
                <p class="text-sm text-base-content/70">This image could not be loaded in the viewer.</p>
            </div>
        </div>
        <div class="gallery-lightbox-footer">
            <div class="gallery-lightbox-credit">
                <p class="text-xs uppercase tracking-wide text-base-content/60">Artist</p>
                <p class="truncate text-sm font-medium" id="lightbox-credit">
                    Unknown artist
                </p>
            </div>
            <div class="flex items-center gap-3" id="lightbox-color-controls">
                <canvas
                    aria-label="Color zoom preview"
                    class="gallery-color-preview rounded"
                    height="80"
                    id="lightbox-color-preview"
                    width="80"
                ></canvas>
                <div class="flex min-w-0 items-center gap-2 text-sm">
                    <span aria-hidden="true" class="gallery-color-swatch rounded" id="lightbox-color-swatch"></span>
                    <button
                        aria-label="No color selected"
                        class="btn btn-xs min-w-32 justify-start font-mono"
                        disabled
                        id="lightbox-color-copy"
                        type="button"
                    >
                        <svg
                            aria-hidden="true"
                            class="h-3.5 w-3.5 shrink-0"
                            fill="none"
                            stroke="currentColor"
                            viewBox="0 0 24 24"
                            xmlns="http://www.w3.org/2000/svg"
                        >
                            <rect
                                height="14"
                                rx="2"
                                ry="2"
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                stroke-width="2"
                                width="14"
                                x="8"
                                y="8"
                            />
                            <path
                                d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                stroke-width="2"
                            />
                        </svg>
                        <span id="lightbox-color-copy-value">No color selected</span>
                    </button>
                    <span class="truncate text-xs text-base-content/70" id="lightbox-color-status">
                        Pick a pixel
                    </span>
                </div>
            </div>
        </div>
    </div>
    <form class="modal-backdrop" method="dialog">
        <button type="submit">close</button>
    </form>
</dialog>

<div
    aria-label="Image actions"
    class="fixed z-50 hidden min-w-52 rounded-box border border-base-content/20 bg-base-200 p-2 shadow-2xl"
    id="gallery-context-menu"
    role="menu"
>
    <ul class="menu menu-sm w-full p-0">
        <li>
            <button data-gallery-context-action="download" role="menuitem" type="button">
                Download original
            </button>
        </li>
        <li>
            <button data-gallery-context-action="copy" role="menuitem" type="button">
                Copy original image
            </button>
        </li>
        <li>
            <button data-gallery-context-action="open" role="menuitem" type="button">
                Open original in new window
            </button>
        </li>
    </ul>
</div>

<div
    aria-busy="true"
    aria-hidden="true"
    aria-live="polite"
    class="gallery-fullscreen-loader text-neutral-content"
    data-gallery-fullscreen-loader
    hidden
    id="gallery-fullscreen-loader"
    role="status"
>
    <span class="loading loading-spinner loading-lg" aria-hidden="true"></span>
    <p data-gallery-loader-status>Preparing full-resolution image…</p>
    <progress class="progress progress-primary" data-gallery-loader-progress hidden max="100" value="0"></progress>
    <span class="text-sm" data-gallery-loader-progress-label>
        Downloading full-resolution image…
    </span>
</div>
