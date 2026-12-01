CREATE INDEX image_upload_jobs_terminal_age
    ON image_upload_jobs (updated_at, id)
    WHERE state IN ('ready', 'failed', 'canceled');
