/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {profileSocialImageAlt, profileSocialImageUrl} from '@myoc/server/pageMeta'
import {isRedirect} from '@sveltejs/kit'
import {render} from 'svelte/server'
import {describe, expect, it} from 'vitest'
import {seedAuthenticatedUser, seedCharacter, seedFolder, seedMedia, seedUser, useTestDatabase} from '../../../../backend/src/test/d1'
import CharacterGallery from '../../lib/profile/CharacterGallery.svelte'
import ProfileOverview from '../../lib/profile/ProfileOverview.svelte'
import type {ProfileCharacterData, ProfileOverviewData} from '../../lib/server/profileData'
import {load as profileRedirectLoad} from '../profile/[username]/+page.server'
import {load as profilePathRedirectLoad} from '../profile/[username]/[...path]/+page.server'
import {load as usersRedirectLoad} from '../users/[username]/+page.server'
import {load as pathLoad} from './[username]/[...path]/+page.server'

useTestDatabase()

const mediaBaseUrl = 'https://media.test'

function fakeCache() {
    const entries = new Map<string, string>()

    return {
        get: async (key: string, type: string) => {
            const value = entries.get(key)
            return value === undefined ? null : type === 'json' ? JSON.parse(value) : value
        },
        put: async (key: string, value: string) => {
            entries.set(key, value)
        },
    }
}

function loadWith<E>(
    load: (event: E) => unknown,
    path: string,
    params: {path?: string; username: string},
    session?: string,
): Promise<Record<string, unknown>> {
    const url = new URL(path, 'https://example.test')
    const cookies: Record<string, string> = {}
    if (session) cookies.myoc_session = session

    const event = {
        cookies: {get: (name: string) => cookies[name], set: () => {}},
        params,
        request: new Request(url, {headers: session ? {cookie: `myoc_session=${session}`} : {}}),
        url,
    }

    return withEnv({...env, CACHE: fakeCache(), MEDIA_PUBLIC_BASE_URL: mediaBaseUrl}, () => load(event as never)) as Promise<
        Record<string, unknown>
    >
}

function loadOverview(path: string, username: string, session?: string): Promise<Record<string, unknown>> {
    return loadWith(pathLoad, path, {username}, session)
}

function loadPath(path: string, username: string, restPath: string, session?: string): Promise<Record<string, unknown>> {
    return loadWith(pathLoad, path, {path: restPath, username}, session)
}

async function seedDemoProfile(): Promise<void> {
    await seedUser({bio: 'Original character artist', id: 'profile-user', username: 'demo'})
}

