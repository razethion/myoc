export async function getUploadedImageCount(db: D1Database, userId: string): Promise<number> {
    const row = await db
        .prepare(
            `SELECT COALESCE(SUM(
                                 CASE WHEN sfw_image_key IS NOT NULL THEN 1 ELSE 0 END +
                                 CASE WHEN nsfw_image_key IS NOT NULL THEN 1 ELSE 0 END
                         ), 0) AS uploaded_image_count
         FROM character_media
         WHERE user_id = ?`,
        )
        .bind(userId)
        .first<{uploaded_image_count: number | null}>()

    return Number(row?.uploaded_image_count ?? 0)
}
