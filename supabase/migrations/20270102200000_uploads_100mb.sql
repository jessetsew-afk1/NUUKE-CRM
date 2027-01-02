-- Clips, samples and project files: 100 MB each, up from 50. Chat (25 MB) and text pictures (15 MB) stay as they are.
-- Supabase's Global file size limit (dashboard, Storage settings) has to be 100 MB or more as well.
update storage.buckets set file_size_limit = 104857600 where id in ('clips', 'project-files');
