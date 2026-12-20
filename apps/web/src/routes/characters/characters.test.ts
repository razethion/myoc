/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {isRedirect} from '@sveltejs/kit'
import {render} from 'svelte/server'
import {describe, expect, it} from 'vitest'
import {
    seedAuthenticatedUser,
    seedCharacter,
    seedFolder,
    seedMedia,
    seedPlacement,
    seedUser,
    useTestDatabase,
} from '../../../../backend/src/test/d1'
import {load} from './+page.server'
import Page from './+page.svelte'
import type {PageData} from './$types'

useTestDatabase()

type StudioPageData = PageData

const mediaBaseUrl = 'https://media.test'

function loadCharactersPage(session?: string): Promise<StudioPageData> {
    const cookies: Record<string, string> = {}
    if (session) cookies.myoc_session = session

    const event = {
        cookies: {get: (name: string) => cookies[name], set: () => {}},
        request: new Request('https://example.test/characters', {headers: session ? {cookie: `myoc_session=${session}`} : {}}),
        url: new URL('/characters', 'https://example.test'),
    }

    return withEnv({...env, MEDIA_PUBLIC_BASE_URL: mediaBaseUrl}, () =>
        load(event as unknown as Parameters<typeof load>[0]),
    ) as Promise<StudioPageData>
}

function renderPage(data: StudioPageData) {
    return render(Page, {props: {data: data as unknown as PageData}})
}

function expectPatternAllowsReportedCharacterNames(html: string, inputId: string): void {
    const idAttribute = `id="${inputId}"`
    const idIndex = html.indexOf(idAttribute)
    const inputEndIndex = idIndex >= 0 ? html.indexOf('>', idIndex) : -1
    const inputHtml = inputEndIndex >= 0 ? html.slice(idIndex, inputEndIndex) : ''
    const patternAttribute = 'pattern="'
    const patternStartIndex = inputHtml.indexOf(patternAttribute)
    const patternValueStartIndex = patternStartIndex >= 0 ? patternStartIndex + patternAttribute.length : -1
    const patternValueEndIndex = patternValueStartIndex >= 0 ? inputHtml.indexOf('"', patternValueStartIndex) : -1
    const rawPattern = patternValueEndIndex >= 0 ? inputHtml.slice(patternValueStartIndex, patternValueEndIndex) : ''

    expect(rawPattern).toBeTruthy()

    if (!rawPattern) {
        throw new Error(`Pattern attribute was not rendered for ${inputId}`)
    }

    const pattern = rawPattern.replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- This test intentionally compiles the rendered HTML pattern attribute to verify browser validation behavior.
    const regex = new RegExp(`^(?:${pattern})$`, 'v')

    for (const name of ["Annie O'Hara", 'Jean-Luc Picard', 'Agent 47', 'Sp.Ecial (Name)', 'Number "Two"']) {
        expect(regex.test(name), `${name} should satisfy the rendered pattern`).toBe(true)
    }

    expect(regex.test('   ')).toBe(false)
    expect(regex.test('~~~')).toBe(false)
}

