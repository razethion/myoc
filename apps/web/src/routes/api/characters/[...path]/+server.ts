import type {RequestHandler} from '@sveltejs/kit'
import {handleApiRequest} from '../../../../lib/server/mountedApi'

const handle: RequestHandler = (event) => handleApiRequest(event)

export const GET = handle
export const POST = handle
export const PUT = handle
export const PATCH = handle
export const DELETE = handle
export const OPTIONS = handle
export const HEAD = handle
