/// <reference types="@cloudflare/vitest-plugin/types" />

import {env, withEnv} from 'cloudflare:workers'
import {isHttpError, isRedirect} from '@sveltejs/kit'
import {render} from 'svelte/server'
import {describe, expect, it} from 'vitest'
import {seedAuthenticatedUser, seedCharacter, seedUser, useTestDatabase} from '../../../../../../backend/src/test/d1'
import {load} from './+page.server'
import Page from './+page.svelte'
import type {PageData} from './$types'

useTestDatabase()

const mediaBaseUrl = 'https://media.test'

const savedChart = {
    version: 1,
    height: {
        meters: 1.8288,
    },
    image: {
        key: 'height-key',
        contentType: 'image/png',
        naturalWidth: 320,
        naturalHeight: 640,
    },
    calibration: {
        headYPercent: 4.5,
        footYPercent: 118,
        footIsVirtual: true,
        nameTagXPercent: 52,
    },
}

function loadEditorPage(characterId: string, session?: string): Promise<PageData> {
    const cookies: Record<string, string> = {}
    if (session) cookies.myoc_session = session

    const event = {
        cookies: {get: (name: string) => cookies[name], set: () => {}},
        params: {characterId},
        request: new Request(`https://example.test/edit/${characterId}/height-chart`, {
            headers: session ? {cookie: `myoc_session=${session}`} : {},
        }),
        url: new URL(`/edit/${characterId}/height-chart`, 'https://example.test'),
    }

    return withEnv({...env, MEDIA_PUBLIC_BASE_URL: mediaBaseUrl}, () =>
        load(event as unknown as Parameters<typeof load>[0]),
    ) as Promise<PageData>
}

function renderPage(data: PageData) {
    return render(Page, {props: {data}})
}

function croppedFeetInputHtml(html: string): string {
    const inputStart = html.lastIndexOf('<input', html.indexOf('data-cropped-feet'))
    const inputEnd = html.indexOf('>', inputStart)
    return html.slice(inputStart, inputEnd)
}

describe('GET /edit/:characterId/height-chart', () => {
    it('redirects logged-out users to login', async () => {
        await expect(loadEditorPage('character-1')).rejects.toSatisfy((error: unknown) => {
            expect(isRedirect(error)).toBe(true)
            expect(error).toMatchObject({status: 302, location: '/login'})
            return true
        })
    })

    it('redirects to login when the database binding is unavailable', async () => {
        await seedAuthenticatedUser({id: 'editor-user', username: 'editor'}, 'editor-session')

        const event = {
            cookies: {get: (name: string) => (name === 'myoc_session' ? 'editor-session' : undefined), set: () => {}},
            params: {characterId: 'character-1'},
            request: new Request('https://example.test/edit/character-1/height-chart', {headers: {cookie: 'myoc_session=editor-session'}}),
            url: new URL('/edit/character-1/height-chart', 'https://example.test'),
        }

        await expect(withEnv({...env, DB: undefined}, () => load(event as unknown as Parameters<typeof load>[0]))).rejects.toSatisfy(
            (error: unknown) => {
                expect(isRedirect(error)).toBe(true)
                expect(error).toMatchObject({status: 302, location: '/login'})
                return true
            },
        )
    })

    it('returns not found for a character that does not exist', async () => {
        await seedAuthenticatedUser({id: 'editor-user', username: 'editor'}, 'editor-session')

        await expect(loadEditorPage('missing-character', 'editor-session')).rejects.toSatisfy((error: unknown) => {
            expect(isHttpError(error)).toBe(true)
            expect(error).toMatchObject({
                status: 404,
                body: {message: 'That character does not exist or you do not have access to edit it.'},
            })
            return true
        })
    })

    it("returns not found for another user's character", async () => {
        await seedAuthenticatedUser({id: 'editor-user', username: 'editor'}, 'editor-session')
        await seedUser({id: 'other-user', username: 'other'})
        await seedCharacter({id: 'other-character', userId: 'other-user'})

        await expect(loadEditorPage('other-character', 'editor-session')).rejects.toSatisfy((error: unknown) => {
            expect(isHttpError(error)).toBe(true)
            expect(error).toMatchObject({status: 404})
            return true
        })
    })

    it('loads saved chart data and builds the height chart image url', async () => {
        await seedAuthenticatedUser({id: 'editor-user', username: 'editor'}, 'editor-session')
        await seedCharacter({heightChartJson: JSON.stringify(savedChart), id: 'character-1', name: 'Raz "Lux"', userId: 'editor-user'})

        const data = await loadEditorPage('character-1', 'editor-session')

        expect(data.character).toEqual({
            heightChart: {
                calibration: {footIsVirtual: true, footYPercent: 118, headYPercent: 4.5, nameTagXPercent: 52},
                height: {meters: 1.8288},
                image: {
                    contentType: 'image/png',
                    key: 'height-key',
                    naturalHeight: 640,
                    naturalWidth: 320,
                    url: 'https://media.test/characters/editor-user/character-1/height-chart/height-key.png',
                },
                version: 1,
            },
            id: 'character-1',
            name: 'Raz "Lux"',
            userId: 'editor-user',
        })
        expect(data.csrfToken).toBeTruthy()
        expect(data.directUploadMaxBytes).toBe(25 * 1024 * 1024 - 131072)
        expect(data.uploadChunkSize).toBe(5 * 1024 * 1024)
        expect(data.maxImageFileBytes).toBe(200 * 1024 * 1024)
    })

    it('renders the editor shell with saved chart data', async () => {
        await seedAuthenticatedUser({id: 'editor-user', username: 'editor'}, 'editor-session')
        await seedCharacter({heightChartJson: JSON.stringify(savedChart), id: 'character-1', name: 'Raz "Lux"', userId: 'editor-user'})

        const {body, head} = renderPage(await loadEditorPage('character-1', 'editor-session'))

        expect(body).toContain('Height Chart Editor')
        expect(body).toContain('Raz "Lux"')
        expect(body).toContain('href="/edit/character-1"')
        expect(body).toContain('id="save-height-chart"')
        expect(body).toContain('id="height-chart-plot"')
        expect(body).toContain('data-cropped-feet')
        expect(croppedFeetInputHtml(body)).toContain('checked')
        expect(head).toContain('Raz "Lux" Height Chart | MyOC')
    })

    it('renders the editor without saved chart data', async () => {
        await seedAuthenticatedUser({id: 'editor-user', username: 'editor'}, 'editor-session')
        await seedCharacter({id: 'character-1', name: 'RAZETH', userId: 'editor-user'})

        const data = await loadEditorPage('character-1', 'editor-session')
        const {body} = renderPage(data)

        expect(data.character.heightChart).toBeNull()
        expect(body).toContain('No height data')
        expect(body).toContain('id="height-chart-calibration-frame"')
        expect(croppedFeetInputHtml(body)).not.toContain('checked')
    })

    it('treats invalid stored chart json as no chart data', async () => {
        await seedAuthenticatedUser({id: 'editor-user', username: 'editor'}, 'editor-session')
        await seedCharacter({heightChartJson: 'not-json', id: 'character-1', name: 'RAZETH', userId: 'editor-user'})

        const data = await loadEditorPage('character-1', 'editor-session')

        expect(data.character.heightChart).toBeNull()
    })
})
