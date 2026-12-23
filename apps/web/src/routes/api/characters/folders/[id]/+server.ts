import {handleDeleteFolder, handleUpdateFolder} from '@myoc/server/api/characters'
import {handleApi} from '../../../../../lib/server/apiRoute'
import type {RequestHandler} from './$types'

export const PATCH: RequestHandler = handleApi(handleUpdateFolder)
export const DELETE: RequestHandler = handleApi(handleDeleteFolder)
