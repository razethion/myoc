/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {profileSocialImageAlt, profileSocialImageUrl} from '@myoc/server/pageMeta'
import {isRedirect} from '@sveltejs/kit'
import {describe, expect, it} from 'vitest'
import {seedAuthenticatedUser, seedCharacter, seedFolder, seedMedia, seedUser, useTestDatabase} from '../../../../backend/src/test/d1'
import type {ProfileOverviewData} from '../../lib/server/profileData'
import {load as profileRedirectLoad} from '../profile/[username]/+page.server'
import {load as usersRedirectLoad} from '../users/[username]/+page.server'
import {load as overviewLoad} from './[username]/+page.server'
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
    return loadWith(overviewLoad, path, {username}, session)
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
                (overviewLoad as unknown as (e: unknown) => unknown)(event),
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
})