describe('GET /u/:username overview', () => {
    it('renders the profile overview with canonical metadata', async () => {
        await seedDemoProfile()
        await seedCharacter({id: 'char-razeth', name: 'RAZETH', profileImageKey: 'razeth-profile', userId: 'profile-user'})

        const data = (await loadOverview('/u/demo', 'demo')) as Record<string, unknown>

        expect(data.view).toBe('overview')
        expect(data.pageTitle).toBe('demo | MyOC')
        expect(data.description).toBe('Original character artist')
        expect(data.signedIn).toBe(false)
        expect(data.canEdit).toBe(false)
        expect(data.profileUser).toEqual({bio: 'Original character artist', id: 'profile-user', profilePhotoKey: null, username: 'demo'})
        expect(data.characters).toEqual([expect.objectContaining({id: 'char-razeth', name: 'RAZETH', profileImageKey: 'razeth-profile'})])
        expect(data.structuredData).toEqual({
            '@context': 'https://schema.org',
            '@type': 'ProfilePage',
            name: 'demo | MyOC',
            url: 'https://example.test/u/demo',
            description: 'Original character artist',
            image: 'https://example.test/assets/myocbanner.webp',
            mainEntity: {
                '@type': 'Person',
                name: 'demo',
                url: 'https://example.test/u/demo',
            },
        })
    })

    it('renders the profile overview with the canonical link in response HTML', async () => {
        await seedDemoProfile()
        await seedFolder({id: 'folder-featured', name: 'Featured', userId: 'profile-user'})
        await seedCharacter({id: 'char-razeth', name: 'RAZETH', profileImageKey: 'razeth-profile', userId: 'profile-user'})

        const data = (await loadOverview('/u/demo', 'demo')) as unknown as ProfileOverviewData
        const {head, body} = render(ProfileOverview, {props: {data}})

        expect(body).toContain('DEMO')
        expect(body).toContain('Original character artist')
        expect(body).toContain('Featured')
        expect(body).toContain('RAZETH')
        expect(head).toMatch(/<title>demo \| MyOC<\/title>/)
        expect(head).toMatch(/<link(?=[^>]*rel="canonical")(?=[^>]*href="https:\/\/example\.test\/u\/demo")[^>]*>/)
        expect(head).toContain('"@type":"ProfilePage"')
    })

    it('uses the uploaded profile photo in social metadata and structured data', async () => {
        await seedUser({bio: 'Original character artist', id: 'profile-user', profilePhotoKey: 'photo', username: 'demo'})

        const data = await loadOverview('/u/demo', 'demo')

        expect(data.profileImageUrl).toBe('https://media.test/users/profile-user/profile/photo.webp')
        expect(data.structuredData).toEqual(
            expect.objectContaining({
                image: 'https://media.test/users/profile-user/profile/photo.webp',
                mainEntity: expect.objectContaining({image: 'https://media.test/users/profile-user/profile/photo.webp'}),
            }),
        )
    })

    it('keeps a hostile profile bio inside structured data', async () => {
        const attack = '</script><script data-json-ld-xss>globalThis.jsonLdXss = true</script>'
        await seedUser({bio: attack, id: 'profile-user', username: 'demo'})

        const data = (await loadOverview('/u/demo', 'demo')) as unknown as ProfileOverviewData
        const {head, body} = render(ProfileOverview, {props: {data}})
        const html = head + body

        expect(html).not.toContain('<script data-json-ld-xss>')
        expect(html).toContain('\\u003c/script\\u003e\\u003cscript data-json-ld-xss\\u003e')
    })

    it('marks the profile as editable for the signed-in owner', async () => {
        await seedAuthenticatedUser({id: 'profile-user', username: 'demo'}, 'session-token')

        const data = (await loadOverview('/u/demo', 'demo', 'session-token')) as Record<string, unknown>

        expect(data.signedIn).toBe(true)
        expect(data.canEdit).toBe(true)
        expect(data.showSettingsLink).toBe(true)
    })

    it('lists folders and their canonical folder urls', async () => {
        await seedDemoProfile()
        await seedFolder({id: 'folder-main', name: 'Main Characters', userId: 'profile-user'})
        await seedFolder({id: 'folder-nested', name: 'Nested Folder', parentFolderId: 'folder-main', userId: 'profile-user'})

        const data = (await loadPath('/u/demo/Main%20Characters', 'demo', 'Main%20Characters')) as Record<string, unknown>

        expect(data.view).toBe('overview')
        expect(data.currentFolder).toEqual(expect.objectContaining({id: 'folder-main', name: 'Main Characters', parentFolderId: null}))
        expect(data.folderPath).toHaveLength(1)
        expect(data.folderUrlFor).toEqual(['/u/demo/Main%20Characters'])
        expect(data.pageTitle).toBe('Main Characters | demo | MyOC')
        expect(data.structuredData).toEqual(expect.objectContaining({url: 'https://example.test/u/demo/Main%20Characters'}))
        expect(data.folders).toEqual([
            expect.objectContaining({id: 'folder-main', name: 'Main Characters'}),
            expect.objectContaining({id: 'folder-nested', name: 'Nested Folder', parentFolderId: 'folder-main'}),
        ])
    })

    it('keeps a folder accessible when a character uses the same name', async () => {
        await seedDemoProfile()
        await seedFolder({id: 'folder-same', name: 'Same Name', userId: 'profile-user'})
        await seedCharacter({id: 'char-same', name: 'Same Name', profileImageKey: 'same-profile', userId: 'profile-user'})

        const characterData = (await loadPath('/u/demo/Same%20Name', 'demo', 'Same%20Name')) as Record<string, unknown>
        expect(characterData.view).toBe('character')

        const folderData = (await loadPath('/u/demo/~folder/Same%20Name', 'demo', '~folder/Same%20Name')) as Record<string, unknown>
        expect(folderData.view).toBe('overview')
        expect(folderData.currentFolder).toEqual(expect.objectContaining({id: 'folder-same', name: 'Same Name'}))
        expect(folderData.folderUrlFor).toEqual(['/u/demo/~folder/Same%20Name'])
        expect(folderData.structuredData).toEqual(expect.objectContaining({url: 'https://example.test/u/demo/~folder/Same%20Name'}))

        const rootData = (await loadOverview('/u/demo', 'demo')) as unknown as ProfileOverviewData
        const root = render(ProfileOverview, {props: {data: rootData}})
        expect(root.body).toContain('href="/u/demo/~folder/Same%20Name"')
        expect(root.body).toContain('href="/u/demo/Same%20Name"')
    })

    it('returns 404 for an empty explicit folder path', async () => {
        await seedDemoProfile()

        await expect(loadPath('/u/demo/~folder', 'demo', '~folder')).rejects.toMatchObject({status: 404})
    })

    it('returns 404 when the profile username does not exist', async () => {
        await expect(loadOverview('/u/missing', 'missing')).rejects.toMatchObject({status: 404})
    })

    it('returns 404 when a folder path does not exist', async () => {
        await seedDemoProfile()

        await expect(loadPath('/u/demo/Missing%20Folder', 'demo', 'Missing%20Folder')).rejects.toMatchObject({status: 404})
    })
})

