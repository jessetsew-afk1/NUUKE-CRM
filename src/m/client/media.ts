/** Clips and images play and swipe; everything else opens in the viewer. */
export const isMedia = (m?: string | null) => !!m && (m.startsWith('video/') || m.startsWith('image/'));