describe('GET /characters', () => {
    it('redirects logged-out users to login', async () => {
        await expect(loadCharactersPage()).rejects.toSatisfy((error: unknown) => {
            expect(isRedirect(error)).toBe(true)
            expect(error).toMatchObject({status: 302, location: '/login'})
            return true
        })
    })

    it('redirects to login when the database binding is unavailable', async () => {
        await seedAuthenticatedUser({id: 'studio-user', username: 'studio'}, 'studio-session')

        const event = {
            cookies: {get: (name: string) => (name === 'myoc_session' ? 'studio-session' : undefined), set: () => {}},
            request: new Request('https://example.test/characters', {headers: {cookie: 'myoc_session=studio-session'}}),
            url: new URL('/characters', 'https://example.test'),
        }

        await expect(withEnv({...env, DB: undefined}, () => load(event as unknown as Parameters<typeof load>[0]))).rejects.toSatisfy(
            (error: unknown) => {
                expect(isRedirect(error)).toBe(true)
                expect(error).toMatchObject({status: 302, location: '/login'})
                return true
            },
        )
    })

    it('loads folders, characters, placements, and quota counts for the signed-in user', async () => {
        await seedAuthenticatedUser({id: 'studio-user', username: 'studio'}, 'studio-session')
        await seedFolder({id: 'folder-beta', name: 'Beta Folder', userId: 'studio-user'})
        await seedFolder({folderImageKey: 'folder-alpha-image', id: 'folder-alpha', name: 'Alpha Folder', userId: 'studio-user'})
        await seedFolder({id: 'folder-child', name: 'Child Folder', parentFolderId: 'folder-beta', userId: 'studio-user'})
        await seedCharacter({folderId: 'folder-alpha', id: 'character-alpha', name: 'Alpha', userId: 'studio-user'})
        await seedCharacter({id: 'character-zed', name: 'Zed', sortOrder: 1, userId: 'studio-user'})
        await seedPlacement({characterId: 'character-alpha', folderId: 'folder-alpha', userId: 'studio-user'})
        await seedMedia({characterId: 'character-alpha', id: 'media-sfw', nsfwImageKey: null, userId: 'studio-user'})
        await seedMedia({characterId: 'character-zed', id: 'media-both', nsfwImageKey: 'media-both-nsfw', userId: 'studio-user'})
        await seedUser({id: 'other-user', username: 'other'})
        await seedCharacter({id: 'other-character', userId: 'other-user'})
        await seedMedia({characterId: 'other-character', id: 'other-media', userId: 'other-user'})

        const data = await loadCharactersPage('studio-session')

        expect(data.folders).toEqual([
            expect.objectContaining({
                folderImageKey: 'folder-alpha-image',
                folderImageUrl: 'https://media.test/characters/studio-user/folders/folder-alpha/image/folder-alpha-image.webp',
                id: 'folder-alpha',
                name: 'Alpha Folder',
                parentFolderId: null,
            }),
            expect.objectContaining({
                folderImageKey: null,
                folderImageUrl: null,
                id: 'folder-beta',
                name: 'Beta Folder',
                parentFolderId: null,
            }),
            expect.objectContaining({id: 'folder-child', name: 'Child Folder', parentFolderId: 'folder-beta'}),
        ])
        expect(data.characters).toEqual([
            expect.objectContaining({
                folderId: 'folder-alpha',
                id: 'character-alpha',
                name: 'Alpha',
                profileImageUrl: 'https://media.test/characters/studio-user/character-alpha/profile/character-alpha-profile.webp',
            }),
            expect.objectContaining({id: 'character-zed', name: 'Zed'}),
        ])
        expect(data.placements).toEqual([{characterId: 'character-alpha', folderId: 'folder-alpha', sortOrder: 0}])
        expect(data.uploadedImageCount).toBe(3)
        expect(typeof data.csrfToken).toBe('string')
        expect(data.csrfToken.length).toBeGreaterThan(0)
    })

    it('loads empty studio data for a new account', async () => {
        await seedAuthenticatedUser({id: 'fresh-user', username: 'fresh'}, 'fresh-session')

        const data = await loadCharactersPage('fresh-session')

        expect(data).toMatchObject({
            characters: [],
            folders: [],
            placements: [],
            uploadedImageCount: 0,
        })
    })

    it('orders characters with tied sort orders the way the browser did', async () => {
        await seedAuthenticatedUser({id: 'tie-user', username: 'tie'}, 'tie-session')
        await seedCharacter({id: 'char-upper', name: 'Zara', userId: 'tie-user'})
        await seedCharacter({id: 'char-lower', name: 'aria', userId: 'tie-user'})

        const data = await loadCharactersPage('tie-session')

        expect(data.characters.map((character) => character.name)).toEqual(['aria', 'Zara'])
    })
})

describe('GET /characters rendered page', () => {
    it('renders the studio shell with counts, quota, and the upload center', async () => {
        await seedAuthenticatedUser({id: 'studio-user', username: 'studio'}, 'studio-session')
        await seedFolder({id: 'folder-alpha', name: 'Alpha Folder', userId: 'studio-user'})
        await seedCharacter({id: 'character-alpha', name: 'Alpha', userId: 'studio-user'})
        await seedCharacter({id: 'character-zed', name: 'Zed', sortOrder: 1, userId: 'studio-user'})
        for (let index = 0; index < 12; index += 1) {
            await seedMedia({characterId: 'character-alpha', id: `media-${index}`, userId: 'studio-user'})
        }

        const data = await loadCharactersPage('studio-session')
        const {head, body} = renderPage(data)

        expect(head).toMatch(/<title>Character Management \| MyOC<\/title>/)
        expect(body).toContain('Character Studio.')
        expect(body).toContain('data-upload-center')
        expect(body).toContain('Images Uploaded')
        expect(body).toContain('12 images')
        expect(body).toContain('2 characters')
        expect(body).toContain('1 folder')
        expect(body).not.toContain('No folders yet.')
        expectPatternAllowsReportedCharacterNames(body, 'new-character-name')
    })

    it('renders the empty folder placeholder for a new account', async () => {
        await seedAuthenticatedUser({id: 'fresh-user', username: 'fresh'}, 'fresh-session')

        const data = await loadCharactersPage('fresh-session')
        const {body} = renderPage(data)

        expect(body).toContain('No folders yet.')
        expect(body).toContain('0 characters')
        expect(body).toContain('0 images')
    })
})