describe('GET /u/:username/:path character pages', () => {
    it('renders a character gallery with structured data', async () => {
        await seedDemoProfile()
        await seedCharacter({
            description: 'A friendly dragon',
            id: 'char-razeth',
            name: 'RAZETH',
            profileImageKey: 'razeth-profile',
            userId: 'profile-user',
        })
        await seedMedia({characterId: 'char-razeth', id: 'media-1', sfwImageKey: 'media-1-sfw', userId: 'profile-user'})

        const data = (await loadPath('/u/demo/RAZETH', 'demo', 'RAZETH')) as Record<string, unknown>

        expect(data.view).toBe('character')
        expect(data.pageTitle).toBe('RAZETH | MyOC')
        expect(data.description).toBe('A friendly dragon')
        expect(data.allowNsfwToggle).toBe(false)
        expect(data.displayNsfwMedia).toBe(false)
        expect(data.media).toHaveLength(1)
        expect(data.galleryTabs).toEqual([
            {
                id: expect.any(String),
                name: 'default',
                rows: [{forceFullWidth: false, id: expect.any(String), mediaIds: ['media-1']}],
            },
        ])
        expect(data.characterThumbnailUrl).toBe('https://media.test/characters/profile-user/char-razeth/profile/razeth-profile.webp')
        expect(data.structuredData).toEqual({
            '@context': 'https://schema.org',
            '@type': 'CreativeWork',
            name: 'RAZETH',
            url: 'https://example.test/u/demo/RAZETH',
            description: 'A friendly dragon',
            image: 'https://media.test/characters/profile-user/char-razeth/profile/razeth-profile.webp',
            creator: {
                '@type': 'Person',
                name: 'demo',
                url: 'https://example.test/u/demo',
            },
        })
    })

    it('redirects profile URLs to the stored username casing and keeps the query', async () => {
        await seedDemoProfile()

        let redirected: {location: string; status: number} | null = null
        try {
            await loadOverview('/u/DEMO?tab=characters', 'DEMO')
        } catch (error) {
            if (isRedirect(error)) redirected = {location: error.location, status: error.status}
            else throw error
        }

        expect(redirected).toEqual({location: '/u/demo?tab=characters', status: 301})
    })

    it('redirects character URLs to the stored casing and keeps the query', async () => {
        await seedDemoProfile()
        await seedCharacter({id: 'char-razeth', name: 'RAZETH', userId: 'profile-user'})

        let redirected: {location: string; status: number} | null = null
        try {
            await loadPath('/u/DEMO/razeth?view=gallery', 'DEMO', 'razeth')
        } catch (error) {
            if (isRedirect(error)) redirected = {location: error.location, status: error.status}
            else throw error
        }

        expect(redirected).toEqual({location: '/u/demo/RAZETH?view=gallery', status: 301})
    })

    it('enables the NSFW toggle when the character has NSFW media', async () => {
        await seedDemoProfile()
        await seedCharacter({id: 'char-razeth', name: 'RAZETH', userId: 'profile-user'})
        await seedMedia({
            characterId: 'char-razeth',
            id: 'media-nsfw',
            nsfwImageKey: 'media-nsfw-nsfw',
            sfwImageKey: null,
            userId: 'profile-user',
        })

        const data = (await loadPath('/u/demo/RAZETH', 'demo', 'RAZETH')) as Record<string, unknown>

        expect(data.allowNsfwToggle).toBe(true)
        expect(data.displayNsfwMedia).toBe(false)
    })

    it('falls back to image/png when stored media content types are missing', async () => {
        await seedDemoProfile()
        await seedCharacter({id: 'char-razeth', name: 'RAZETH', userId: 'profile-user'})
        await seedMedia({
            characterId: 'char-razeth',
            id: 'media-both',
            nsfwContentType: null,
            nsfwImageKey: 'both-nsfw',
            sfwContentType: null,
            sfwImageKey: 'both-sfw',
            userId: 'profile-user',
        })
        await seedMedia({
            characterId: 'char-razeth',
            id: 'media-nsfw-only',
            nsfwContentType: null,
            nsfwImageKey: 'nsfw-only',
            sfwContentType: null,
            sfwImageKey: null,
            userId: 'profile-user',
        })
        await seedMedia({
            characterId: 'char-razeth',
            id: 'media-sfw-only',
            nsfwContentType: null,
            nsfwImageKey: null,
            sfwContentType: null,
            sfwImageKey: 'sfw-only',
            userId: 'profile-user',
        })

        const data = await loadPath('/u/demo/RAZETH', 'demo', 'RAZETH')
        const media = data.media as Array<Record<string, unknown>>
        const byId = new Map(media.map((item) => [item.id, item]))

        expect(byId.get('media-both')).toEqual(expect.objectContaining({nsfwContentType: 'image/png', sfwContentType: 'image/png'}))
        expect(byId.get('media-nsfw-only')).toEqual(expect.objectContaining({nsfwContentType: 'image/png', sfwContentType: null}))
        expect(byId.get('media-sfw-only')).toEqual(expect.objectContaining({nsfwContentType: null, sfwContentType: 'image/png'}))
    })

    it('shows NSFW media for a signed-in user who enabled the preference', async () => {
        await seedAuthenticatedUser({displayNsfwMedia: true, id: 'profile-user', username: 'demo'}, 'session-token')
        await seedCharacter({id: 'char-razeth', name: 'RAZETH', userId: 'profile-user'})
        await seedMedia({
            characterId: 'char-razeth',
            id: 'media-nsfw',
            nsfwImageKey: 'media-nsfw-nsfw',
            sfwImageKey: null,
            userId: 'profile-user',
        })

        const data = (await loadPath('/u/demo/RAZETH', 'demo', 'RAZETH', 'session-token')) as Record<string, unknown>

        expect(data.signedIn).toBe(true)
        expect(data.displayNsfwMedia).toBe(true)
        expect(data.canEdit).toBe(true)
    })
})

