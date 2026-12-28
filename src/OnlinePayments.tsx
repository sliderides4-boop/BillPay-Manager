import {useState} from 'react'
import {CreditCard,ShieldCheck} from 'lucide-react'
import {api,json} from './api'
import {amountText,todayInHarare,type Bill,type Currency} from './domain'
import {remaining,invoiceNo} from './collections'
import {cue} from './Feedback'
const endpoint='https://billpay-sync.sliderides4.workers.dev'
type Channel={mode:'test'|'live';currency:Currency}
type Order=Channel & {ref:string;invoice:string;number:number;amount:number;paid:number;remote?:string;status:string;link?:string}
type Summary={channels:Channel[];orders:Order[]}
function safeLink(url:string|undefined,mode:Channel['mode']){
  if(!url)return
  try{
    const u=new URL(url)
    const hosts=mode==='test'?['sandbox.linkwa.co.zw','sandbox.linkwa.com']:['linkwa.co.zw','www.linkwa.co.zw','linkwa.com','www.linkwa.com']
    if(u.protocol==='https:'&&hosts.includes(u.host)&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/(?:pay\/|p\/|checkout\/)?[A-Za-z0-9_-]{1,96}\/?$/.test(u.pathname))return u.href
  }catch{return}
}
function BasicLinks({bills,reconcile}:{bills:Bill[];reconcile:()=>void}){
  const [chosen,select]=useState('')
  const [link,paste]=useState('')
  const [notice,tell]=useState('')
  const b=bills.find(item=>item.id===chosen)
  const url=safeLink(link,'live')
  async function copy(text:string){
    try{await navigator.clipboard.writeText(text);tell('Copied.')}catch{tell('Select the text to copy it.')}
  }
  const details=b?invoiceNo(b)+' · '+amountText(remaining(b),'USD'):''
  const message=details+'\n'+(url??'')
  return <fieldset className="stack">
    <h2>Basic payment link</h2>
    <p>Create and share a link without an API subscription. Linkwa fees may apply. Avoid creating a second link for the same invoice.</p>
    {bills.length?<label>USD invoice<select value={chosen} onChange={e=>{select(e.target.value);paste('');tell('')}}>
      <option value="">Select invoice</option>
      {bills.map(item=><option key={item.id} value={item.id}>{invoiceNo(item)} · {item.customer_name} · {amountText(remaining(item),'USD')}</option>)}
    </select></label>:<p>No open USD invoice of US$1 or more. ZiG payments can still be recorded in Collections.</p>}
    {b&&<><strong>{details}</strong>
      <button className="button secondary" onClick={()=>copy(details)}>Copy invoice details</button></>}
    <p>In Linkwa, open Payment Links and choose Create Payment Link. Check the amount and use a single-use link.</p>
    <div className="shop-row"><a className="button secondary" href="https://linkwa.co.zw/register" rel="noreferrer">Register</a>
    <a className="button primary" href="https://linkwa.co.zw/login" rel="noreferrer">Open Linkwa</a></div>
    {b&&<><label>Paste your payment link<input type="url" autoComplete="off" value={link} onChange={e=>{paste(e.target.value.trim());tell('')}}/></label>
      {link&&!url&&<p role="alert">Check the Linkwa checkout address.</p>}
      {url&&<><p>Check the recipient, currency and amount in Linkwa before sharing. BillPay cannot verify this Basic link.</p>
        <button className="button secondary" onClick={()=>copy(message)}>Copy payment message</button></>}
      {notice&&<p role="status">{notice}</p>}</>}
    <p>After confirming receipt in Linkwa, choose Linkwa under Payment method and enter the transaction reference in Reconcile.</p>
    <button className="button secondary" onClick={reconcile}>Reconcile manually</button>
  </fieldset>
}
export function OnlinePayments({workspace,bills,refresh,reconcile}:{reconcile:()=>void;workspace:string;bills:Bill[];refresh:()=>Promise<void>}){
  const [basic,switchToBasic]=useState(false)
  const [references,edit]=useState<Record<string,string>>({})
  const [secret,key]=useState('')
  const [summary,set]=useState<Summary>()
  const [invoice,choose]=useState('')
  const [busy,lock]=useState(false)
  const [message,tell]=useState('')
  const [error,warn]=useState('')
  const [date,when]=useState(todayInHarare)
  const today=todayInHarare()
  const active=(currency:Currency)=>summary?.channels.find(c=>c.currency===currency)
  const unpaid=bills.filter(b=>b.kind==='invoice'&&b.issue_date<=today&&b.currency==='USD'&&remaining(b)>=100)
  const eligible=unpaid.filter(b=>active(b.currency))
  const bill=eligible.find(b=>b.id===invoice)
  const mode=bill&&active(bill.currency)?.mode
  const match=(o:Order)=>bills.find(b=>b.id===o.invoice&&b.kind==='invoice'&&b.currency===o.currency&&b.paid===o.paid&&remaining(b)===o.amount)
  const connect=(command:string,fields:Record<string,string>={})=>window.billpayDevice!.connect!({command,workspace,endpoint,secret,...fields})
  const request=async(operation:string,fields:Record<string,string>={})=>JSON.parse(await connect('payment',{operation,...fields}))
  async function run(task:()=>Promise<void>){
    lock(true);warn('');tell('')
    try{await task()}catch(e){warn(e instanceof Error?e.message:'Connection failed. Check the request before retrying.');cue('error')}
    finally{lock(false)}
  }
  async function load(sync:boolean){
    set(undefined);choose('')
    if(sync){
      const result=await connect('sync')
      localStorage.setItem('origin:'+workspace,endpoint)
      await refresh()
      tell(result)
    }
    set(await request('list'))
  }
  async function update(o:Order){
    set(prev=>prev&&{...prev,orders:[o,...prev.orders.filter(item=>item.ref!==o.ref)]})
    if(o.status==='Test complete')tell('Test completed. No payment recorded.')
    if(['Failed','Cancelled','Expired','Disputed','Refunded'].includes(o.status))cue('error')
    if(o.status==='Paid'&&o.mode==='live')tell('Linkwa confirmed payment. Check the date before recording it.')
  }
  async function create(){
    if(!bill||!mode||!confirm('Create '+mode+' checkout for '+invoiceNo(bill)+' · '+amountText(remaining(bill),bill.currency)+'?'))return
    await update((await request('create',{invoice:bill.id,mode})).order)
    choose('')
  }
  async function check(order:Order,record=false){
    const {order:o}:{order:Order}=await request('check',{ref:order.ref,reference:record?'':references[order.ref]??''})
    await update(o)
    if(!record)return
    const b=match(o)
    if(!b||o.status!=='Paid'||o.mode!=='live'||!o.remote||o.ref!==order.ref||o.remote!==order.remote)
      throw Error('Payment or balance changed. Review it before recording.')
    await api('/reconcile',json({amount:o.amount,customer:b.customer_id,currency:b.currency,paymentDate:date,method:'Linkwa',
      reference:o.remote,parts:[{id:b.id,paid:b.paid,amount:o.amount}]}),workspace)
    cue('success')
    tell('Payment recorded. Sync to update the cloud copy.')
    await refresh()
  }
  return <div className="shop online">
    <div className="scan-switch" role="group" aria-label="Linkwa options">
      <button disabled={busy} aria-pressed={!basic} onClick={()=>switchToBasic(false)}>API checkout</button>
      <button disabled={busy} aria-pressed={basic} onClick={()=>{switchToBasic(true);key('');set(undefined);choose('');edit({});tell('');warn('')}}>Basic links</button>
    </div>
    {basic?<BasicLinks bills={unpaid} reconcile={reconcile}/>:<>
    <fieldset className="stack" disabled={busy}>
      <h2><ShieldCheck size={21}/> Connect your business</h2>
      <p>Use your phone pairing key. Only this screen keeps it in memory. Sync shares your business records with BillPay on Cloudflare.</p>
      <label>Phone pairing key<input type="password" autoComplete="off" maxLength={64} value={secret} onChange={e=>{key(e.target.value.trim());set(undefined);warn('');tell('');choose('')}}/></label>
      <div className="shop-row"><button className="button primary" disabled={!/^[a-f0-9]{64}$/.test(secret)} onClick={()=>run(()=>load(true))}>Sync &amp; load</button>
        <button className="button secondary" disabled={!/^[a-f0-9]{64}$/.test(secret)} onClick={()=>run(()=>load(false))}>Load requests</button></div>
    </fieldset>
    {busy&&<p role="status">Contacting BillPay…</p>}
    {error&&<strong role="alert">{error}</strong>}
    {message&&<strong role="status">{message}</strong>}
    {summary&&<><fieldset disabled={busy} className="stack">
      <h2><CreditCard size={20}/> New request</h2>
      {!summary.channels.length?<p>Checkout is off. The owner can add a Linkwa Developer API key in the private web console.</p>:<>
        <p>{summary.channels.map(c=>c.currency+' · '+c.mode.toUpperCase()).join(' / ')}</p>
        {eligible.length?<><label>Unpaid invoice<select value={invoice} onChange={e=>choose(e.target.value)}><option value="">Select invoice</option>
          {eligible.map(b=><option key={b.id} value={b.id}>{invoiceNo(b)} · {b.customer_name} · {amountText(remaining(b),b.currency)}</option>)}</select></label>
          {bill&&<p>{bill.customer_name} · {amountText(remaining(bill),bill.currency)} · {mode==='live'?'Real payment':'Sandbox only. Test results never change balances.'}</p>}
          <button className="button primary" disabled={!bill} onClick={()=>run(create)}>Create {mode} checkout</button></>:<p>No eligible invoice. Check the invoice currency, date and remaining balance.</p>}
      </>}
    </fieldset>
    <h2>Recent requests</h2>
    {!summary.orders.length&&<p>No requests yet.</p>}
    {summary.orders.map(o=>{
      const link=safeLink(o.link,o.mode),b=match(o)
      return <fieldset disabled={busy} key={o.ref} className="stack">
        <strong>{invoiceNo(o)} · {amountText(o.amount,o.currency)}</strong>
        <span>{o.mode.toUpperCase()} · {o.status}{o.remote?' · #'+o.remote:''}</span>
        {link&&b&&<div className="shop-row"><a className="button primary" href={link} rel="noopener noreferrer">Open Linkwa</a>
          <button className="button secondary" onClick={()=>run(async()=>{await navigator.clipboard.writeText(link);tell('Checkout link copied.')})}>Copy link</button></div>}
        {['Created','Pending','Failed','Expired','Cancelled'].includes(o.status)&&<details><summary>Missing a payment update?</summary>
          <label>Linkwa payment reference<input value={references[o.ref]??''} maxLength={80} onChange={e=>edit({...references,[o.ref]:e.target.value.trim()})}/></label>
          <p>Enter the reference from Linkwa, then check status. A failed attempt can be retried using the same link.</p></details>}
        {['Created','Pending','Paid','Failed','Expired','Cancelled'].includes(o.status)&&<button className="button secondary" onClick={()=>run(()=>check(o))}>Check status</button>}
        {['Starting','Review'].includes(o.status)&&<p>Check your Linkwa dashboard before retrying. No confirmed link available.</p>}
        {o.status==='Paid'&&o.mode==='live'&&(b?<><label>Payment date<input type="date" value={date} min={b.issue_date} max={today} onChange={e=>when(e.target.value)}/></label>
          <button className="button primary" disabled={date<b.issue_date||date>today} onClick={()=>run(()=>check(o,true))}>Record verified payment</button></>:<p>Invoice settled or changed. Check the payment history.</p>)}
      </fieldset>
    })}</>}</>}
  </div>
}
