import {handleGetImageUploadBatch} from '@myoc/server/api/imageUploads'
import {handleApi} from '../../../../lib/server/apiRoute'
import type {RequestHandler} from './$types'

export const GET: RequestHandler = handleApi(handleGetImageUploadBatch)