describe('character gallery owner controls', () => {
    it('shows the edit gear only for the signed-in character owner', async () => {
        await seedAuthenticatedUser({id: 'profile-user', username: 'demo'}, 'session-token')
        await seedCharacter({description: 'A friendly dragon', id: 'char-razeth', name: 'RAZETH', userId: 'profile-user'})
        await seedMedia({characterId: 'char-razeth', id: 'media-1', sfwImageKey: 'media-1-sfw', userId: 'profile-user'})

        const ownerData = (await loadPath('/u/demo/RAZETH', 'demo', 'RAZETH', 'session-token')) as unknown as ProfileCharacterData
        const owner = render(CharacterGallery, {props: {data: ownerData}})

        expect(ownerData.canEdit).toBe(true)
        expect(owner.body).toContain('href="/edit/char-razeth"')
        expect(owner.body).toContain('aria-label="Content settings"')
        expect(owner.body).toContain('data-sveltekit-reload')
        expect(owner.body).toContain('A friendly dragon')
        expect(owner.body).toContain('gallery-image')

        const guestData = (await loadPath('/u/demo/RAZETH', 'demo', 'RAZETH')) as unknown as ProfileCharacterData
        const guest = render(CharacterGallery, {props: {data: guestData}})

        expect(guestData.canEdit).toBe(false)
        expect(guest.body).not.toContain('/edit/char-razeth')
        expect(guest.body).not.toContain('aria-label="Content settings"')
    })
})

