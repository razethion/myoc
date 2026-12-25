import {handleRetryImageUpload} from '@myoc/server/api/imageUploads'
import {handleApi} from '../../../../../lib/server/apiRoute'
import type {RequestHandler} from './$types'

export const POST: RequestHandler = handleApi(handleRetryImageUpload)
