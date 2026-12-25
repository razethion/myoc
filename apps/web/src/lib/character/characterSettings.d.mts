import type {CharacterSettingsData} from '@myoc/server/characterStudioData'

export function initCharacterSettings(options: {
    character: CharacterSettingsData['character']
    media: CharacterSettingsData['media']
    galleryTabs: CharacterSettingsData['galleryTabs']
    csrfToken: string
    characterProfileBaseUrl: string
}): () => void
