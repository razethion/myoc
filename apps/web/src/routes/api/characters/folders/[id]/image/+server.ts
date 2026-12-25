import {handleDeleteFolderImage, handleUpdateFolderImage} from '@myoc/server/api/characters'
import {handleApi} from '../../../../../../lib/server/apiRoute'
import type {RequestHandler} from './$types'

export const POST: RequestHandler = handleApi(handleUpdateFolderImage)
export const DELETE: RequestHandler = handleApi(handleDeleteFolderImage)
