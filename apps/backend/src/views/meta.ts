export function absoluteUrl(siteUrl: string, path: string): string {
    return new URL(path, siteUrl).toString()
}
