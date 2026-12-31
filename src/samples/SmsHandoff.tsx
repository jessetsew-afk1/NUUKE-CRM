import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { call, supabase } from '@/lib/supabase';
import { useAuth } from '@/app/auth';
import { usePeople } from '@/data/common';

type Mode = 'pm' | 'admin' | 'rep';
type Row = {ref:string;version:string;phase:string;brand:string;item:string;rep:string;ending:string;brief:string;words:string;zone:string;chosen:string|null;delivery:string|null;phone:string|null};
const labels:Record<string,string> = {p1:'P1 · Brief received',p2:'P2 · Waiting for details',ready:'Release queued',shared:'Preview sent',times:'Meeting options',requested:'Assign a closer',booked:'Booked',review:'Needs a person',price:'Cost question'};
const extensions:Record<string,string>={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','application/pdf':'pdf'};
const input='w-full rounded-lg border bg-transparent px-3 py-2 text-sm';
const action='rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40';
export default function SmsHandoff({mode}:{mode:Mode}){
 const {profile}=useAuth();
 const query=useQuery({queryKey:['sms-handoff',mode,profile?.id],queryFn:()=>call<Row[]>('sms_cards',{p_mode:mode}),enabled:!!profile,refetchInterval:30000,retry:1});
 const [note,tell]=useState('');
 const [expanded,show]=useState(false);
 const rows=query.data||[];
 const title={admin:'SMS meeting requests',pm:'SMS samples',rep:'SMS reply progress'}[mode];
 return <section className="mb-4 rounded-2xl border p-4">
   <div className="flex items-center justify-between gap-2"><h2 className="font-bold">{title} · {rows.length}</h2><button type="button" className="text-xs underline" onClick={()=>void query.refetch()}>Refresh</button></div>
   {note && <p role="status" className="mt-2 text-sm">{note}</p>}
   {query.isError ? <p role="alert">Could not load SMS cards.</p> : !rows.length && <p className="text-2 mt-1 text-sm">{query.isLoading?'Loading…':mode==='pm'?'Accepted sample requests will appear here.':mode==='admin'?'No SMS requests waiting for a closer.':'No active conversations yet.'}</p>}
   {rows.slice(0,expanded?rows.length:5).map(r=><Card key={r.ref+r.version+r.phase} r={r} mode={mode} tell={tell}/>)}
   {rows.length>5 && <button type="button" onClick={()=>show(!expanded)} className="mt-2 text-sm underline">{expanded?'Show less':'Show all'}</button>}
 </section>;
}
function Card({r,mode,tell}:{r:Row;mode:Mode;tell:(s:string)=>void}){
 const qc=useQueryClient();
 const {profile}=useAuth();
 const [url,setUrl]=useState('');
 const [file,pick]=useState<File|null>(null);
 const [closer,assign]=useState('');
 const [ok,confirm]=useState(false);
 const [busy,wait]=useState(false);
 const [err,warn]=useState('');
 const people=usePeople();
 const release=mode==='pm' && r.phase==='p1';
 async function submit(){
   if(busy||!profile)return;
   wait(true);warn('');tell('');
   try{
     const args={p_lead:Number(r.ref),p_version:r.version};
     if(release){
       if(!ok || (!!url.trim()===!!file))throw Error('Choose one file or one link and verify the recipient.');
       let asset=url.trim();
       if(file){
         const ext=extensions[file.type];
         if(!ext||file.size>15728640||!file.size)throw Error('Choose a PNG, JPG, WebP or PDF up to 15 MB.');
         asset=profile.id+'/'+r.ref+'/'+crypto.randomUUID()+'.'+ext;
         const up=await supabase.storage.from('sms-samples').upload(asset,file,{upsert:false});
         if(up.error)throw up.error;
       }
       await call('sms_ready',{...args,p_asset:asset});
       tell('Preview queued for #'+r.ref+'. Earliest release in 10 minutes during sending hours.');
     }else if(mode==='admin'&&closer){
       await call('sms_assign',{...args,p_closer:closer});
       tell('Meeting assigned for #'+r.ref+'.');
       void qc.invalidateQueries({predicate:q=>String(q.queryKey[0]).includes('meeting')});
     }
     await qc.invalidateQueries({queryKey:['sms-handoff']});
   }catch(e){warn(e instanceof Error?e.message:'Could not save. Refresh before retrying.');}finally{wait(false);}
 }
 return <article className="mt-3 rounded-xl border p-3 text-sm">
  <div className="flex flex-wrap justify-between gap-1"><strong>{r.item} · #{r.ref}</strong><span className="font-semibold">{labels[r.phase]||r.phase}</span></div>
  <p className="text-2 mt-1">{r.brand} · {r.rep} · {r.phone||'Ending '+r.ending} {r.delivery?' · SMS '+r.delivery:''}</p>
  {r.brief&&<p className="mt-2 whitespace-pre-wrap break-words">{r.brief}</p>}
  {r.words!==r.brief&&<p className="mt-2 break-words">“{r.words}”</p>}
  {r.chosen&&<p className="my-2 font-bold">{new Date(r.chosen).toLocaleString('en-US',{timeZone:r.zone,dateStyle:'medium',timeStyle:'short'})} · {r.zone} · 15 min</p>}
  {release&&<div className="mt-3 grid gap-3">
    <label>Upload the finished preview (15 MB maximum)<input className="block w-full" type="file" accept="image/png,image/jpeg,image/webp,application/pdf" onChange={e=>{pick(e.target.files?.[0]||null);confirm(false);}}/></label>
    <input className={input} type="url" placeholder="Or paste a Google Drive file link" aria-label="Drive file link" value={url} onChange={e=>{setUrl(e.target.value);confirm(false);}}/>
    <label><input type="checkbox" checked={ok} onChange={e=>confirm(e.target.checked)}/> I checked the brief and file for #{r.ref}, ending {r.ending}. This preview is approved for this prospect. Any Drive link is viewable without signing in.</label>
    <button type="button" className={action} disabled={busy||!ok||!!file===!!url.trim()} onClick={()=>void submit()}>Release preview by SMS</button>
  </div>}
  {mode==='admin'&&<div className="mt-2 flex flex-wrap gap-2">
    <select className={input} value={closer} onChange={e=>assign(e.target.value)} aria-label="Choose closer"><option value="">Choose closer</option>{(people.data||[]).filter(p=>p.role==='sales').map(p=><option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
    <button type="button" className={action} disabled={busy||!closer} onClick={()=>void submit()}>Assign and confirm by SMS</button>
  </div>}
  {err&&<p role="alert" className="mt-2 text-red-500">{err}</p>}
 </article>;
}
