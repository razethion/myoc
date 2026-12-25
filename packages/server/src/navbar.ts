import type {NavbarData} from '@myoc/contracts/navbar'
import {fallbackAvatarDataUrl} from './avatar'
import {profilePhotoUrl} from './media/url'
import {APP_VERSION, RELEASE_NOTES} from './releases'
import {type CurrentUser, canModerateImages} from './session'

const currentRelease = RELEASE_NOTES.find((release) => release.version === APP_VERSION)

export function createNavbarData(currentUser: CurrentUser | null, mediaBaseUrl: string): NavbarData {
    return {
        viewer: currentUser
            ? {
                  username: currentUser.username,
                  profileUrl: `/u/${encodeURIComponent(currentUser.username)}`,
                  avatarUrl: currentUser.profilePhotoKey
                      ? profilePhotoUrl(mediaBaseUrl, currentUser.id, currentUser.profilePhotoKey)
                      : fallbackAvatarDataUrl(currentUser.username, 'R'),
                  csrfToken: currentUser.csrfToken,
                  canModerateImages: canModerateImages(currentUser),
              }
            : null,
        appVersion: APP_VERSION,
        showVersionNotification: Boolean(currentUser && currentUser.lastSeenVersion !== APP_VERSION),
        importantRelease: Boolean(currentRelease?.important),
    }
}
