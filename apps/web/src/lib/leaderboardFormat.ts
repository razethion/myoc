const BYTES_PER_KB = 1024
const BYTES_PER_MB = BYTES_PER_KB * 1024
const BYTES_PER_GB = BYTES_PER_MB * 1024

export function leaderboardMonthlyStorageCost(bytes: number, costPerGbMonthUsd: number): number {
    return (Math.max(0, bytes) / BYTES_PER_GB) * costPerGbMonthUsd
}

export function formatCurrency(value: number): string {
    if (!Number.isFinite(value)) {
        return '$0.00'
    }

    return '$' + (value >= 1 ? value.toFixed(2) : value.toFixed(4))
}

export function formatBytes(bytes: number): string {
    const safeBytes = Math.max(0, bytes)

    if (safeBytes >= BYTES_PER_GB) {
        return (safeBytes / BYTES_PER_GB).toFixed(2) + ' GB'
    }

    if (safeBytes >= BYTES_PER_MB) {
        return (safeBytes / BYTES_PER_MB).toFixed(1) + ' MB'
    }

    if (safeBytes > 0) {
        return (safeBytes / BYTES_PER_KB).toFixed(1) + ' KB'
    }

    return '0 MB'
}

export function formatGeneratedAt(value: string): string {
    const date = new Date(value)

    if (Number.isNaN(date.getTime())) {
        return value
    }

    return date.toLocaleString('en-US', {dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC'}) + ' UTC'
}
