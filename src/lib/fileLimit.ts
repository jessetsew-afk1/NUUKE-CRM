/**
 * The biggest file anyone can upload: clips, samples and project files. Three places must agree on it: this number,
 * the bucket's file_size_limit (20270102200000_uploads_100mb.sql) and Supabase's own Global file size limit
 * (dashboard, Storage settings). The lowest of the three wins.
 */
export const MAX_FILE_MB = 100;
export const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;

/** Storage's refusal in words people can act on. */
export const uploadProblem = (message: string) =>
  (/exceeded|too large|413/i.test(message) ? `That file is too big. The limit is ${MAX_FILE_MB} MB.` : message);
