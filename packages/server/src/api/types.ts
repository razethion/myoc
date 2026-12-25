import type {MediaRuntimeBindings} from '../media/bindings'
import type {CurrentUser} from '../session'

export type ApiBindings = MediaRuntimeBindings

export type ApiContext = {
    env: ApiBindings
    request: Request
    url: URL
    params: Record<string, string | undefined>
    param(name: string): string
    query(name: string): string | null
    header(name: string): string | null
    getCurrentUser(): Promise<CurrentUser | null>
}
