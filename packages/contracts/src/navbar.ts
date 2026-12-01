import {z} from 'zod'

export const NavbarDataSchema = z
    .object({
        viewer: z
            .object({
                username: z.string(),
                profileUrl: z.string(),
                avatarUrl: z.string(),
                csrfToken: z.string(),
                canModerateImages: z.boolean(),
            })
            .strict()
            .nullable(),
        appVersion: z.string(),
        showVersionNotification: z.boolean(),
        importantRelease: z.boolean(),
    })
    .strict()

export type NavbarData = z.infer<typeof NavbarDataSchema>
