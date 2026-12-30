// Helpers shared by the API controllers.
const path = require('path');

/** Media paths of a listing as public URLs (one lateral join, no N+1). */
const MEDIA_LATERAL = `LEFT JOIN LATERAL (
    SELECT COALESCE(json_agg(m.file_path ORDER BY m.id), '[]') AS urls
    FROM media_assets m WHERE m.id IN (SELECT jsonb_array_elements_text(COALESCE(c.media_ids, '[]'::jsonb))::int)
) med ON TRUE`;

function withMediaUrls(row) {
    let mediaUrls = [];
    try {
        mediaUrls = JSON.parse(row.urls || '[]').map((p) => `/api/intel/media/${path.basename(p)}`);
    } catch (_) {}
    const { urls, ...rest } = row;
    return { ...rest, media_urls: mediaUrls };
}

function parseIntParam(value, fallback = null) {
    const n = parseInt(value, 10);
    return Number.isNaN(n) ? fallback : n;
}

module.exports = { MEDIA_LATERAL, withMediaUrls, parseIntParam };
