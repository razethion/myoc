export type ProductVisionPoint = {
    title: string
    body: string
}

export const PRODUCT_VISION_POINTS: ProductVisionPoint[] = [
    {
        title: 'View character art easily',
        body:
            'Character profiles should make accessing artwork quick, easy, and simple. The product should be so ' +
            'easy to use that anybody can stand up their profile in a matter of minutes with no guidance.',
    },
    {
        title: 'Manage characters easily',
        body:
            'Character owners should be able to maintain their characater gallery easily and intuitively. The UX should ' +
            'be easy to understand, work reliably, and leave little room for interpretation on behaviour.',
    },
    {
        title: 'High quality media should stay high quality',
        body:
            'People should be able to rely on the product as a representative gallery, without worrying about their ' +
            'art becoming pixellated junk. Images might be initially served compressed for delivery purposes, but the ' +
            'full-resolution unaltered image should always be displayed to users in the end.',
    },
    {
        title: 'Extra features come second',
        body:
            'Extra features are nice, but should not take away from any other product goals, and ideally they ' +
            'bolster the existing product goals. For example, character height charts are a nice-to-have, but do ' +
            'not interfere with making a character gallery or making the site easy to browse.',
    },
]

export const PRODUCT_VISION_IS = [
    'A focused place to host and share character art.',
    'A gallery-first profile system for owners who want simple maintenance.',
    'A tool for sending clean character references to friends, artists, and collaborators.',
    'A product that should stay easy to browse even as profiles grow.',
]

export const PRODUCT_VISION_IS_NOT = [
    'A social network built around feeds, popularity, or engagement loops.',
    'A marketplace, trading hub, or character economy platform.',
    'A custom website builder where every profile needs hand-tuned design work.',
    'A replacement for every possible lore, writing, or worldbuilding tool.',
]
