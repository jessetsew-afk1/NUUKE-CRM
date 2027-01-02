-- Samples can be any kind of file: pictures for marketing, PDFs, Word files, pages. It was videos and images only.
update storage.buckets set allowed_mime_types = null where id = 'clips';
