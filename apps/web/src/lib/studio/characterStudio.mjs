import {createProfileCropCanvas, createProfileCropper, initializeProfileCropper, isProfileCropperAvailable} from './profileCropper.mjs'

/** @typedef {import('./profileCropper.mjs').CropperInstance} CropperInstance */

/**
 * @typedef {{id: string, name: string, profileImageKey: string, profileImageUrl: string, folderId: string | null, sortOrder: number}} StudioCharacter
 */
/**
 * @typedef {{id: string, name: string, parentFolderId: string | null, folderImageKey: string | null, folderImageUrl: string | null, sortOrder: number}} StudioFolder
 */
/**
 * @typedef {{folderId: string, characterId: string, sortOrder: number}} StudioPlacement
 */
/**
 * @typedef {{type: 'folder', folderId: string} | {type: 'character', source: 'folder' | 'profile', characterId: string, folderId?: string}} DraggedItem
 */
/**
 * @typedef {{type: 'nest', folderId: string, row: HTMLElement} | {type: 'sort', container: HTMLElement | null, beforeElement: HTMLElement | null}} FolderPlacement
 */
/**
 * @typedef {{cropper: CropperInstance | null, objectUrl: string | null, image: HTMLImageElement | null, input: HTMLInputElement | null, panel: HTMLElement | null}} FolderImageCropState
 */
/**
 * @typedef {{type: string, id: string, children: Array<FolderTreeNode>}} FolderTreeNode
 */
/**
 * @typedef {{dropzone: HTMLElement, insertIndex: number, beforeElement: HTMLElement | null, type: 'profile' | 'folder'}} CharacterPlacement
 */
/**
 * @typedef {{dragged: DraggedItem, handle: HTMLElement, item: HTMLElement, pointerId: number, startX: number, startY: number}} PointerDragCandidate
 */

/**
 * Mounts the Character Studio island over the server-rendered markup.
 * Returns a dispose function that removes every listener this module added.
 *
 * @param {{
 *     characters: Array<StudioCharacter>,
 *     csrfToken: string,
 *     folders: Array<StudioFolder>,
 *     placements: Array<StudioPlacement>,
 * }} initialData
 * @returns {() => void}
 */
