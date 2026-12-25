import type {CharacterStudioCharacter, CharacterStudioFolder, CharacterStudioPlacement} from '@myoc/server/characterStudioData'

export function initCharacterStudio(options: {
    folders: CharacterStudioFolder[]
    characters: CharacterStudioCharacter[]
    placements: CharacterStudioPlacement[]
    csrfToken: string
    initialSelectedFolderId: string | null
}): () => void
