// Ephemeral training data only. No credentials, signing or remote transport.
type Receipt = {number:number; amount:number; pending:boolean; adjusts?:number}
export type Device = {day:number; open:boolean; online:boolean; receipts:Receipt[]}
export type Action = 'open'|'close'|'connect'|'disconnect'|'sale'|'credit'|'debit'
export const initialDevice:Device = {day:0,open:false,online:true,receipts:[]}

export function simulate(d:Device, action:Action):Device {
  if(action==='disconnect') return {...d,online:false}
  if(action==='connect') return {...d,online:true,receipts:d.receipts.map(r=>({...r,pending:false}))}
  if(action==='open') return d.online&&!d.open ? {...d,open:true,day:d.day+1,receipts:[]} : d
  if(!d.open) return d
  if(action==='close') return d.online&&!d.receipts.some(r=>r.pending)?{...d,open:false}:d
  const number=d.receipts.length+1
  const base=d.receipts.findLast(r=>!r.adjusts)
  if(action!=='sale' && (!base || d.receipts.some(r=>r.adjusts===base.number))) return d
  const receipt={number,amount:action==='sale'?1000:action==='credit'?-100:100,
    adjusts:action==='sale'?undefined:base?.number,pending:!d.online}
  return {...d,receipts:[...d.receipts,receipt]}
}
