import {handleDeleteCharacter, handleUpdateCharacter} from '@myoc/server/api/characters'
import {handleApi} from '../../../../lib/server/apiRoute'
import type {RequestHandler} from './$types'

export const PATCH: RequestHandler = handleApi(handleUpdateCharacter)
export const DELETE: RequestHandler = handleApi(handleDeleteCharacter)