describe('legacy profile redirects', () => {
    it('redirects /users/:username to /u/:username', async () => {
        let redirected: {location: string; status: number} | null = null
        try {
            await loadWith(usersRedirectLoad, '/users/demo', {
                username: 'demo',
            })
        } catch (error) {
            if (isRedirect(error)) redirected = {location: error.location, status: error.status}
            else throw error
        }

        expect(redirected).toEqual({location: '/u/demo', status: 301})
    })

    it('redirects /profile/:username to /u/:username', async () => {
        let redirected: {location: string; status: number} | null = null
        try {
            await loadWith(profileRedirectLoad, '/profile/demo', {
                username: 'demo',
            })
        } catch (error) {
            if (isRedirect(error)) redirected = {location: error.location, status: error.status}
            else throw error
        }

        expect(redirected).toEqual({location: '/u/demo', status: 301})
    })

    it('redirects nested /profile/:username/* paths to /u/:username/*', async () => {
        let redirected: {location: string; status: number} | null = null
        try {
            await loadWith(profilePathRedirectLoad, '/profile/demo/Main%20Characters/RAZETH', {
                path: 'Main%20Characters/RAZETH',
                username: 'demo',
            })
        } catch (error) {
            if (isRedirect(error)) redirected = {location: error.location, status: error.status}
            else throw error
        }

        expect(redirected).toEqual({location: '/u/demo/Main%20Characters/RAZETH', status: 301})
    })

    it('redirects an empty legacy profile suffix to /u/:username', async () => {
        let redirected: {location: string; status: number} | null = null
        try {
            await loadWith(profilePathRedirectLoad, '/profile/demo', {username: 'demo'})
        } catch (error) {
            if (isRedirect(error)) redirected = {location: error.location, status: error.status}
            else throw error
        }

        expect(redirected).toEqual({location: '/u/demo', status: 301})
    })
})

