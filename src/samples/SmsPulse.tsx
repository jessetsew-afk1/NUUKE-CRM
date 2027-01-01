import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { call } from '@/lib/supabase';
import { Panel } from '@/ui/kit';
import { MessageSquareText, RefreshCw } from 'lucide-react';

type Day={dt:string;openings:number;incoming:number;replies:number};
type Metrics={daily:Day[];running:boolean;alerts:string[];review:number;pending:number;stops:number;booked:number;samples:{brand:string;hook_key:string;body:string}[]};

export default function SmsPulse(){
 const q=useQuery({queryKey:['admin-sms-pulse'],queryFn:()=>call<Metrics>('sms_admin_metrics'),refetchInterval:30000,retry:1});
 const s=q.data;
 const day=s?.daily[0];
 return <Panel className="my-4">
 <div className="flex items-center gap-2"><MessageSquareText size={19} color="#7C5CFF"/><h2 className="font-bold">SMS outreach</h2>
 <span className="text-2 text-xs">{q.isError?'Unavailable':s?.running?'Active':s?'Paused':'Loading'}</span>
 <button type="button" className="ml-auto p-2" aria-label="Refresh SMS data" onClick={()=>void q.refetch()}><RefreshCw size={16}/></button></div>
 {q.isError&&<p role="alert">Refresh failed. Counts may be stale.</p>}
 {s&&day&&<>
 <div className="text-2 text-xs">Today · Pakistan time · Updated {new Date(q.dataUpdatedAt).toLocaleTimeString('en-GB',{timeZone:'Asia/Karachi'})}</div>
 {s.alerts.length>0&&<div role="alert" className="my-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">{s.alerts.map(a=><p key={a}>{a}</p>)}</div>}
 <div className="my-3 grid grid-cols-2 gap-2 sm:grid-cols-4">{Object.entries({'New texts':day.openings,'Received':day.incoming,'Bot replies sent':day.replies,'Total sent':day.openings+day.replies}).map(([k,v])=><div className="rounded-xl bg-violet-500/10 p-3" key={k}><p className="text-2 text-xs">{k}</p><strong className="text-2xl">{v}</strong></div>)}</div>
 <div className="flex flex-wrap gap-3 text-sm font-semibold"><Link className="underline" to="/sales/texts">{s.review} need a person</Link><span>{s.pending} replies pending</span><Link to="/admin/meetings" className="underline">{s.booked} booked</Link><span>{s.stops} stopped</span></div>
 <details className="mt-3 text-sm"><summary className="cursor-pointer font-semibold">Last 7 days</summary><table className="my-2 w-full text-right text-xs"><thead><tr><th className="text-left">PKT</th><th>New</th><th>In</th><th>Bot</th><th>Sent</th></tr></thead><tbody>{s.daily.map(d=><tr key={d.dt} className="border-t"><td className="py-2 text-left">{d.dt}</td><td>{d.openings}</td><td>{d.incoming}</td><td>{d.replies}</td><td>{d.openings+d.replies}</td></tr>)}</tbody></table><p>Sent counts Zoom submissions, not handset delivery. Incoming includes opt-outs.</p></details>
 <details className="mt-3 text-sm"><summary className="cursor-pointer font-semibold">Opening messages · {s.samples.length} examples</summary>{s.samples.map(m=><details key={m.brand+m.hook_key} className="my-2 rounded-xl border p-3"><summary className="cursor-pointer">{m.brand} · {m.hook_key}</summary><p className="mt-2 whitespace-pre-wrap">{m.body}</p></details>)}</details>
 </>}
 </Panel>;
}