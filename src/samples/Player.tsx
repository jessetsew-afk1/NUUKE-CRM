/**
 * The full-screen player for a sample's files, shared by the prospect's page and the closer's card, so a
 * clip never leaves the app: it zooms in over everything, a thin bar shows how far the clip has played,
 * the close pill sits top right and the caption (which clip, its title) sits at the bottom with a
 * download for that one file.
 */
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Download, FileText, X } from 'lucide-react';
import { Floating } from '@/ui/kit';
import { useScrollLock } from '@/m/sheet';

export interface PlayFile { name: string; kind: 'video' | 'image' | 'pdf' | 'file'; url: string }

export const kindOf = (name: string): PlayFile['kind'] =>
  /\.(mp4|mov|m4v|webm)$/i.test(name) ? 'video' : /\.(png|jpe?g|webp|gif|avif)$/i.test(name) ? 'image' : /\.pdf$/i.test(name) ? 'pdf' : 'file';

/** iOS shows a black box for a video until it plays; asking for the frame at half a second paints a poster. */
export const poster = (url: string) => `${url.split('#')[0]}#t=0.5`;

/** A signed storage link that downloads (Supabase serves it as an attachment with this name). */
export const downloadLink = (url: string, name: string) => `${url}${url.includes('?') ? '&' : '?'}download=${encodeURIComponent(name)}`;

export function FilePlayer({ file, kicker, title, sub, onClose }:
  { file: PlayFile | null; kicker?: string; title?: string; sub?: string; onClose: () => void }) {
  useScrollLock(!!file);
  const [share, setShare] = useState(0);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (!file) return;
    setShare(0);
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [file, onClose]);
  return (
    <Floating>
      <AnimatePresence>
        {file && (
          <motion.div role="dialog" aria-modal="true" aria-label={file.name} className="fixed inset-0 z-[90] flex flex-col bg-black text-white"
            initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} transition={{ type: 'spring', stiffness: 380, damping: 34 }}>
            {file.kind === 'video' && (
              <video ref={video} src={file.url} controls autoPlay playsInline className="absolute inset-0 size-full object-contain"
                onTimeUpdate={(e) => { const v = e.currentTarget; if (v.duration) setShare(v.currentTime / v.duration); }} />
            )}
            {file.kind === 'image' && <img src={file.url} alt={file.name} className="absolute inset-0 size-full object-contain" />}
            {file.kind === 'pdf' && <iframe title={file.name} src={file.url} className="absolute inset-0 size-full bg-white" />}
            {/* A browser can't show a Word file, a zip or a design file: offer it, don't show a blank page. */}
            {file.kind === 'file' && (
              <div className="absolute inset-0 grid place-items-center px-8 text-center">
                <span><FileText className="mx-auto size-14 text-white/70" /><span className="mt-4 block break-words text-[17px] font-bold">{file.name}</span>
                  <a href={downloadLink(file.url, file.name)} className="m-press mt-5 inline-flex h-12 items-center gap-2 rounded-full bg-white px-6 text-[15px] font-extrabold text-[#0b0b10]"><Download className="size-4" />Download</a></span>
              </div>
            )}
            {file.kind === 'video' && (
              <div aria-hidden className="pointer-events-none relative z-10 px-4" style={{ paddingTop: 'calc(env(safe-area-inset-top) + 12px)' }}>
                <span className="block h-[3px] overflow-hidden rounded-full bg-white/30"><span className="block h-full bg-white" style={{ width: `${share * 100}%` }} /></span>
              </div>
            )}
            <button type="button" onClick={onClose} aria-label="Close"
              className="m-press absolute right-4 z-10 grid size-11 place-items-center rounded-full bg-black/40 backdrop-blur-md" style={{ top: 'calc(env(safe-area-inset-top) + 26px)' }}>
              <X className="size-[18px]" strokeWidth={2.6} />
            </button>
            {(kicker || title) && (
              <div className="pointer-events-none relative z-10 mt-auto flex items-end gap-3 px-5 [text-shadow:0_2px_14px_rgba(0,0,0,.45)]"
                style={{ paddingBottom: `calc(env(safe-area-inset-bottom) + ${file.kind === 'video' ? 84 : 28}px)` }}>
                <div className="min-w-0 flex-1">
                  {kicker && <div className="text-[13px] font-extrabold opacity-85">{kicker}</div>}
                  {title && <div className="m-display mt-1 line-clamp-2 text-[30px] leading-[1.05] tracking-[-0.03em]">{title}</div>}
                  {sub && <div className="mt-1.5 text-[15px] opacity-90">{sub}</div>}
                </div>
                <a href={downloadLink(file.url, file.name)} aria-label={`Download ${file.name}`} onClick={() => video.current?.pause()}
                  className="m-press pointer-events-auto grid size-11 flex-none place-items-center rounded-full bg-white/15 backdrop-blur-md">
                  <Download className="size-[18px]" strokeWidth={2.4} />
                </a>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </Floating>
  );
}
