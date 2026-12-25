import {toSqlTimestamp} from './session'

export function createImageReviewQueueStatement(
    db: D1Database,
    mediaId: string,
    queuedAt = toSqlTimestamp(new Date()),
): D1PreparedStatement {
    return db
        .prepare(
            `INSERT OR IGNORE INTO admin_image_review_queue (media_id, created_at, queued_at)
             SELECT id, created_at, ?
             FROM character_media
             WHERE id = ?
               AND (
                   (
                       sfw_image_key IS NOT NULL
                       AND (
                           sfw_review_status = 'pending'
                           OR sfw_reviewed_at IS NULL
                           OR updated_at > sfw_reviewed_at
                       )
                   )
                   OR (
                       nsfw_image_key IS NOT NULL
                       AND (
                           nsfw_review_status = 'pending'
                           OR nsfw_reviewed_at IS NULL
                           OR updated_at > nsfw_reviewed_at
                       )
                   )
               )`,
        )
        .bind(queuedAt, mediaId)
}
