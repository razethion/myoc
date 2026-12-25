import {handleCancelImageUpload, handleGetImageUploadStatus} from '@myoc/server/api/imageUploads'
import {handleApi} from '../../../../lib/server/apiRoute'
import type {RequestHandler} from './$types'

export const GET: RequestHandler = handleApi(handleGetImageUploadStatus)
export const DELETE: RequestHandler = handleApi(handleCancelImageUpload)