describe('profile overview rendering', () => {
    const baseData: ProfileOverviewData = {
        canEdit: false,
        characters: [],
        currentFolder: null,
        description: 'Profile description',
        folders: [],
        folderPath: [],
        folderUrlFor: [],
        guestInitial: 'D',
        mediaBaseUrl,
        pageTitle: 'demo | MyOC',
        placements: [],
        profileImageUrl: 'https://media.test/users/profile-user/profile/photo.webp',
        profileUser: {bio: '', id: 'profile-user', profilePhotoKey: 'photo', username: 'demo'},
        showSettingsLink: false,
        signedIn: false,
        siteUrl: 'https://example.test',
        socialLinks: [],
        structuredData: {'@type': 'ProfilePage'},
        view: 'overview',
    }

    it('renders social links, breadcrumbs, child folders, and placed characters', () => {
        const parentFolder = {
            folderImageKey: 'parent-cover',
            folderImageUrl: null,
            id: 'folder-parent',
            name: 'Main',
            parentFolderId: null,
            sortOrder: 0,
        }
        const currentFolder = {
            folderImageKey: null,
            folderImageUrl: null,
            id: 'folder-current',
            name: 'Nested',
            parentFolderId: 'folder-parent',
            sortOrder: 0,
        }
        const folders = [
            parentFolder,
            currentFolder,
            {
                folderImageKey: null,
                folderImageUrl: null,
                id: 'folder-plain',
                name: 'Plain Child',
                parentFolderId: 'folder-current',
                sortOrder: 0,
            },
            {
                folderImageKey: 'child-cover',
                folderImageUrl: null,
                id: 'folder-covered',
                name: 'Covered Child',
                parentFolderId: 'folder-current',
                sortOrder: 1,
            },
        ]
        const characters = [
            {
                folderId: 'folder-current',
                id: 'char-two',
                name: 'Second Character',
                profileImageKey: 'second-profile',
                profileImageUrl: '',
                sortOrder: 0,
            },
            {
                folderId: 'folder-current',
                id: 'char-one',
                name: 'First Character',
                profileImageKey: 'first-profile',
                profileImageUrl: '',
                sortOrder: 0,
            },
        ]
        const data: ProfileOverviewData = {
            ...baseData,
            canEdit: true,
            characters,
            currentFolder,
            folderPath: [parentFolder, currentFolder],
            folderUrlFor: ['/u/demo/Main', '/u/demo/Main/Nested'],
            folders,
            placements: [
                {characterId: 'char-two', folderId: 'folder-current', sortOrder: 1},
                {characterId: 'char-one', folderId: 'folder-current', sortOrder: 0},
                {characterId: 'missing-character', folderId: 'folder-current', sortOrder: 2},
            ],
            showSettingsLink: true,
            socialLinks: [
                {label: null, platform: 'twitter', url: 'https://twitter.test'},
                {label: null, platform: 'telegram', url: 'https://telegram.test'},
                {label: null, platform: 'discord', url: 'https://discord.test'},
                {label: null, platform: 'instagram', url: 'https://instagram.test'},
                {label: null, platform: 'furaffinity', url: 'https://furaffinity.test'},
                {label: null, platform: 'bluesky', url: 'https://bluesky.test'},
                {label: 'Portfolio', platform: 'custom', url: 'https://portfolio.test'},
                {label: null, platform: 'custom', url: 'https://custom.test'},
                {label: null, platform: 'mastodon', url: 'https://mastodon.test'},
                {label: null, platform: 'bluesky', url: ''},
            ],
        }

        const {head, body} = render(ProfileOverview, {props: {data}})

        expect(head).toContain('content="512" property="og:image:width"')
        expect(head).toContain('content="summary" name="twitter:card"')
        expect(body).toContain('href="/settings"')
        expect(body).toContain('href="/u/demo/Main"')
        expect(body).toContain('>Nested</span>')
        expect(body).toContain('href="/u/demo/Main/Nested/Plain%20Child"')
        expect(body).toContain('href="/u/demo/Main/Nested/Covered%20Child"')
        expect(body).toContain('/folders/folder-covered/image/child-cover.webp')
        expect(body).not.toContain('/folders/folder-plain/image/')
        expect(body).toContain('aria-label="View First Character"')
        expect(body).not.toContain('missing-character')
        expect(body).toContain('href="https://twitter.test"')
        expect(body).toContain('href="https://mastodon.test"')
        expect(body).toContain('Custom link')
        expect(body).not.toContain('href=""')

        const firstCharacterIndex = body.indexOf('First Character')
        const secondCharacterIndex = body.indexOf('Second Character')
        expect(firstCharacterIndex).toBeGreaterThan(-1)
        expect(firstCharacterIndex).toBeLessThan(secondCharacterIndex)
    })

    it.each([true, false])('renders the empty character state for canEdit=%s', (canEdit) => {
        const folder = {
            folderImageKey: null,
            folderImageUrl: null,
            id: 'folder-main',
            name: 'Main',
            parentFolderId: null,
            sortOrder: 0,
        }
        const data: ProfileOverviewData = {
            ...baseData,
            canEdit,
            currentFolder: folder,
            folderPath: [folder],
            folderUrlFor: ['/u/demo/Main'],
            folders: [
                folder,
                {
                    folderImageKey: null,
                    folderImageUrl: null,
                    id: 'folder-child',
                    name: 'Child',
                    parentFolderId: 'folder-main',
                    sortOrder: 0,
                },
            ],
            showSettingsLink: canEdit,
        }

        const {body} = render(ProfileOverview, {props: {data}})

        expect(body).toContain(canEdit ? 'Create a character to start filling out this page.' : 'No characters have been added here yet.')
        expect(body).toContain('Child')
    })
})

describe('profile social image helpers', () => {
    it('uses the uploaded profile photo for social previews', () => {
        const data = {
            profileImageUrl: 'https://media.test/users/profile-user/profile/photo.png',
            profileUser: {bio: '', id: 'profile-user', profilePhotoKey: 'photo.png', username: 'demo'},
            siteUrl: 'https://example.test',
        } as ProfileOverviewData

        expect(profileSocialImageUrl(data)).toBe('https://media.test/users/profile-user/profile/photo.png')
        expect(profileSocialImageAlt(data)).toBe('demo profile photo')
    })

    it('falls back to the site banner when the profile has no photo', () => {
        const data = {
            profileImageUrl: '',
            profileUser: {bio: '', id: 'profile-user', profilePhotoKey: null, username: 'demo'},
            siteUrl: 'https://example.test',
        } as ProfileOverviewData

        expect(profileSocialImageUrl(data)).toBe('https://example.test/assets/myocbanner.webp')
        expect(profileSocialImageAlt(data)).toBe('MyOC original-character gallery')
    })
})

