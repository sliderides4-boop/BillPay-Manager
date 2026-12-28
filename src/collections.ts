import type {Bill,Currency,Customer,Payment} from './domain.ts'

export type Receipt=Payment & {document_id:string;customer_id:string;currency:Currency;number:number;matched:number}
export const methods=['Bank','EcoCash','OneMoney','SmileCash','Linkwa','Cash','Card','Other'] as const
export type Method=typeof methods[number]
export const invoiceNo=(b:{number:number})=>'INV-'+String(b.number).padStart(4,'0')
export const remaining=(b:Bill)=>b.total-b.paid
export const daysLate=(due:string,today:string)=>Math.round((Date.parse(today)-Date.parse(due))/86400000)
export const normal=(s:string)=>s.trim().replace(/\s+/g,' ').toUpperCase()
export const paymentCode=(r:Receipt)=>r.matched?r.reference.slice(r.reference.indexOf(' · ')+3):r.reference
export function debts(bills:Bill[],customers:Customer[],currency:Currency,today:string){
  const outstanding=bills.filter(b=>b.currency===currency&&b.kind==='invoice'&&remaining(b)>0)
    .sort((a,b)=>a.due_date.localeCompare(b.due_date)||a.number-b.number)
  const names=new Map(customers.map(c=>[c.id,c]))
  const accounts=new Map<string,{id:string;name:string;total:number;late:number;invoices:Bill[]}>()
  const buckets=[0,0,0,0,0]
  let overdue=0,due=0,total=0
  for(const b of outstanding){
    const id=b.customer_id
    const account=accounts.get(id)??{id,name:names.get(id)?.name??b.customer_name,total:0,late:0,invoices:[] as Bill[]}
    const age=daysLate(b.due_date,today),amount=remaining(b)
    total+=amount
    account.total+=amount
    account.invoices.push(b)
    if(age>0){account.late+=amount;overdue+=amount}
    if(age===0) due+=amount
    buckets[age<0?0:age===0?1:age<=30?2:age<=60?3:4]+=amount
    accounts.set(id,account)
  }
  return {outstanding,accounts:[...accounts.values()],buckets,overdue,due,total}
}

export function suggest(bills:Bill[],amount:number,day:string,memo:string){
  const eligible=bills.filter(b=>b.kind==='invoice'&&remaining(b)>0&&b.issue_date<=day)
  const number=memo.match(/\bINV[- #]*0*(\d+)\b/i)
  if(number) return eligible.find(b=>b.number===Number(number[1]))
  const exact=eligible.filter(b=>remaining(b)===amount)
  return exact.length===1?exact[0]:undefined
}

export function allocate(invoices:Bill[],amount:number){
  let left=amount
  const parts:{bill:Bill;amount:number}[]=[]
  for(const bill of invoices){
    if(!(left>0)) break
    const part=Math.min(left,remaining(bill))
    if(part>0){parts.push({bill,amount:part});left-=part}
  }
  return {parts,left}
}
export function reminder(b:Bill,amount:string,due:string){
  return 'Hello '+b.customer_name+', a reminder from '+b.business_name+' about '+invoiceNo(b)+'. The outstanding balance is '+amount+' (due '+due+'). Please use '+invoiceNo(b)+' as your payment reference. If you have paid, please share the transaction reference so we can update our records. Thank you.'
}

// Simple statement format. Reject unrecognised or ambiguous rows instead of guessing dates or currencies.
export function parseStatement(text:string,currency:Currency,today:string){
  const rows=text.trim().split(/\r?\n/)
  if(rows.length<2||rows.length>201||rows.shift()?.trim().toLowerCase()!=='date,currency,amount,reference,memo') throw Error('Use the five column headings shown and 1–200 rows.')
  const seen=new Set<string>()
  return rows.map((line,i)=>{
    const [date,code,amount,ref,...rest]=line.split(',').map(s=>s.trim())
    if(rest.length<1||code!==currency||!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||
       new Date(date).toISOString().slice(0,10)!==date||date>today||!/^\d{1,8}(\.\d{1,2})?$/.test(amount)||Number(amount)<=0||
       !ref||ref.length>100||seen.has(normal(ref))||line.includes('"')) throw Error('Check row '+(i+2)+'. Use positive '+currency+' payments, unique references and no quoted fields.')
    seen.add(normal(ref))
    return {date,amount,ref,memo:rest.join(', ')}
  })
}
