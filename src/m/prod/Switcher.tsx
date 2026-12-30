/** Switch between the projects a person is on, from a white sheet. */
import { useNavigate } from 'react-router-dom';
import { Check } from 'lucide-react';
import type { ProjectWithTeam } from '@/data/projects';
import { PaperSheet } from '@/m/sheet';

export function ProjectSwitcher({ open, onClose, mine, current, tab }: { open: boolean; onClose: () => void; mine: ProjectWithTeam[]; current: number; tab: string }) {
  const navigate = useNavigate();
  return (
    <PaperSheet open={open} onClose={onClose} label="Switch project">
      <h2 className="m-display mb-3 text-[28px] tracking-[-0.035em]">Your projects</h2>
      <div className="grid gap-1.5">
        {mine.map((p) => (
          <button key={p.id} type="button" onClick={() => { onClose(); navigate(`/projects/${p.id}${tab === 'overview' ? '' : `/${tab}`}`); }}
            className="m-press flex items-center gap-3 rounded-[20px] bg-[#f4f4f7] px-3.5 py-3 text-left">
            <span className="grid size-10 shrink-0 place-items-center rounded-full font-display text-[16px] font-black text-[#111]" style={{ background: p.color }}>{p.name.slice(0, 1).toUpperCase()}</span>
            <span className="min-w-0 flex-1"><span className="block truncate font-extrabold">{p.name}</span><span className="block truncate text-[13px] text-[#6e6e76]">{p.client_name ?? p.service ?? ''}</span></span>
            {p.id === current && <Check className="size-5 text-iris" strokeWidth={2.6} />}
          </button>
        ))}
      </div>
    </PaperSheet>
  );
}