describe('profile database availability', () => {
    it('reports the profile service as unavailable without a database binding', async () => {
        const url = new URL('/u/demo', 'https://example.test')
        const event = {
            cookies: {get: () => undefined, set: () => {}},
            params: {username: 'demo'},
            request: new Request(url),
            url,
        }

        await expect(
            withEnv({...env, CACHE: fakeCache(), DB: undefined, MEDIA_PUBLIC_BASE_URL: mediaBaseUrl}, () =>
                (pathLoad as unknown as (e: unknown) => unknown)(event),
            ),
        ).rejects.toMatchObject({status: 503})
    })
})

describe('stored gallery tabs', () => {
    it('keeps stored empty rows with the full-width flag cleared', async () => {
        const db = useTestDatabase()
        await seedDemoProfile()
        await seedCharacter({id: 'char-razeth', name: 'RAZETH', userId: 'profile-user'})
        await db
            .prepare('INSERT INTO character_gallery_tabs (id, user_id, character_id, name, sort_order) VALUES (?, ?, ?, ?, ?)')
            .bind('tab-1', 'profile-user', 'char-razeth', 'default', 0)
            .run()
        await db
            .prepare(
                'INSERT INTO character_gallery_rows (id, user_id, character_id, tab_id, sort_order, force_full_width) VALUES (?, ?, ?, ?, ?, ?)',
            )
            .bind('row-empty', 'profile-user', 'char-razeth', 'tab-1', 0, 1)
            .run()

        const data = (await loadPath('/u/demo/RAZETH', 'demo', 'RAZETH')) as Record<string, unknown>

        expect(data.galleryTabs).toEqual([
            {
                id: 'tab-1',
                name: 'default',
                rows: [{forceFullWidth: false, id: 'row-empty', mediaIds: []}],
            },
        ])
    })

    it('keeps tabs without rows and splits oversized rows', async () => {
        const db = useTestDatabase()
        await seedDemoProfile()
        await seedCharacter({id: 'char-razeth', name: 'RAZETH', userId: 'profile-user'})
        await db
            .prepare('INSERT INTO character_gallery_tabs (id, user_id, character_id, name, sort_order) VALUES (?, ?, ?, ?, ?)')
            .bind('tab-empty', 'profile-user', 'char-razeth', 'empty', 0)
            .run()
        await db
            .prepare('INSERT INTO character_gallery_tabs (id, user_id, character_id, name, sort_order) VALUES (?, ?, ?, ?, ?)')
            .bind('tab-main', 'profile-user', 'char-razeth', 'main', 1)
            .run()
        for (let index = 0; index < 7; index += 1) {
            await seedMedia({
                characterId: 'char-razeth',
                id: `media-${index}`,
                sfwImageKey: `media-${index}-sfw`,
                userId: 'profile-user',
            })
        }
        await db
            .prepare(
                'INSERT INTO character_gallery_rows (id, user_id, character_id, tab_id, sort_order, force_full_width) VALUES (?, ?, ?, ?, ?, ?)',
            )
            .bind('row-big', 'profile-user', 'char-razeth', 'tab-main', 0, 0)
            .run()
        for (let index = 0; index < 7; index += 1) {
            await db
                .prepare('INSERT INTO character_gallery_row_media (row_id, media_id, sort_order) VALUES (?, ?, ?)')
                .bind('row-big', `media-${index}`, index)
                .run()
        }

        const data = await loadPath('/u/demo/RAZETH', 'demo', 'RAZETH')
        const galleryTabs = data.galleryTabs as Array<{
            id: string
            name: string
            rows: Array<{id: string; mediaIds: string[]; forceFullWidth: boolean}>
        }>

        expect(galleryTabs).toEqual([
            {id: 'tab-empty', name: 'empty', rows: []},
            {
                id: 'tab-main',
                name: 'main',
                rows: [
                    {
                        forceFullWidth: false,
                        id: 'row-big',
                        mediaIds: ['media-0', 'media-1', 'media-2', 'media-3', 'media-4'],
                    },
                    {
                        forceFullWidth: false,
                        id: expect.any(String),
                        mediaIds: ['media-5', 'media-6'],
                    },
                ],
            },
        ])
    })
})
