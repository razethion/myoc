import {describe, expect, it} from 'vitest'
import {formatBytes, formatCurrency, formatGeneratedAt, leaderboardMonthlyStorageCost} from './leaderboardFormat'

describe('leaderboard formatting', () => {
    it('formats byte counts', () => {
        expect(formatBytes(0)).toBe('0 MB')
        expect(formatBytes(2048)).toBe('2.0 KB')
        expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB')
        expect(formatBytes(3 * 1024 * 1024 * 1024)).toBe('3.00 GB')
        expect(formatBytes(-10)).toBe('0 MB')
    })

    it('formats currency', () => {
        expect(formatCurrency(1.5)).toBe('$1.50')
        expect(formatCurrency(0.001)).toBe('$0.0010')
        expect(formatCurrency(Number.NaN)).toBe('$0.00')
    })

    it('formats snapshot generation timestamps', () => {
        expect(formatGeneratedAt('2026-12-01T00:00:00.000Z')).toBe('Dec 1, 2026, 12:00 AM UTC')
        expect(formatGeneratedAt('not-a-date')).toBe('not-a-date')
    })

    it('computes monthly storage cost', () => {
        expect(leaderboardMonthlyStorageCost(1024 * 1024 * 1024, 0.015)).toBe(0.015)
        expect(leaderboardMonthlyStorageCost(-5, 0.015)).toBe(0)
    })
})