export function initCharacterStudio(initialData) {
    /** @type {Array<StudioFolder>} */
    let folders = structuredClone(initialData.folders)
    /** @type {Array<StudioCharacter>} */
    let characters = structuredClone(initialData.characters)
    /** @type {Array<StudioPlacement>} */
    let placements = structuredClone(initialData.placements)
    const csrfToken = initialData.csrfToken

    /** @type {string | null} */
    let selectedFolderId = folders[0]?.id ?? null
    let disposed = false
    /** @type {DraggedItem | null} */
    let dragged = null
    /** @type {string | null} */
    let deleteTargetCharacterId = null
    let deleteTargetCharacterName = ''
    /** @type {string | null} */
    let deleteTargetFolderId = null
    /** @type {string | null} */
    let editTargetFolderId = null
    let editFolderRemoveImage = false
    /** @type {CropperInstance | null} */
    let characterProfileCropperInstance = null
    /** @type {string | null} */
    let characterProfileObjectUrl = null
    /** @type {FolderImageCropState} */
    const editFolderImageCropState = {cropper: null, objectUrl: null, image: null, input: null, panel: null}
    /** @type {FolderImageCropState} */
    const newFolderImageCropState = {cropper: null, objectUrl: null, image: null, input: null, panel: null}
    /** @type {HTMLElement | null} */
    let currentFolderNestRow = null
    let currentFolderSortKey = ''
    let currentCharacterSortKey = ''
    /** @type {PointerDragCandidate | null} */
    let pointerDragCandidate = null
    /** @type {{ghost: HTMLElement | null, offsetX: number, offsetY: number} | null} */
    let pointerDragState = null

    const folderDropMarker = document.createElement('div')
    folderDropMarker.className = 'folder-drop-marker'
    const characterDropMarker = document.createElement('div')
    characterDropMarker.className = 'character-drop-marker'

    const folderTreeRoot = /** @type {HTMLElement} */ (document.getElementById('folder-tree-root'))
    const folderCount = /** @type {HTMLElement} */ (document.getElementById('folder-count'))
    const characterCount = /** @type {HTMLElement} */ (document.getElementById('character-count'))
    const profileCharacterList = /** @type {HTMLElement} */ (document.getElementById('profile-character-list'))
    const selectedFolderPanel = /** @type {HTMLElement} */ (document.getElementById('selected-folder-panel'))
    const createCharacterModal = /** @type {HTMLDialogElement} */ (document.getElementById('create-character-modal'))
    const createCharacterForm = /** @type {HTMLFormElement} */ (document.getElementById('create-character-form'))
    const createFolderModal = /** @type {HTMLDialogElement} */ (document.getElementById('create-folder-modal'))
    const createFolderForm = /** @type {HTMLFormElement} */ (document.getElementById('create-folder-form'))
    const editFolderModal = /** @type {HTMLDialogElement} */ (document.getElementById('edit-folder-modal'))
    const editFolderForm = /** @type {HTMLFormElement} */ (document.getElementById('edit-folder-form'))
    const deleteCharacterModal = /** @type {HTMLDialogElement} */ (document.getElementById('delete-character-modal'))
    const deleteCharacterForm = /** @type {HTMLFormElement} */ (document.getElementById('delete-character-form'))
    const deleteFolderModal = /** @type {HTMLDialogElement} */ (document.getElementById('delete-folder-modal'))
    const toastRegion = /** @type {HTMLElement} */ (document.getElementById('toast-region'))
    const characterProfileInput = /** @type {HTMLInputElement} */ (document.getElementById('new-character-profile-image'))
    const characterProfileCropper = /** @type {HTMLElement} */ (document.querySelector('[data-character-profile-cropper]'))
    const characterProfileCropImage = /** @type {HTMLImageElement} */ (document.querySelector('[data-character-profile-crop-image]'))
    const editFolderImageInput = /** @type {HTMLInputElement} */ (document.getElementById('edit-folder-image'))
    const editFolderImageCropper = /** @type {HTMLElement} */ (document.querySelector('[data-edit-folder-image-cropper]'))
    const editFolderImageCropImage = /** @type {HTMLImageElement} */ (document.querySelector('[data-edit-folder-image-crop-image]'))
    const editFolderCurrentImage = /** @type {HTMLImageElement} */ (document.querySelector('[data-edit-folder-current-image]'))
    const editFolderCurrentImageFrame = /** @type {HTMLElement} */ (document.querySelector('[data-edit-folder-current-image-frame]'))
    const editFolderRemoveImageButton = /** @type {HTMLButtonElement} */ (document.querySelector('[data-remove-edit-folder-image]'))
    const newFolderImageInput = /** @type {HTMLInputElement} */ (document.getElementById('new-folder-image'))
    const newFolderImageCropper = /** @type {HTMLElement} */ (document.querySelector('[data-new-folder-image-cropper]'))
    const newFolderImageCropImage = /** @type {HTMLImageElement} */ (document.querySelector('[data-new-folder-image-crop-image]'))
    const createCharacterButton = /** @type {HTMLElement} */ (document.getElementById('create-character-button'))
    const createFolderButton = /** @type {HTMLElement} */ (document.getElementById('create-folder-button'))
    const newCharacterNameInput = /** @type {HTMLInputElement} */ (document.getElementById('new-character-name'))
    const newCharacterFolderSelect = /** @type {HTMLSelectElement} */ (
        /** @type {unknown} */ (document.getElementById('new-character-folder'))
    )
    const newFolderNameInput = /** @type {HTMLInputElement} */ (document.getElementById('new-folder-name'))
    const newFolderParentSelect = /** @type {HTMLSelectElement} */ (/** @type {unknown} */ (document.getElementById('new-folder-parent')))
    const editFolderNameInput = /** @type {HTMLInputElement} */ (document.getElementById('edit-folder-name'))
    const deleteCharacterConfirmInput = /** @type {HTMLInputElement} */ (document.getElementById('delete-character-confirm-name'))
    const deleteConfirmPermanentInput = /** @type {HTMLInputElement} */ (document.getElementById('delete-confirm-permanent'))
    const cancelEditFolderImageCropButton = /** @type {HTMLElement} */ (document.querySelector('[data-cancel-edit-folder-image-crop]'))
    const cancelNewFolderImageCropButton = /** @type {HTMLElement} */ (document.querySelector('[data-cancel-new-folder-image-crop]'))

    /**
     * @param {unknown} value
     * @returns {string}
     */
    function escapeHtml(value) {
        return String(value).replace(
            /[&<>"']/g,
            (char) =>
                /** @type {string} */ (
                    /** @type {Record<string, string>} */ ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[char]
                ),
        )
    }

    /**
     * @param {string | null | undefined} value
     * @returns {string | null}
     */
    function normalizeFolderId(value) {
        return value && value !== 'root' ? value : null
    }

    /**
     * @param {{sortOrder?: number, name: string}} left
     * @param {{sortOrder?: number, name: string}} right
     * @returns {number}
     */
    function compareOrderedNames(left, right) {
        return (left.sortOrder || 0) - (right.sortOrder || 0) || left.name.localeCompare(right.name)
    }

    /**
     * @param {number} count
     * @param {string} singular
     * @param {string} [plural]
     * @returns {string}
     */
    function pluralize(count, singular, plural) {
        return count + ' ' + (count === 1 ? singular : plural || singular + 's')
    }

    /**
     * @param {string} characterId
     * @returns {StudioCharacter | null}
     */
    function characterById(characterId) {
        return characters.find((character) => character.id === characterId) || null
    }

    /**
     * @param {string} folderId
     * @returns {StudioFolder | null}
     */
    function folderById(folderId) {
        return folders.find((folder) => folder.id === folderId) || null
    }

    /**
     * @param {string | null} parentFolderId
     * @returns {Array<StudioFolder>}
     */
    function folderChildren(parentFolderId) {
        const normalizedParent = normalizeFolderId(parentFolderId)
        return folders.filter((folder) => folder.parentFolderId === normalizedParent).sort(compareOrderedNames)
    }

    /**
     * @param {StudioFolder} folder
     * @param {string} sizeClass
     * @returns {string}
     */
    function folderThumbnailHtml(folder, sizeClass) {
        if (folder.folderImageUrl) {
            return '<img alt="" class="' + sizeClass + ' rounded-box object-cover" src="' + escapeHtml(folder.folderImageUrl) + '">'
        }

        return (
            '<span aria-hidden="true" class="' +
            sizeClass +
            ' inline-flex items-center justify-center rounded-box bg-base-300 text-base-content/55">' +
            '<svg class="h-2/3 w-2/3" fill="none" viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg">' +
            '<path d="M18 54c0-12 10-22 22-22h38c8 0 15 4 19 11l8 13h55c12 0 22 10 22 22v76c0 12-10 22-22 22H40c-12 0-22-10-22-22V54Z" stroke="currentColor" stroke-linejoin="round" stroke-width="12"/>' +
            '<path d="M22 84h156" opacity="0.45" stroke="currentColor" stroke-linecap="round" stroke-width="8"/>' +
            '</svg>' +
            '</span>'
        )
    }

    function folderOptions() {
        const options = [{id: 'root', label: 'All characters only'}]
        /**
         * @param {string | null} parentFolderId
         * @param {number} depth
         */
        function walk(parentFolderId, depth) {
            for (const folder of folderChildren(parentFolderId)) {
                options.push({id: folder.id, label: '— '.repeat(depth) + folder.name})
                walk(folder.id, depth + 1)
            }
        }
        walk(null, 0)
        return options
    }

    /**
     * @param {HTMLSelectElement | null} folderSelect
     * @param {string} selectedValue
     */
    function renderFolderSelect(folderSelect, selectedValue) {
        if (!folderSelect) return
        folderSelect.innerHTML = folderOptions()
            .map(
                (option) =>
                    '<option value="' +
                    escapeHtml(option.id) +
                    '"' +
                    (option.id === selectedValue ? ' selected' : '') +
                    '>' +
                    escapeHtml(option.label) +
                    '</option>',
            )
            .join('')
    }

    function renderAll() {
        normalizeSelectedFolder()
        renderFolderTree()
        renderProfileCharacters()
        renderSelectedFolderPanel()
        renderFolderControls()
        renderStats()
    }

    function normalizeSelectedFolder() {
        if (selectedFolderId && folderById(selectedFolderId)) return
        selectedFolderId = folders[0] ? /** @type {StudioFolder} */ (folders.slice().sort(compareOrderedNames)[0]).id : null
    }

    function renderStats() {
        folderCount.textContent = pluralize(folders.length, 'folder')
        characterCount.textContent = pluralize(characters.length, 'character')
    }

    function renderFolderControls() {
        const selectedValue = selectedFolderId || 'root'
        renderFolderSelect(newCharacterFolderSelect, 'root')
        renderFolderSelect(newFolderParentSelect, selectedValue)
    }

    function renderFolderTree() {
        folderTreeRoot.innerHTML = folderDropzoneHtml('root')
    }

    /**
     * @param {string | null} parentFolderId
     * @returns {string}
     */
    function folderDropzoneHtml(parentFolderId) {
        return (
            '<div class="folder-dropzone space-y-2 py-2" data-folder-dropzone data-parent-folder-id="' +
            escapeHtml(parentFolderId) +
            '">' +
            folderChildren(parentFolderId).map(folderHtml).join('') +
            '</div>'
        )
    }

    /**
     * @param {StudioFolder} folder
     * @returns {string}
     */
    function folderHtml(folder) {
        const selectedClass = folder.id === selectedFolderId ? ' bg-base-300' : ' hover:bg-base-200/80'
        return (
            '<article class="management-item" data-folder-id="' +
            escapeHtml(folder.id) +
            '" data-folder-sort-item draggable="true">' +
            '<div class="folder-row flex items-center gap-2 rounded-box px-3 py-2 transition-colors' +
            selectedClass +
            '" data-folder-drop-target>' +
            '<span aria-hidden="true" class="drag-handle text-base-content/55" data-drag-handle>☰</span>' +
            folderThumbnailHtml(folder, 'h-9 w-9 shrink-0') +
            '<button aria-label="Select ' +
            escapeHtml(folder.name) +
            '" class="min-w-0 flex-1 truncate text-left font-semibold" data-select-folder type="button">' +
            escapeHtml(folder.name) +
            '</button>' +
            '<span class="badge badge-ghost badge-sm">' +
            folderPlacements(folder.id).length +
            '</span>' +
            '<button aria-label="Delete ' +
            escapeHtml(folder.name) +
            ' folder" class="btn btn-ghost btn-xs btn-square" data-delete-folder type="button">x</button>' +
            '</div>' +
            '<div class="folder-tree-children" data-folder-children>' +
            folderDropzoneHtml(folder.id) +
            '</div>' +
            '</article>'
        )
    }

    function renderProfileCharacters() {
        profileCharacterList.innerHTML = characters.map((character) => profileCharacterHtml(character)).join('')
    }

    /**
     * @param {StudioCharacter} character
     * @returns {string}
     */
    function profileCharacterHtml(character) {
        return (
            '<article class="management-item rounded-box border border-base-300 bg-base-100 p-3 shadow-sm" data-profile-character-id="' +
            escapeHtml(character.id) +
            '" data-character-card draggable="true">' +
            '<div class="flex items-center gap-3">' +
            '<span aria-hidden="true" class="drag-handle text-base-content/55" data-drag-handle>☰</span>' +
            '<img alt="' +
            escapeHtml(character.name) +
            '" class="h-14 w-14 rounded-box object-cover" src="' +
            escapeHtml(character.profileImageUrl) +
            '"/>' +
            '<div class="min-w-0 flex-1">' +
            '<a class="block truncate font-bold" href="/edit/' +
            encodeURIComponent(character.id) +
            '">' +
            escapeHtml(character.name) +
            '</a>' +
            '<p class="truncate text-xs text-base-content/60">Appears in ' +
            pluralize(folderIdsForCharacter(character.id).length, 'folder') +
            '</p>' +
            '</div>' +
            '<button aria-label="Delete ' +
            escapeHtml(character.name) +
            '" class="btn btn-ghost btn-sm btn-square" data-delete-character type="button">x</button>' +
            '</div></article>'
        )
    }

    function renderSelectedFolderPanel() {
        if (!selectedFolderId || !folderById(selectedFolderId)) {
            selectedFolderPanel.innerHTML =
                '<div class="rounded-box border border-dashed border-base-300 bg-base-100 p-8 text-center text-base-content/65">Create a folder, then add characters to it without changing the main profile order.</div>'
            return
        }

        const folder = /** @type {StudioFolder} */ (folderById(selectedFolderId))
        const placedCharacters = folderCharacters(selectedFolderId)
        const addableCharacters = characters.filter(
            (character) =>
                !placements.some((placement) => placement.folderId === selectedFolderId && placement.characterId === character.id),
        )
        const addableCharacterItems = addableCharacters
            .map(
                (character) =>
                    '<li>' +
                    '<label class="flex cursor-pointer items-center gap-3">' +
                    '<input class="checkbox checkbox-sm" data-folder-character-checkbox type="checkbox" value="' +
                    escapeHtml(character.id) +
                    '"/>' +
                    '<img alt="" class="h-8 w-8 rounded object-cover" src="' +
                    escapeHtml(character.profileImageUrl) +
                    '"/>' +
                    '<span class="min-w-0 flex-1 truncate font-semibold">' +
                    escapeHtml(character.name) +
                    '</span>' +
                    '</label>' +
                    '</li>',
            )
            .join('')

        selectedFolderPanel.innerHTML =
            '<div class="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">' +
            '<div class="flex min-w-0 gap-3">' +
            folderThumbnailHtml(folder, 'h-20 w-20 shrink-0') +
            '<div class="min-w-0">' +
            '<p class="text-xs font-semibold uppercase tracking-[0.24em] text-base-content/50">Selected folder</p>' +
            '<h2 class="truncate text-2xl font-black">' +
            escapeHtml(folder.name) +
            '</h2>' +
            '<p class="mt-1 text-sm text-base-content/65">This order is only for this folder. Characters can also live in other folders.</p>' +
            '<div class="mt-3 flex flex-wrap gap-2">' +
            '<button class="btn btn-sm" data-edit-folder type="button">Edit folder</button>' +
            '</div>' +
            '</div>' +
            '</div>' +
            '<span class="badge badge-ghost whitespace-nowrap">' +
            placedCharacters.length +
            ' OCs</span>' +
            '</div>' +
            '<div class="mb-4">' +
            '<details class="dropdown w-full" id="folder-character-add-dropdown">' +
            '<summary class="btn w-full justify-between" role="button">' +
            '<span>' +
            (addableCharacters.length === 0 ? 'Every character is already here' : 'Select characters to add') +
            '</span>' +
            '<span class="badge badge-ghost" data-folder-character-selection-count>0 selected</span>' +
            '</summary>' +
            '<div class="dropdown-content z-[70] mt-2 w-full rounded-box border border-base-300 bg-base-100 p-2 shadow-xl">' +
            (addableCharacters.length === 0
                ? '<p class="p-3 text-sm text-base-content/65">Every character is already in this folder.</p>'
                : '<ul class="menu max-h-72 w-full overflow-y-auto p-0">' +
                  addableCharacterItems +
                  '</ul>' +
                  '<div class="mt-2 flex items-center justify-between gap-2 border-t border-base-300 pt-2">' +
                  '<span class="text-xs text-base-content/60">' +
                  pluralize(addableCharacters.length, 'available character') +
                  '</span>' +
                  '<button class="btn btn-sm" data-add-selected-characters-to-folder disabled type="button">Add selected</button>' +
                  '</div>') +
            '</div>' +
            '</details>' +
            '</div>' +
            '<div class="character-dropzone space-y-2 rounded-box bg-base-200/70 p-2" data-placement-dropzone data-folder-id="' +
            escapeHtml(selectedFolderId) +
            '">' +
            placedCharacters.map((character) => placementCharacterHtml(character, /** @type {string} */ (selectedFolderId))).join('') +
            '</div>'
    }

    /**
     * @param {StudioCharacter} character
     * @param {string} folderId
     * @returns {string}
     */
    function placementCharacterHtml(character, folderId) {
        return (
            '<article class="management-item rounded-box border border-base-300 bg-base-100 p-3" data-placement-character-id="' +
            escapeHtml(character.id) +
            '" data-placement-folder-id="' +
            escapeHtml(folderId) +
            '" data-character-card draggable="true">' +
            '<div class="flex items-center gap-3">' +
            '<span aria-hidden="true" class="drag-handle text-base-content/55" data-drag-handle>☰</span>' +
            '<img alt="' +
            escapeHtml(character.name) +
            '" class="h-12 w-12 rounded-box object-cover" src="' +
            escapeHtml(character.profileImageUrl) +
            '"/>' +
            '<a class="min-w-0 flex-1 truncate font-bold" href="/edit/' +
            encodeURIComponent(character.id) +
            '">' +
            escapeHtml(character.name) +
            '</a>' +
            '<button class="btn btn-ghost btn-sm" data-remove-placement type="button">Remove</button>' +
            '</div></article>'
        )
    }

    /**
     * @param {string} folderId
     * @returns {Array<StudioPlacement>}
     */
    function folderPlacements(folderId) {
        return placements
            .filter((placement) => placement.folderId === folderId)
            .sort((left, right) => (left.sortOrder || 0) - (right.sortOrder || 0))
    }

    /**
     * @param {string} folderId
     * @returns {Array<StudioCharacter>}
     */
    function folderCharacters(folderId) {
        return /** @type {Array<StudioCharacter>} */ (
            folderPlacements(folderId)
                .map((placement) => characterById(placement.characterId))
                .filter(Boolean)
        )
    }

    /**
     * @param {string} characterId
     * @returns {Array<string>}
     */
    function folderIdsForCharacter(characterId) {
        return placements.filter((placement) => placement.characterId === characterId).map((placement) => placement.folderId)
    }

    function updateFolderCharacterSelectionCount() {
        const selectedCount = selectedFolderPanel.querySelectorAll('[data-folder-character-checkbox]:checked').length
        const badge = selectedFolderPanel.querySelector('[data-folder-character-selection-count]')
        const addButton = /** @type {HTMLButtonElement | null} */ (
            selectedFolderPanel.querySelector('[data-add-selected-characters-to-folder]')
        )
        if (badge) badge.textContent = selectedCount + ' selected'
        if (addButton) addButton.disabled = selectedCount === 0
    }

    /**
     * @param {unknown} error
     * @returns {string}
     */
    function errorMessage(error) {
        return error instanceof Error ? error.message : String(error)
    }

    /**
     * @param {string} message
     * @param {boolean} [isError]
     */
    function showToast(message, isError = false) {
        const alert = document.createElement('div')
        alert.className = 'toast-message alert ' + (isError ? 'alert-error' : 'alert-success')
        alert.textContent = message
        toastRegion.appendChild(alert)
        setTimeout(() => alert.remove(), 2800)
    }

    /**
     * @param {string} url
     * @param {{body?: string, headers?: Record<string, string>, method?: string}} [options]
     * @returns {Promise<any>}
     */
    async function apiJson(url, options = {}) {
        const response = await fetch(url, {
            ...options,
            headers: {
                'content-type': 'application/json',
                'x-csrf-token': csrfToken,
                ...(options.headers || {}),
            },
        })
        if (response.status === 204) return null
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(body.error || 'Request failed')
        return body
    }

    /**
     * @param {string | null} parentFolderId
     * @returns {Array<FolderTreeNode>}
     */
    function serializeFolderTree(parentFolderId) {
        return folderChildren(parentFolderId).map((folder) => ({
            type: 'folder',
            id: folder.id,
            children: serializeFolderTree(folder.id),
        }))
    }

    async function persistFolderTree() {
        await apiJson('/api/characters/folders/tree', {
            method: 'POST',
            body: JSON.stringify({items: serializeFolderTree(null)}),
        })
    }

    async function persistCharacterOrder() {
        characters.forEach((character, index) => {
            character.sortOrder = index
        })
        await apiJson('/api/characters/order', {
            method: 'POST',
            body: JSON.stringify({characterIds: characters.map((character) => character.id)}),
        })
    }

    /**
     * @param {string} folderId
     */
    async function persistFolderPlacements(folderId) {
        normalizePlacementOrders(folderId)
        await apiJson('/api/characters/folders/' + encodeURIComponent(folderId) + '/placements', {
            method: 'PUT',
            body: JSON.stringify({characterIds: folderPlacements(folderId).map((placement) => placement.characterId)}),
        })
    }

    /**
     * @param {string} folderId
     */
    function normalizePlacementOrders(folderId) {
        folderPlacements(folderId).forEach((placement, index) => {
            placement.sortOrder = index
        })
    }

    /**
     * @param {string | null} parentFolderId
     * @param {Array<StudioFolder>} orderedFolders
     */
    function setFolderOrder(parentFolderId, orderedFolders) {
        const normalizedParent = normalizeFolderId(parentFolderId)
        orderedFolders.forEach((folder, index) => {
            folder.parentFolderId = normalizedParent
            folder.sortOrder = index
        })
    }

    /**
     * @param {string} folderId
     * @param {string | null} targetParentFolderId
     * @param {string | null} beforeFolderId
     */
    function moveFolder(folderId, targetParentFolderId, beforeFolderId) {
        const folder = folderById(folderId)
        if (!folder) throw new Error('Folder not found.')
        const originalParentFolderId = folder.parentFolderId
        const originalSiblings = folderChildren(originalParentFolderId).filter((sibling) => sibling.id !== folderId)
        setFolderOrder(originalParentFolderId, originalSiblings)

        const targetSiblings = folderChildren(targetParentFolderId).filter((sibling) => sibling.id !== folderId)
        let insertIndex = beforeFolderId ? targetSiblings.findIndex((sibling) => sibling.id === beforeFolderId) : targetSiblings.length
        if (insertIndex < 0) insertIndex = targetSiblings.length
        targetSiblings.splice(insertIndex, 0, folder)
        setFolderOrder(targetParentFolderId, targetSiblings)
    }

    /**
     * @param {string} folderId
     * @param {string | null} targetFolderId
     * @returns {boolean}
     */
    function isDescendantFolder(folderId, targetFolderId) {
        let current = targetFolderId ? folderById(targetFolderId) : null
        while (current) {
            if (current.id === folderId) return true
            current = current.parentFolderId ? folderById(current.parentFolderId) : null
        }
        return false
    }

    /**
     * @param {HTMLElement} container
     * @param {number} pointerY
     * @param {string} selector
     * @returns {number}
     */
    function indexFromPointer(container, pointerY, selector) {
        const grabbed = document.querySelector('[aria-grabbed="true"]')
        const items = /** @type {Array<HTMLElement>} */ (
            Array.from(container.querySelectorAll(':scope > ' + selector)).filter((item) => item !== grabbed)
        )
        const next = items.find((item) => {
            const box = item.getBoundingClientRect()
            return pointerY < box.top + box.height / 2
        })
        return next ? items.indexOf(next) : items.length
    }

    /**
     * @param {EventTarget | null} target
     * @param {string} selector
     * @returns {HTMLElement | null}
     */
    function closestElement(target, selector) {
        const element = /** @type {{closest?: (selector: string) => Element | null}} */ (target)
        return element && element.closest ? /** @type {HTMLElement | null} */ (element.closest(selector)) : null
    }

    /**
     * @param {HTMLElement} item
     * @returns {HTMLElement | null}
     */
    function nextFolderSortElement(item) {
        let sibling = item.nextElementSibling
        while (sibling && !sibling.matches('[data-folder-sort-item]')) {
            sibling = sibling.nextElementSibling
        }
        return /** @type {HTMLElement | null} */ (sibling)
    }

    /**
     * @param {EventTarget | null} target
     * @param {number} pointerY
     * @returns {FolderPlacement | null}
     */
    function folderPlacementFromTarget(target, pointerY) {
        const row = closestElement(target, '[data-folder-drop-target]')
        if (row) {
            const item = /** @type {HTMLElement | null} */ (row.closest('[data-folder-sort-item]'))
            if (!item) return null
            const box = row.getBoundingClientRect()
            const edgeSize = Math.min(14, Math.max(8, box.height * 0.28))
            const pointerOffset = pointerY - box.top
            if (pointerOffset <= edgeSize || pointerOffset >= box.height - edgeSize) {
                return {
                    type: 'sort',
                    container: /** @type {HTMLElement | null} */ (
                        item.parentElement && item.parentElement.closest('[data-folder-dropzone]')
                    ),
                    beforeElement: pointerOffset <= edgeSize ? item : nextFolderSortElement(item),
                }
            }
            return {type: 'nest', folderId: /** @type {string} */ (item.dataset.folderId), row}
        }

        const container = closestElement(target, '[data-folder-dropzone]')
        if (!container) return null
        const index = indexFromPointer(container, pointerY, '[data-folder-sort-item]')
        const items = /** @type {Array<HTMLElement>} */ (Array.from(container.querySelectorAll(':scope > [data-folder-sort-item]')))
        return {type: 'sort', container, beforeElement: items[index] || null}
    }

    /**
     * @param {DragEvent} event
     * @returns {FolderPlacement | null}
     */
    function folderPlacementFromEvent(event) {
        return folderPlacementFromTarget(event.target, event.clientY)
    }

    /**
     * @param {FolderPlacement | null} placement
     */
    function showFolderPlacement(placement) {
        if (!placement) return
        if (placement.type === 'nest') {
            hideFolderDropMarker()
            currentFolderSortKey = ''
            if (currentFolderNestRow !== placement.row) {
                if (currentFolderNestRow) currentFolderNestRow.classList.remove('drag-over')
                currentFolderNestRow = placement.row
                currentFolderNestRow.classList.add('drag-over')
            }
            return
        }
        if (!placement.container) return
        if (currentFolderNestRow) {
            currentFolderNestRow.classList.remove('drag-over')
            currentFolderNestRow = null
        }
        const beforeId = placement.beforeElement ? placement.beforeElement.dataset.folderId : 'end'
        const sortKey = placement.container.dataset.parentFolderId + ':' + beforeId
        if (currentFolderSortKey === sortKey && folderDropMarker.isConnected) return
        currentFolderSortKey = sortKey
        showFolderDropMarker(/** @type {{container: HTMLElement, beforeElement: HTMLElement | null}} */ (placement))
    }

    /**
     * @param {{container: HTMLElement, beforeElement: HTMLElement | null}} placement
     */
    function showFolderDropMarker(placement) {
        const containerBox = placement.container.getBoundingClientRect()
        let top = containerBox.top + 8
        if (placement.beforeElement) {
            top = placement.beforeElement.getBoundingClientRect().top
        } else {
            const items = Array.from(placement.container.querySelectorAll(':scope > [data-folder-sort-item]'))
            if (items.length > 0) top = /** @type {Element} */ (items[items.length - 1]).getBoundingClientRect().bottom
        }
        folderDropMarker.style.left = containerBox.left + 'px'
        folderDropMarker.style.top = top + 'px'
        folderDropMarker.style.width = containerBox.width + 'px'
        if (!folderDropMarker.isConnected) document.body.appendChild(folderDropMarker)
    }

    function hideFolderDropMarker() {
        folderDropMarker.remove()
    }

    function hideCharacterDropMarker() {
        characterDropMarker.remove()
        currentCharacterSortKey = ''
    }

    function clearDragState() {
        document.querySelectorAll('[aria-grabbed="true"]').forEach((item) => item.removeAttribute('aria-grabbed'))
        document.querySelectorAll('.drag-over').forEach((item) => item.classList.remove('drag-over'))
        hideFolderDropMarker()
        hideCharacterDropMarker()
        currentFolderNestRow = null
        currentFolderSortKey = ''
        if (pointerDragState && pointerDragState.ghost) pointerDragState.ghost.remove()
        pointerDragState = null
        pointerDragCandidate = null
        document.body.classList.remove('management-is-dragging')
        dragged = null
    }

    /**
     * @param {string} characterId
     * @param {number} insertIndex
     */
    function moveCharacterInProfile(characterId, insertIndex) {
        const currentIndex = characters.findIndex((character) => character.id === characterId)
        if (currentIndex < 0) return
        const character = /** @type {StudioCharacter} */ (characters.splice(currentIndex, 1)[0])
        characters.splice(Math.max(0, Math.min(insertIndex, characters.length)), 0, character)
    }

    /**
     * @param {string} folderId
     * @param {string} characterId
     * @param {number} insertIndex
     */
    function upsertFolderPlacement(folderId, characterId, insertIndex) {
        placements = placements.filter((placement) => !(placement.folderId === folderId && placement.characterId === characterId))
        const folderList = folderPlacements(folderId)
        const nextPlacement = {folderId, characterId, sortOrder: 0}
        folderList.splice(Math.max(0, Math.min(insertIndex, folderList.length)), 0, nextPlacement)
        folderList.forEach((placement, index) => {
            placement.sortOrder = index
        })
        placements = placements.filter((placement) => placement.folderId !== folderId).concat(folderList)
    }

    /**
     * @param {string} folderId
     * @param {string} characterId
     */
    function removeFolderPlacement(folderId, characterId) {
        placements = placements.filter((placement) => !(placement.folderId === folderId && placement.characterId === characterId))
        normalizePlacementOrders(folderId)
    }

    /**
     * @param {Element} handle
     * @returns {{item: HTMLElement, dragged: DraggedItem} | null}
     */
    function dragDataForHandle(handle) {
        const folder = /** @type {HTMLElement | null} */ (handle.closest('[data-folder-sort-item]'))
        const placementCharacter = /** @type {HTMLElement | null} */ (handle.closest('[data-placement-character-id]'))
        const profileCharacter = /** @type {HTMLElement | null} */ (handle.closest('[data-profile-character-id]'))
        if (folder) {
            return {
                item: /** @type {HTMLElement} */ (folder),
                dragged: {type: 'folder', folderId: /** @type {string} */ (folder.dataset.folderId)},
            }
        }
        if (placementCharacter) {
            return {
                item: /** @type {HTMLElement} */ (placementCharacter),
                dragged: {
                    type: 'character',
                    source: 'folder',
                    characterId: /** @type {string} */ (placementCharacter.dataset.placementCharacterId),
                    folderId: placementCharacter.dataset.placementFolderId,
                },
            }
        }
        if (profileCharacter) {
            return {
                item: /** @type {HTMLElement} */ (profileCharacter),
                dragged: {
                    type: 'character',
                    source: 'profile',
                    characterId: /** @type {string} */ (profileCharacter.dataset.profileCharacterId),
                },
            }
        }
        return null
    }

    /**
     * @param {HTMLElement} source
     * @returns {HTMLElement}
     */
    function createPointerDragGhost(source) {
        const box = source.getBoundingClientRect()
        const ghost = /** @type {HTMLElement} */ (source.cloneNode(true))
        ghost.classList.add('management-drag-ghost')
        ghost.removeAttribute('aria-grabbed')
        ghost.style.width = box.width + 'px'
        ghost.style.height = box.height + 'px'
        document.body.appendChild(ghost)
        return ghost
    }

    /**
     * @param {number} x
     * @param {number} y
     */
    function movePointerDragGhost(x, y) {
        if (!pointerDragState || !pointerDragState.ghost) return
        pointerDragState.ghost.style.transform =
            'translate3d(' + (x - pointerDragState.offsetX) + 'px,' + (y - pointerDragState.offsetY) + 'px,0)'
    }

    /**
     * @param {number} pointerY
     */
    function scrollDuringPointerDrag(pointerY) {
        const edgeSize = Math.min(96, window.innerHeight * 0.16)
        if (pointerY < edgeSize) {
            window.scrollBy({top: -18, behavior: 'auto'})
        } else if (pointerY > window.innerHeight - edgeSize) {
            window.scrollBy({top: 18, behavior: 'auto'})
        }
    }

    /**
     * @param {EventTarget | null} target
     * @param {number} pointerY
     * @returns {CharacterPlacement | null}
     */
    function characterPlacementFromTarget(target, pointerY) {
        const dropzone = closestElement(target, '[data-profile-dropzone], [data-placement-dropzone]')
        if (!dropzone) return null
        const grabbed = document.querySelector('[aria-grabbed="true"]')
        const items = /** @type {Array<HTMLElement>} */ (
            Array.from(dropzone.querySelectorAll(':scope > [data-character-card]')).filter((item) => item !== grabbed)
        )
        const beforeElement =
            items.find((item) => {
                const box = item.getBoundingClientRect()
                return pointerY < box.top + box.height / 2
            }) || null
        return {
            dropzone,
            insertIndex: beforeElement ? items.indexOf(beforeElement) : items.length,
            beforeElement,
            type: dropzone.matches('[data-profile-dropzone]') ? 'profile' : 'folder',
        }
    }

    /**
     * @param {CharacterPlacement | null} placement
     */
    function showCharacterPlacement(placement) {
        document
            .querySelectorAll('[data-profile-dropzone].drag-over, [data-placement-dropzone].drag-over')
            .forEach((dropzone) => dropzone.classList.remove('drag-over'))
        if (!placement) {
            hideCharacterDropMarker()
            return
        }
        const beforeId = placement.beforeElement
            ? placement.beforeElement.dataset.profileCharacterId || placement.beforeElement.dataset.placementCharacterId || 'unknown'
            : 'end'
        const dropzoneId = placement.dropzone.dataset.folderId || 'profile'
        const sortKey = placement.type + ':' + dropzoneId + ':' + beforeId
        placement.dropzone.classList.add('drag-over')
        if (currentCharacterSortKey === sortKey && characterDropMarker.isConnected) return
        currentCharacterSortKey = sortKey
        if (placement.beforeElement) {
            placement.dropzone.insertBefore(characterDropMarker, placement.beforeElement)
        } else {
            placement.dropzone.appendChild(characterDropMarker)
        }
    }

    /**
     * @param {{dragged: DraggedItem, item: HTMLElement}} candidate
     * @param {PointerEvent} event
     */
    function startPointerDrag(candidate, event) {
        const box = candidate.item.getBoundingClientRect()
        dragged = candidate.dragged
        candidate.item.setAttribute('aria-grabbed', 'true')
        pointerDragState = {
            ghost: createPointerDragGhost(candidate.item),
            offsetX: event.clientX - box.left,
            offsetY: event.clientY - box.top,
        }
        document.body.classList.add('management-is-dragging')
        movePointerDragGhost(event.clientX, event.clientY)
    }

    /**
     * @param {FolderPlacement | null} placement
     * @returns {Promise<boolean>}
     */
    async function applyFolderDrop(placement) {
        if (!placement || !dragged || dragged.type !== 'folder') return false
        const draggedFolderId = dragged.folderId
        const parentFolderId =
            placement.type === 'nest'
                ? placement.folderId
                : normalizeFolderId(/** @type {HTMLElement} */ (placement.container).dataset.parentFolderId)
        const beforeFolderId =
            placement.type === 'sort' && placement.beforeElement
                ? /** @type {string | null} */ (placement.beforeElement.dataset.folderId)
                : null
        if (beforeFolderId === draggedFolderId) {
            clearDragState()
            renderAll()
            return true
        }
        if (draggedFolderId === parentFolderId || isDescendantFolder(draggedFolderId, parentFolderId)) {
            clearDragState()
            renderAll()
            showToast('A folder cannot be moved inside itself.', true)
            return true
        }
        const previousFolders = folders.map((folder) => ({...folder}))
        try {
            moveFolder(draggedFolderId, parentFolderId, beforeFolderId)
            selectedFolderId = draggedFolderId
            await persistFolderTree()
            if (disposed) return true
            clearDragState()
            renderAll()
            showToast(placement.type === 'nest' ? 'Folder nested.' : 'Folder order saved.')
        } catch (error) {
            if (disposed) return true
            folders = previousFolders
            clearDragState()
            renderAll()
            showToast(errorMessage(error), true)
        }
        return true
    }

    /**
     * @param {EventTarget | null} target
     * @param {number} pointerY
     * @returns {Promise<boolean>}
     */
    async function applyCharacterDrop(target, pointerY) {
        if (!dragged || dragged.type !== 'character') return false
        const draggedCharacterId = dragged.characterId
        const draggedSource = dragged.source
        const placement = characterPlacementFromTarget(target, pointerY)
        if (!placement) return false

        if (placement.type === 'profile') {
            const previousCharacters = characters.slice()
            try {
                moveCharacterInProfile(draggedCharacterId, placement.insertIndex)
                await persistCharacterOrder()
                if (disposed) return true
                clearDragState()
                renderAll()
                showToast('Profile order saved.')
            } catch (error) {
                if (disposed) return true
                characters = previousCharacters
                clearDragState()
                renderAll()
                showToast(errorMessage(error), true)
            }
            return true
        }

        if (placement.type === 'folder') {
            const folderId = /** @type {string} */ (placement.dropzone.dataset.folderId)
            const previousPlacements = placements.slice()
            try {
                upsertFolderPlacement(folderId, draggedCharacterId, placement.insertIndex)
                await persistFolderPlacements(folderId)
                if (disposed) return true
                selectedFolderId = folderId
                clearDragState()
                renderAll()
                showToast(draggedSource === 'profile' ? 'Character added to folder.' : 'Folder order saved.')
            } catch (error) {
                if (disposed) return true
                placements = previousPlacements
                clearDragState()
                renderAll()
                showToast(errorMessage(error), true)
            }
            return true
        }

        return false
    }

    /**
     * @param {PointerEvent} event
     */
    function beginPointerDragCandidate(event) {
        if (event.pointerType === 'mouse' || event.button !== 0) return
        const handle = closestElement(event.target, '[data-drag-handle]')
        if (!handle) return
        const dragData = dragDataForHandle(handle)
        if (!dragData) return
        pointerDragCandidate = {
            ...dragData,
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            handle,
        }
        event.preventDefault()
        handle.setPointerCapture?.(event.pointerId)
    }

    /**
     * @param {PointerEvent} event
     */
    function handlePointerDragMove(event) {
        if (!pointerDragCandidate || event.pointerId !== pointerDragCandidate.pointerId) return
        const distance = Math.hypot(event.clientX - pointerDragCandidate.startX, event.clientY - pointerDragCandidate.startY)
        if (!pointerDragState && distance >= 6) {
            startPointerDrag(pointerDragCandidate, event)
        }
        if (!pointerDragState) return
        event.preventDefault()
        movePointerDragGhost(event.clientX, event.clientY)
        scrollDuringPointerDrag(event.clientY)
        const target = document.elementFromPoint(event.clientX, event.clientY)
        if (/** @type {DraggedItem} */ (dragged).type === 'folder') {
            const placement = folderPlacementFromTarget(target, event.clientY)
            if (placement) {
                showFolderPlacement(placement)
            } else {
                hideFolderDropMarker()
            }
            return
        }
        showCharacterPlacement(characterPlacementFromTarget(target, event.clientY))
    }

    /**
     * @param {PointerEvent} event
     */
    async function handlePointerDragEnd(event) {
        if (!pointerDragCandidate || event.pointerId !== pointerDragCandidate.pointerId) return
        try {
            pointerDragCandidate.handle.releasePointerCapture?.(event.pointerId)
        } catch {
            // The pointer may already be released after a browser-level touch cancellation.
        }
        if (!pointerDragState) {
            pointerDragCandidate = null
            return
        }
        event.preventDefault()
        const target = document.elementFromPoint(event.clientX, event.clientY)
        if (/** @type {DraggedItem} */ (dragged).type === 'folder') {
            const placement = folderPlacementFromTarget(target, event.clientY)
            if (!(await applyFolderDrop(placement))) {
                clearDragState()
                renderAll()
            }
            return
        }
        if (!(await applyCharacterDrop(target, event.clientY))) {
            clearDragState()
            renderAll()
        }
    }

    /**
     * @param {PointerEvent} event
     */
    function cancelPointerDrag(event) {
        if (!pointerDragCandidate || event.pointerId !== pointerDragCandidate.pointerId) return
        clearDragState()
    }

    /**
     * @param {File | null | undefined} file
     */
    async function loadCharacterProfileForCropping(file) {
        if (!file || !file.type.startsWith('image/')) throw new Error('Choose an image file.')
        if (!isProfileCropperAvailable()) throw new Error('Profile image editor could not load. Refresh and try again.')
        if (characterProfileCropperInstance) characterProfileCropperInstance.destroy()
        if (characterProfileObjectUrl) URL.revokeObjectURL(characterProfileObjectUrl)
        characterProfileObjectUrl = URL.createObjectURL(file)
        characterProfileCropImage.src = characterProfileObjectUrl
        characterProfileCropper.classList.remove('hidden')
        characterProfileCropperInstance = createProfileCropper(characterProfileCropImage)
        await initializeProfileCropper(characterProfileCropperInstance)
    }

    async function createCroppedCharacterProfileDataUrl() {
        if (!characterProfileCropperInstance) throw new Error('Choose a profile image first.')
        const canvas = await createProfileCropCanvas(characterProfileCropperInstance)
        return canvas.toDataURL('image/png')
    }

    function resetCharacterProfileCropper() {
        if (characterProfileCropperInstance) {
            characterProfileCropperInstance.destroy()
            characterProfileCropperInstance = null
        }
        if (characterProfileObjectUrl) {
            URL.revokeObjectURL(characterProfileObjectUrl)
            characterProfileObjectUrl = null
        }
        characterProfileCropImage.removeAttribute('src')
        characterProfileCropper.classList.add('hidden')
    }

    /**
     * @param {'new' | 'edit'} kind
     */
    function folderImageCropContext(kind) {
        if (kind === 'new') {
            return {
                state: newFolderImageCropState,
                input: newFolderImageInput,
                panel: newFolderImageCropper,
                image: newFolderImageCropImage,
            }
        }

        return {
            state: editFolderImageCropState,
            input: editFolderImageInput,
            panel: editFolderImageCropper,
            image: editFolderImageCropImage,
        }
    }

    /**
     * @param {'new' | 'edit'} kind
     * @param {File | null | undefined} file
     */
    async function loadFolderImageForCropping(kind, file) {
        if (kind === 'edit' && (!editTargetFolderId || !folderById(editTargetFolderId))) throw new Error('Select a folder first.')
        if (!file || !file.type.startsWith('image/')) throw new Error('Choose an image file.')
        if (!isProfileCropperAvailable()) throw new Error('Folder image editor could not load. Refresh and try again.')
        const context = folderImageCropContext(kind)
        resetFolderImageCropper(kind, false)
        context.state.objectUrl = URL.createObjectURL(file)
        context.image.src = context.state.objectUrl
        context.panel.classList.remove('hidden')
        context.state.cropper = createProfileCropper(context.image)
        await initializeProfileCropper(context.state.cropper)
    }

    /**
     * @param {'new' | 'edit'} kind
     * @returns {Promise<HTMLCanvasElement>}
     */
    async function createCroppedFolderImageCanvas(kind) {
        const context = folderImageCropContext(kind)
        if (!context.state.cropper) throw new Error('Choose a folder image first.')
        return await createProfileCropCanvas(context.state.cropper)
    }

    /**
     * @param {'new' | 'edit'} kind
     * @returns {Promise<string>}
     */
    async function createCroppedFolderImageDataUrl(kind) {
        const canvas = await createCroppedFolderImageCanvas(kind)
        return canvas.toDataURL('image/png')
    }

    /**
     * @param {'new' | 'edit'} kind
     * @returns {Promise<Blob>}
     */
    async function createCroppedFolderImageBlob(kind) {
        const canvas = await createCroppedFolderImageCanvas(kind)
        return await new Promise((resolve, reject) => {
            canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not prepare folder image.'))), 'image/png')
        })
    }

    /**
     * @param {'new' | 'edit'} kind
     * @param {boolean} [clearInput]
     */
    function resetFolderImageCropper(kind, clearInput = true) {
        const context = folderImageCropContext(kind)
        if (context.state.cropper) {
            context.state.cropper.destroy()
            context.state.cropper = null
        }
        if (context.state.objectUrl) {
            URL.revokeObjectURL(context.state.objectUrl)
            context.state.objectUrl = null
        }
        context.image.removeAttribute('src')
        context.panel.classList.add('hidden')
        if (clearInput) context.input.value = ''
    }

    /**
     * @param {StudioFolder} folder
     */
    async function uploadEditFolderImage(folder) {
        const blob = await createCroppedFolderImageBlob('edit')
        const form = new FormData()
        form.set('kind', 'folder-image')
        form.set('targetId', folder.id)
        form.set('source', blob, 'folder.png')
        const response = await fetch('/api/image-uploads', {
            method: 'POST',
            headers: {
                'idempotency-key': crypto.randomUUID(),
                'x-csrf-token': csrfToken,
            },
            body: form,
        })
        const body = await response.json().catch(() => ({}))
        if (!response.ok) throw new Error(body.error || 'Folder image could not be saved.')
        window.myocUploadCenter?.track(body, {
            label: folder.name + ' folder image',
            csrfToken,
            onReady(result) {
                folder.folderImageKey = result.key || null
                folder.folderImageUrl = result.url || null
                renderAll()
                showToast('Folder image updated.')
            },
            onFailed(error) {
                showToast(/** @type {{message?: string}} */ (error).message || 'Folder image could not be processed.', true)
            },
        })
    }

    /**
     * @param {StudioFolder | null} folder
     */
    async function removeFolderImage(folder) {
        if (!folder || !folder.folderImageKey) return
        const response = await fetch('/api/characters/folders/' + encodeURIComponent(folder.id) + '/image', {
            method: 'DELETE',
            headers: {
                'x-csrf-token': csrfToken,
            },
        })
        if (!response.ok) {
            const body = await response.json().catch(() => ({}))
            throw new Error(body.error || 'Folder image could not be removed.')
        }
        folder.folderImageKey = null
        folder.folderImageUrl = null
    }

    /**
     * @param {StudioFolder | null} folder
     */
    function updateEditFolderCurrentImage(folder) {
        if (folder && folder.folderImageUrl && !editFolderRemoveImage) {
            editFolderCurrentImage.src = folder.folderImageUrl
            editFolderCurrentImageFrame.classList.remove('hidden')
            editFolderRemoveImageButton.disabled = false
            return
        }

        editFolderCurrentImage.removeAttribute('src')
        editFolderCurrentImageFrame.classList.add('hidden')
        editFolderRemoveImageButton.disabled = true
    }

    /**
     * @param {StudioFolder} folder
     */
    function openEditFolderModal(folder) {
        editTargetFolderId = folder.id
        editFolderRemoveImage = false
        editFolderForm.reset()
        resetFolderImageCropper('edit')
        editFolderNameInput.value = folder.name
        updateEditFolderCurrentImage(folder)
        editFolderModal.showModal()
        editFolderNameInput.focus()
    }

    async function saveEditFolder() {
        const folder = editTargetFolderId ? folderById(editTargetFolderId) : null
        if (!folder) throw new Error('Select a folder first.')

        const name = editFolderNameInput.value.trim()
        const result = await apiJson('/api/characters/folders/' + encodeURIComponent(folder.id), {
            method: 'PATCH',
            body: JSON.stringify({name}),
        })

        folder.name = result.folder.name
        folder.sortOrder = result.folder.sortOrder

        if (editFolderImageCropState.cropper) {
            await uploadEditFolderImage(folder)
        } else if (editFolderRemoveImage) {
            await removeFolderImage(folder)
        }

        resetFolderImageCropper('edit')
        editTargetFolderId = null
        editFolderRemoveImage = false
        editFolderModal.close()
        renderAll()
        showToast('Folder updated.')
    }

    createCharacterButton.addEventListener('click', () => {
        renderFolderControls()
        createCharacterModal.showModal()
        newCharacterNameInput.focus()
    })

    createFolderButton.addEventListener('click', () => {
        renderFolderControls()
        createFolderForm.reset()
        resetFolderImageCropper('new')
        createFolderModal.showModal()
        newFolderNameInput.focus()
    })

    characterProfileInput.addEventListener('change', async () => {
        resetCharacterProfileCropper()
        const file = characterProfileInput.files && characterProfileInput.files[0]
        if (!file) return
        try {
            await loadCharacterProfileForCropping(file)
        } catch (error) {
            resetCharacterProfileCropper()
            showToast(errorMessage(error) || 'Could not prepare profile image.', true)
            characterProfileInput.value = ''
        }
    })

    editFolderImageInput.addEventListener('change', async () => {
        const file = editFolderImageInput.files && editFolderImageInput.files[0]
        if (!file) return
        try {
            editFolderRemoveImage = false
            await loadFolderImageForCropping('edit', file)
            editFolderCurrentImageFrame.classList.add('hidden')
        } catch (error) {
            resetFolderImageCropper('edit')
            showToast(errorMessage(error) || 'Could not prepare folder image.', true)
        }
    })

    cancelEditFolderImageCropButton.addEventListener('click', () => {
        const folder = editTargetFolderId ? folderById(editTargetFolderId) : null
        resetFolderImageCropper('edit')
        updateEditFolderCurrentImage(folder)
    })

    editFolderRemoveImageButton.addEventListener('click', () => {
        editFolderRemoveImage = true
        resetFolderImageCropper('edit')
        updateEditFolderCurrentImage(null)
    })

    editFolderForm.addEventListener('submit', async (event) => {
        event.preventDefault()
        const button = /** @type {HTMLButtonElement} */ (editFolderForm.querySelector('[type="submit"]'))
        button.disabled = true
        try {
            await saveEditFolder()
        } catch (error) {
            showToast(errorMessage(error), true)
        } finally {
            button.disabled = false
        }
    })

    newFolderImageInput.addEventListener('change', async () => {
        const file = newFolderImageInput.files && newFolderImageInput.files[0]
        if (!file) return
        try {
            await loadFolderImageForCropping('new', file)
        } catch (error) {
            resetFolderImageCropper('new')
            showToast(errorMessage(error) || 'Could not prepare folder image.', true)
        }
    })

    cancelNewFolderImageCropButton.addEventListener('click', () => {
        resetFolderImageCropper('new')
    })

    createCharacterForm.addEventListener('submit', async (event) => {
        event.preventDefault()
        const button = /** @type {HTMLButtonElement} */ (createCharacterForm.querySelector('[type="submit"]'))
        button.disabled = true
        try {
            const name = newCharacterNameInput.value.trim()
            const folderId = normalizeFolderId(newCharacterFolderSelect.value)
            const profileImageData = await createCroppedCharacterProfileDataUrl()
            const result = await apiJson('/api/characters', {
                method: 'POST',
                body: JSON.stringify({name, folderId, profileImageData}),
            })
            // A late response must not send replace-all writes over a newer mount's state.
            if (disposed) return
            const character = {
                ...result.character,
                profileImageKey: result.character.profileImageKey || '',
                folderId,
                sortOrder: characters.length,
            }
            characters.push(character)
            if (folderId) {
                upsertFolderPlacement(folderId, character.id, folderPlacements(folderId).length)
                await persistFolderPlacements(folderId)
                // The order write below is replace-all, so it must not run after disposal either.
                if (disposed) return
                selectedFolderId = folderId
            }
            await persistCharacterOrder()
            createCharacterModal.close()
            createCharacterForm.reset()
            resetCharacterProfileCropper()
            renderAll()
            showToast(name + ' created.')
        } catch (error) {
            showToast(errorMessage(error), true)
        } finally {
            button.disabled = false
        }
    })

    createFolderForm.addEventListener('submit', async (event) => {
        event.preventDefault()
        const button = /** @type {HTMLButtonElement} */ (createFolderForm.querySelector('[type="submit"]'))
        button.disabled = true
        try {
            const name = newFolderNameInput.value.trim()
            const parentFolderId = normalizeFolderId(newFolderParentSelect.value)
            const folderImageData = newFolderImageCropState.cropper ? await createCroppedFolderImageDataUrl('new') : null
            const result = await apiJson('/api/characters/folders', {
                method: 'POST',
                body: JSON.stringify({name, parentFolderId, folderImageData}),
            })
            // A late response must not send a replace-all tree write over a newer mount's state.
            if (disposed) return
            const nextSiblings = folderChildren(parentFolderId)
            const folder = {...result.folder, parentFolderId, sortOrder: nextSiblings.length}
            folders.push(folder)
            setFolderOrder(parentFolderId, nextSiblings.concat(folder))
            selectedFolderId = folder.id
            await persistFolderTree()
            createFolderModal.close()
            createFolderForm.reset()
            resetFolderImageCropper('new')
            renderAll()
            showToast('Folder created.')
        } catch (error) {
            showToast(errorMessage(error), true)
        } finally {
            button.disabled = false
        }
    })

    /**
     * @param {Event} event
     */
    function handleCharacterCheckboxChange(event) {
        if (!(/** @type {Element} */ (event.target).closest('[data-folder-character-checkbox]'))) return
        updateFolderCharacterSelectionCount()
    }

    /**
     * @param {Event} event
     */
    async function handleDocumentClick(event) {
        const target = /** @type {Element} */ (event.target)
        const selectFolderButton = target.closest('[data-select-folder]')
        const addSelectedCharactersButton = target.closest('[data-add-selected-characters-to-folder]')
        const removePlacementButton = target.closest('[data-remove-placement]')
        const deleteCharacterButton = target.closest('[data-delete-character]')
        const deleteFolderButton = target.closest('[data-delete-folder]')
        const editFolderButton = target.closest('[data-edit-folder]')

        if (selectFolderButton) {
            selectedFolderId = /** @type {string} */ (
                /** @type {HTMLElement} */ (selectFolderButton.closest('[data-folder-sort-item]')).dataset.folderId
            )
            renderAll()
            return
        }

        if (addSelectedCharactersButton && selectedFolderId) {
            const selectedCharacterIds = Array.from(selectedFolderPanel.querySelectorAll('[data-folder-character-checkbox]:checked'))
                .map((checkbox) => /** @type {HTMLInputElement} */ (checkbox).value)
                .filter(Boolean)
            if (selectedCharacterIds.length === 0) {
                showToast('Select at least one character to add.', true)
                return
            }
            const previousPlacements = placements.slice()
            try {
                let insertIndex = folderPlacements(selectedFolderId).length
                for (const characterId of selectedCharacterIds) {
                    upsertFolderPlacement(selectedFolderId, characterId, insertIndex)
                    insertIndex += 1
                }
                await persistFolderPlacements(selectedFolderId)
                renderAll()
                showToast(pluralize(selectedCharacterIds.length, 'character') + ' added to folder.')
            } catch (error) {
                placements = previousPlacements
                renderAll()
                showToast(errorMessage(error), true)
            }
            return
        }

        if (removePlacementButton) {
            const item = /** @type {HTMLElement} */ (removePlacementButton.closest('[data-placement-character-id]'))
            const folderId = /** @type {string} */ (item.dataset.placementFolderId)
            const characterId = /** @type {string} */ (item.dataset.placementCharacterId)
            const previousPlacements = placements.slice()
            try {
                removeFolderPlacement(folderId, characterId)
                await persistFolderPlacements(folderId)
                renderAll()
                showToast('Character removed from folder.')
            } catch (error) {
                placements = previousPlacements
                renderAll()
                showToast(errorMessage(error), true)
            }
            return
        }

        if (deleteCharacterButton) {
            const item = /** @type {HTMLElement} */ (deleteCharacterButton.closest('[data-profile-character-id]'))
            deleteTargetCharacterId = /** @type {string} */ (item.dataset.profileCharacterId)
            deleteTargetCharacterName = /** @type {StudioCharacter} */ (characterById(deleteTargetCharacterId)).name
            deleteCharacterConfirmInput.placeholder = deleteTargetCharacterName
            deleteCharacterModal.showModal()
            return
        }

        if (editFolderButton && selectedFolderId) {
            const folder = folderById(selectedFolderId)
            if (folder) openEditFolderModal(folder)
            return
        }

        if (deleteFolderButton) {
            deleteTargetFolderId = /** @type {string} */ (
                /** @type {HTMLElement} */ (deleteFolderButton.closest('[data-folder-sort-item]')).dataset.folderId
            )
            deleteFolderModal.showModal()
        }
    }

    deleteCharacterForm.addEventListener('submit', async (event) => {
        event.preventDefault()
        if (!deleteTargetCharacterId) return
        try {
            await apiJson('/api/characters/' + encodeURIComponent(deleteTargetCharacterId), {
                method: 'DELETE',
                body: JSON.stringify({
                    confirmName: deleteCharacterConfirmInput.value.trim(),
                    permanent: deleteConfirmPermanentInput.checked,
                }),
            })
            characters = characters.filter((character) => character.id !== deleteTargetCharacterId)
            placements = placements.filter((placement) => placement.characterId !== deleteTargetCharacterId)
            deleteCharacterModal.close()
            deleteCharacterForm.reset()
            renderAll()
            showToast(deleteTargetCharacterName + ' deleted.')
        } catch (error) {
            showToast(errorMessage(error), true)
        }
    })

    deleteFolderModal.addEventListener('click', async (event) => {
        if (/** @type {Element} */ (event.target).matches('[data-cancel-delete-folder]')) {
            deleteFolderModal.close()
            return
        }
        if (!(/** @type {Element} */ (event.target).matches('[data-confirm-delete-folder]')) || !deleteTargetFolderId) return
        const folder = folderById(deleteTargetFolderId)
        if (!folder) return
        const previousFolders = folders.map((item) => ({...item}))
        const previousPlacements = placements.slice()
        try {
            await apiJson('/api/characters/folders/' + encodeURIComponent(deleteTargetFolderId), {method: 'DELETE'})
            // A late response must not send a replace-all tree write over a newer mount's state.
            if (disposed) return
            folders = folders.filter((item) => item.id !== deleteTargetFolderId)
            folders.forEach((item) => {
                if (item.parentFolderId === deleteTargetFolderId) item.parentFolderId = null
            })
            placements = placements.filter((placement) => placement.folderId !== deleteTargetFolderId)
            if (selectedFolderId === deleteTargetFolderId) selectedFolderId = null
            await persistFolderTree()
            deleteFolderModal.close()
            renderAll()
            showToast(folder.name + ' removed. Characters remain in All characters.')
        } catch (error) {
            folders = previousFolders
            placements = previousPlacements
            renderAll()
            showToast(errorMessage(error), true)
        }
    })

    /**
     * @param {DragEvent} event
     */
    function handleDragStart(event) {
        const target = /** @type {Element} */ (event.target)
        const dataTransfer = /** @type {DataTransfer} */ (event.dataTransfer)
        const folder = /** @type {HTMLElement | null} */ (target.closest('[data-folder-sort-item]'))
        const profileCharacter = /** @type {HTMLElement | null} */ (target.closest('[data-profile-character-id]'))
        const placementCharacter = /** @type {HTMLElement | null} */ (target.closest('[data-placement-character-id]'))
        if (folder) {
            dragged = {type: 'folder', folderId: /** @type {string} */ (folder.dataset.folderId)}
            folder.setAttribute('aria-grabbed', 'true')
            dataTransfer.effectAllowed = 'move'
            return
        }
        if (placementCharacter) {
            dragged = {
                type: 'character',
                source: 'folder',
                characterId: /** @type {string} */ (placementCharacter.dataset.placementCharacterId),
                folderId: placementCharacter.dataset.placementFolderId,
            }
            placementCharacter.setAttribute('aria-grabbed', 'true')
            dataTransfer.effectAllowed = 'move'
            return
        }
        if (profileCharacter) {
            dragged = {
                type: 'character',
                source: 'profile',
                characterId: /** @type {string} */ (profileCharacter.dataset.profileCharacterId),
            }
            profileCharacter.setAttribute('aria-grabbed', 'true')
            dataTransfer.effectAllowed = 'copyMove'
        }
    }

    /**
     * @param {DragEvent} event
     */
    function handleDragOver(event) {
        if (!dragged) return
        if (dragged.type === 'folder') {
            const placement = folderPlacementFromEvent(event)
            if (!placement) {
                hideFolderDropMarker()
                return
            }
            event.preventDefault()
            showFolderPlacement(placement)
            return
        }

        const characterPlacement = characterPlacementFromTarget(event.target, event.clientY)
        if (characterPlacement) {
            event.preventDefault()
            showCharacterPlacement(characterPlacement)
        } else {
            hideCharacterDropMarker()
        }
    }

    /**
     * @param {DragEvent} event
     */
    function handleDragLeave(event) {
        const dropzone = /** @type {HTMLElement | null} */ (
            /** @type {Element} */ (event.target).closest('[data-profile-dropzone], [data-placement-dropzone]')
        )
        const nextTarget = /** @type {Node | null} */ (event.relatedTarget)
        const isStillInside = nextTarget && nextTarget.nodeType && dropzone && dropzone.contains(nextTarget)
        if (dropzone && !isStillInside) {
            dropzone.classList.remove('drag-over')
            if (characterDropMarker.parentElement === dropzone) hideCharacterDropMarker()
        }
    }

    /**
     * @param {DragEvent} event
     */
    async function handleDrop(event) {
        if (!dragged) return

        if (dragged.type === 'folder') {
            const placement = folderPlacementFromEvent(event)
            if (!placement) return
            event.preventDefault()
            await applyFolderDrop(placement)
            return
        }

        if (closestElement(event.target, '[data-profile-dropzone], [data-placement-dropzone]')) {
            event.preventDefault()
            await applyCharacterDrop(event.target, event.clientY)
        }
    }

    document.addEventListener('change', handleCharacterCheckboxChange)
    document.addEventListener('click', handleDocumentClick)
    document.addEventListener('dragstart', handleDragStart)
    document.addEventListener('dragend', clearDragState)
    document.addEventListener('dragover', handleDragOver)
    document.addEventListener('dragleave', handleDragLeave)
    document.addEventListener('drop', handleDrop)
    document.addEventListener('pointerdown', beginPointerDragCandidate)
    window.addEventListener('pointermove', handlePointerDragMove, {passive: false})
    window.addEventListener('pointerup', handlePointerDragEnd)
    window.addEventListener('pointercancel', cancelPointerDrag)

    document
        .querySelectorAll(
            '[data-close-create-character-modal], [data-close-create-folder-modal], [data-close-edit-folder-modal], [data-close-delete-character-modal]',
        )
        .forEach((button) => {
            button.addEventListener('click', () => /** @type {HTMLDialogElement} */ (button.closest('dialog')).close())
        })

    createCharacterModal.addEventListener('close', () => {
        createCharacterForm.reset()
        resetCharacterProfileCropper()
    })
    createFolderModal.addEventListener('close', () => {
        createFolderForm.reset()
        resetFolderImageCropper('new')
    })
    editFolderModal.addEventListener('close', () => {
        editFolderForm.reset()
        resetFolderImageCropper('edit')
        editTargetFolderId = null
        editFolderRemoveImage = false
        updateEditFolderCurrentImage(null)
    })
    deleteCharacterModal.addEventListener('close', () => {
        deleteCharacterForm.reset()
        deleteTargetCharacterId = null
        deleteTargetCharacterName = ''
    })
    deleteFolderModal.addEventListener('close', () => {
        deleteTargetFolderId = null
    })

    renderAll()

    return () => {
        disposed = true
        document.removeEventListener('change', handleCharacterCheckboxChange)
        document.removeEventListener('click', handleDocumentClick)
        document.removeEventListener('dragstart', handleDragStart)
        document.removeEventListener('dragend', clearDragState)
        document.removeEventListener('dragover', handleDragOver)
        document.removeEventListener('dragleave', handleDragLeave)
        document.removeEventListener('drop', handleDrop)
        document.removeEventListener('pointerdown', beginPointerDragCandidate)
        window.removeEventListener('pointermove', handlePointerDragMove)
        window.removeEventListener('pointerup', handlePointerDragEnd)
        window.removeEventListener('pointercancel', cancelPointerDrag)
        clearDragState()
        resetCharacterProfileCropper()
        resetFolderImageCropper('new')
        resetFolderImageCropper('edit')
    }
}
