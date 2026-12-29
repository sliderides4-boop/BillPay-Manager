import {cue} from './Feedback'
import {useState,useEffect} from 'react'
import {ArrowRight,BellRing,BookOpenCheck,ChevronRight,Clock3,Copy,Mail,MessageCircle,Search} from 'lucide-react'
import {api,errorText,json} from './api'
import {amountText,dateText,parseAmount,type Currency,type Customer,type Bill} from './domain'
import {allocate,daysLate,debts,invoiceNo,methods,normal,parseStatement,paymentCode,remaining,reminder,suggest,type Receipt} from './collections'
import {ErrorMessage,Success} from './components'
import './collections.css'

export type Section='Debts'|'Reconcile'|'Reminders'
type Props={bills:Bill[];customers:Customer[];currency:Currency;workspace:string;today:string;receipts:Receipt[];
  open:(bill:Bill)=>void;refresh:()=>Promise<void>;section:Section;select:(s:Section)=>void}
const sections=['Debts','Reconcile','Reminders'] as const
const icons=[Clock3,BookOpenCheck,BellRing]
const labels=['Upcoming','Due today','1–30 days','31–60 days','61+ days']
function when(b:Bill,day:string){
  const n=daysLate(b.due_date,day)
  return n<0?'Due '+dateText(b.due_date):n===0?'Due today':n+' day'+(n===1?'':'s')+' overdue'
}

export function CollectionShortcuts({bills,customers,currency,today,select,switchTo}:Pick<Props,'bills'|'customers'|'currency'|'today'|'select'>&{switchTo:(currency:Currency)=>void}){
  const info=debts(bills,customers,currency,today)
  const other=currency==='USD'?'ZWG':'USD'
  const attention=bills.filter(b=>b.kind==='invoice'&&b.currency===other&&b.due_date<=today).reduce((n,b)=>n+remaining(b),0)
  return <section className="collect-home surface">
    <button className="debt-lead" onClick={()=>select('Debts')}>
      <span><strong>{info.overdue?amountText(info.overdue,currency)+' overdue':info.total?'No overdue invoices':'Track customer balances'}</strong>
      <small>{info.accounts.length} customer{info.accounts.length===1?'':'s'} with a balance · {amountText(info.due,currency)} due today</small></span><ArrowRight size={20}/>
    </button>
    {attention>0&&<button className="currency-notice" onClick={()=>{switchTo(other);select('Debts')}}>{amountText(attention,other)} also due or overdue · View {other==='ZWG'?'ZiG':'USD'} →</button>}
    <div className="collect-bar">{sections.map((s,i)=>{const Icon=icons[i];return <button key={s} onClick={()=>select(s)}><Icon size={19}/>{s}</button>})}</div>
  </section>
}

export function Collections(props:Props){
  const {section,select,currency,workspace,bills,customers,today,receipts,open}=props
  const info=debts(bills,customers,currency,today)
  const [search,setSearch]=useState('')
  const [filter,choose]=useState(-1)
  const [selected,focus]=useState('')
  const [payer,setPayer]=useState('')
  const money=(n:number)=>amountText(n,currency)
  const accounts=info.accounts.filter(a=>(normal(a.name).includes(normal(search))||a.invoices.some(b=>invoiceNo(b).includes(normal(search))))&&a.invoices.some(b=>{
    const n=daysLate(b.due_date,today)
    return filter===-1||filter===(n<0?0:n===0?1:n<=30?2:n<=60?3:4)
  }))
  return <div className="collector shop">
    <div className="collect-bar">{sections.map((s,i)=>{const Icon=icons[i];return <button key={s} aria-pressed={s===section} onClick={()=>{select(s);focus('');setPayer('')}}><Icon size={18}/>{s}</button>})}</div>
    {section==='Debts'?<>
      <section className="age-card">
        <div className="shop-tools"><div><small>Open balance</small><h2>{money(info.total)}</h2></div>
          <div className="late"><small>Overdue</small><h2>{money(info.overdue)}</h2></div></div>
        {info.total>0&&<div className="age-strip" aria-hidden>{info.buckets.map((v,i)=><i key={i} style={{flex:v}}/>)}</div>}
        <div className="shop-tools"><strong>Age of unpaid invoices</strong><button className="text-button" onClick={()=>choose(-1)}>Show all</button></div>
        <div className="ages">{labels.map((s,i)=><button key={s} aria-pressed={i===filter} onClick={()=>choose(i===filter?-1:i)}>
          <small>{s}</small><strong>{money(info.buckets[i])}</strong></button>)}</div>
      </section>
      <label className="debtor-search"><Search size={18}/><input aria-label="Find debtor" placeholder="Search by customer or invoice" value={search} onChange={e=>setSearch(e.target.value)}/></label>
      <div className="shop-tools"><h3>{accounts.length} customer{accounts.length===1?'':'s'}</h3><small>Oldest due first · Full balances</small></div>
      {!accounts.length&&<section><strong>{info.total?'No matching balances':'No unpaid invoices in '+currency}</strong><p>Only invoiced amounts appear here. Paid checkouts and quotations are excluded.</p></section>}
      {accounts.map(a=><details key={a.id} className="account">
        <summary><span><strong>{a.name}</strong><small className={a.late?'late':''}>{when(a.invoices[0],today)} · {a.invoices.length} open</small></span>
          <b>{money(a.total)}</b><ChevronRight size={18}/></summary>
        <div className="stack">
          <small>{money(a.late)} past due · {money(a.total-a.late)} current</small>
          {a.invoices.map(b=><article key={b.id}>
            <button className="ledger-line" onClick={()=>open(b)}><span>{invoiceNo(b)}<small>{when(b,today)}</small></span><strong>{money(remaining(b))}</strong></button>
            <div className="shop-tools"><small>Paid {money(b.paid)} of {money(b.total)}</small><button className="text-button" onClick={()=>{focus(b.id);select('Reminders')}}>Remind</button></div>
          </article>)}
          <button className="button primary" onClick={()=>{setPayer(a.id);select('Reconcile')}}>Match a payment</button>
          <h3>Payment history</h3>
          {!receipts.some(r=>r.customer_id===a.id&&r.currency===currency)&&<small>No payments recorded in {currency}.</small>}
          {receipts.filter(r=>r.customer_id===a.id&&r.currency===currency).map(r=><div className="shop-tools" key={r.id}><span>{invoiceNo(r)} · {dateText(r.payment_date)}<small>{r.reference}</small></span><b>{money(r.amount)}</b></div>)}
        </div>
      </details>)}
    </>:section==='Reconcile'?<Match {...props} payer={payer}/>:<Reminders {...props} selected={selected} workspace={workspace}/>}
  </div>
}

function Match({currency,bills,customers,receipts,workspace,refresh,today,payer,open}:Props&{payer:string}){
  const info=debts(bills,customers,currency,today)
  const [amount,setAmount]=useState('')
  const [ref,setRef]=useState('')
  const [method,setMethod]=useState('Bank')
  const [date,setDate]=useState(today)
  const [memo,setMemo]=useState('')
  const [customer,choose]=useState(payer)
  const [target,setTarget]=useState('')
  const [queue,importRows]=useState<ReturnType<typeof parseStatement>>([])
  const [error,warn]=useState(''),[success,tell]=useState('')
  const [busy,wait]=useState(false)
  const [review,check]=useState(false)
  const cents=parseAmount(amount)
  const money=(n:number)=>amountText(n,currency)
  const account=info.accounts.find(a=>a.id===customer)
  const possible=(account?.invoices??[]).filter(b=>b.issue_date<=date)
  const suggestion=suggest(customer?possible:info.outstanding,cents,date,memo+' '+ref)
  const {parts,left}=allocate(possible.filter(b=>!target||b.id===target),cents)
  const found=receipts.filter(r=>ref.trim()&&normal(paymentCode(r))===normal(ref))
  const similar=receipts.filter(r=>r.currency===currency&&r.customer_id===customer&&r.payment_date===date&&r.amount===cents)
  const valid=ref.trim()&&date&&date<=today&&parts.length>0&&parts.length<=30&&left===0&&!found.length&&cents>0
  function reset(){check(false);warn('');tell('')}
  function pick(row:typeof queue[number]){
    reset();setAmount(row.amount);setDate(row.date);setRef(row.ref);setMemo(row.memo);choose('');setTarget('')
  }
  async function apply(){
    if(!valid||busy||!review)return
    wait(true);warn('')
    try{
      await api('/reconcile',json({amount:cents,customer,currency,paymentDate:date,reference:ref,method,
        parts:parts.map(p=>({id:p.bill.id,paid:p.bill.paid,amount:p.amount}))}),workspace)
      cue('success')
      tell(money(cents)+' matched to '+parts.map(p=>invoiceNo(p.bill)).join(', ')+'.')
      setAmount('');setRef('');setMemo('');choose('');setTarget('');check(false)
      await refresh()
    }catch(e){cue('error');warn(errorText(e));check(false)}
    finally{wait(false)}
  }
  const recent=receipts.filter(r=>r.currency===currency)
  return <>
    <details><summary>Import a bank or mobile money statement</summary>
      <p>Use a CSV with one incoming payment per row. Dates use YYYY-MM-DD. Choose one currency per file. Importing only creates a review list on this screen.</p>
      <code>date,currency,amount,reference,memo<br/>2026-01-05,{currency},25.00,TX123,INV-0001</code>
      <input aria-label="Statement CSV" type="file" accept=".csv,text/csv" disabled={busy} onChange={async e=>{
        const file=e.target.files?.[0];e.target.value='';if(!file)return
        try{reset();importRows([]);if(file.size>200000)throw Error('Use a CSV under 200 KB.')
          const rows=parseStatement(await file.text(),currency,today);importRows(rows);pick(rows[0])
        }catch(e){warn(e instanceof Error?e.message:'Check the statement file.')}
      }}/>
    </details>
    {!!queue.length&&<section><h3>Statement review</h3><p>Choose a row to inspect. Recorded references stay visible to prevent double counting.</p>
      <div className="queue">{queue.map(r=>{
        const old=receipts.filter(p=>normal(paymentCode(p))===normal(r.ref))
        const status=!old.length?'Review':old.every(p=>p.currency===currency&&p.payment_date===r.date)&&old.reduce((n,p)=>n+p.amount,0)===parseAmount(r.amount)?'Recorded':'Conflict'
        return <button className="ledger-line" disabled={busy} key={r.ref} aria-pressed={ref===r.ref} onClick={()=>pick(r)}><span>{r.ref}<small>{r.memo} · {r.date}</small></span><strong>{r.amount}<small>{status}</small></strong></button>
      })}</div></section>}
    <Success message={success}/>
    <fieldset className="stack" disabled={busy}>
      <h2>Match a payment</h2><p>Use the amount that actually arrived. Confirming records money received outside BillPay.</p>
      <div className="match-grid">
        <label>Amount received ({currency})<input inputMode="decimal" placeholder="0.00" value={amount} onChange={e=>{reset();setAmount(e.target.value)}}/></label>
        <label>Received on<input type="date" value={date} max={today} onChange={e=>{reset();setDate(e.target.value);setTarget('')}}/></label>
      </div>
      <label>Payment method<select value={method} onChange={e=>{reset();setMethod(e.target.value)}}>{methods.filter(m=>m!=='Linkwa'||currency==='USD').map(m=><option key={m} value={m}>{m==='Linkwa'?'Linkwa (legacy only)':m}</option>)}</select></label>
      <label>Transaction reference<input placeholder="Unique transfer or receipt ID" maxLength={100} value={ref} onChange={e=>{reset();setRef(e.target.value);setMemo('')}}/></label>
      {memo&&<p>{memo}</p>}
      {found.length>0?<div className="match-note caution"><strong>Reference already recorded</strong>{found.map(p=><div key={p.id}>{invoiceNo(p)} · {amountText(p.amount,p.currency)} · {p.payment_date}</div>)}<p>Check payment history. No new payment will be added.</p></div>:<>
        {suggestion&&cents>0&&target!==suggestion.id&&<button className="match-note" onClick={()=>{reset();choose(suggestion.customer_id);setTarget(suggestion.id)}}>
          <small>Suggested match · Check the payer</small><strong>{invoiceNo(suggestion)} · {suggestion.customer_name} · {money(remaining(suggestion))}</strong>Use suggestion →</button>}
        <label>Paying customer<select value={customer} onChange={e=>{reset();choose(e.target.value);setTarget('')}}>
          <option value="">{info.accounts.length?'Choose a customer':'No open invoices in '+currency}</option>
          {info.accounts.map(a=><option key={a.id} value={a.id}>{a.name} · {money(a.total)} · {invoiceNo(a.invoices[0])}</option>)}</select></label>
        {account&&<label>Apply payment to<select value={target} onChange={e=>{reset();setTarget(e.target.value)}}>
          <option value="">Oldest due first · Split if needed</option>
          {possible.map(b=><option key={b.id} value={b.id}>{invoiceNo(b)} · {money(remaining(b))}</option>)}</select></label>}
        {account&&cents>0&&<div className="match-note">
          <strong>{account.name} · {money(cents)}</strong>
          {parts.map(p=><div className="shop-tools" key={p.bill.id}><span>{invoiceNo(p.bill)}<small>Left {money(remaining(p.bill)-p.amount)}</small></span><b>{money(p.amount)}</b></div>)}
          {left>0&&<p role="alert">{money(left)} unallocated. Check the payment date, amount and invoice selection.</p>}
          {parts.length>30&&<p role="alert">A payment can cover up to 30 invoices.</p>}
          {similar.length>0&&<p className="late">A payment for this amount and date already exists. Check its reference before continuing.</p>}
        </div>}
        <label className="check-label"><input type="checkbox" checked={review} disabled={!valid} onChange={e=>check(e.target.checked)}/>I checked the payer, reference and amounts against the payment record.</label>
        <button className="button primary" disabled={!valid||!review} onClick={apply}>Confirm match</button>
      </>}
      <ErrorMessage message={error}/>
    </fieldset>
    <section><h3>Payment history · {currency}</h3>
      {!recent.length&&<p>Recorded payments will appear here.</p>}
      {recent.map(r=><button className="ledger-line" key={r.id} onClick={()=>{const b=bills.find(b=>b.id===r.document_id);if(b)open(b)}}>
        <span>{invoiceNo(r)} · {customers.find(c=>c.id===r.customer_id)?.name}<small>{r.reference||'Manual entry'} · {dateText(r.payment_date)}</small></span><strong>{money(r.amount)}<small>{r.matched?'Matched':'Recorded'}</small></strong></button>)}
    </section>
  </>
}

type Schedule={owner:boolean;sender?:string;active:string[];log:Record<string,string>}
function Reminders({bills,customers,currency,workspace,today,selected,open}:Props&{selected:string}){
  const native=window.billpayDevice?.reminders
  const [status,update]=useState<Schedule>({owner:false,active:[],log:{}})
  const [message,tell]=useState(''),[error,warn]=useState('')
  const [busy,wait]=useState(false)
  const [sender,from]=useState(''),[key,setKey]=useState('')
  const {outstanding}=debts(bills,customers,currency,today)
  const [id,show]=useState(selected||outstanding[0]?.id||'')
  const b=outstanding.find(i=>i.id===id)??outstanding[0]
  const customer=customers.find(c=>c.id===b?.customer_id)
  const phone=customer?.phone.replace(/[^0-9]/g,'').replace(/^00/,'').replace(/^0/,'263')??''
  const text=b?reminder(b,amountText(remaining(b),currency),dateText(b.due_date)):''
  async function configure(action:string,extra:Record<string,string>={}){
    if(!native)return
    wait(true);warn('');tell('')
    try{
      update(await native({workspace,action,...extra}) as Schedule)
      if(action==='setup'){setKey('');from('')}
      if(action!=='read')tell('Reminder settings updated on this phone.')
    }catch(e){warn(e instanceof Error?e.message:'Check notification permission and email settings.')}
    finally{wait(false)}
  }
  useEffect(()=>{
    void configure('read')
    const resume=()=>{if(!document.hidden)void configure('read')}
    document.addEventListener('visibilitychange',resume)
    return ()=>document.removeEventListener('visibilitychange',resume)
  },[workspace,bills])
  return <>
    <section>
      <h3>Automatic reminders</h3>
      {native?<><p>Get a private daily alert on this phone when invoices are due or overdue. Android checks during the day, starting at 9 am Harare time.</p>
        <button className="button secondary" disabled={busy} onClick={()=>configure(status.owner?'mute':'alerts')}>{status.owner?'Turn off daily alerts':'Enable daily alerts'}</button>
        <details><summary>{status.sender?'Email sender · '+status.sender:'Set up automatic customer email'}</summary>
          <p>Use one sending phone per business. The schedule uses this phone’s balances, even when signed out. Sync payments before reminders run. Use only test recipients in this build.</p>
          {status.sender?<button className="button secondary" disabled={busy} onClick={()=>{if(window.confirm('Disconnect the sender and stop all automatic emails for this business?'))void configure('disconnect')}}>Disconnect email</button>:
            <div className="stack"><p>Use your verified Resend domain and a domain-restricted sending key. Your provider may charge for delivery. The key stays on this phone. Each invoice needs separate approval.</p>
              <a href="https://resend.com/api-keys" rel="noreferrer" className="text-button">Open Resend keys ↗</a>
              <label>Verified sender email<input type="email" autoComplete="off" value={sender} onChange={e=>from(e.target.value.trim())}/></label>
              <label>Sending-only key<input type="password" autoComplete="off" value={key} onChange={e=>setKey(e.target.value.trim())}/></label>
              <button className="button primary" disabled={busy||!sender||!key.startsWith('re_')} onClick={()=>configure('setup',{sender,key})}>Save sender</button>
            </div>}
        </details>
      </>:<p>Daily background alerts and automatic customer email are available on Android. You can review and share reminders here.</p>}
    </section>
    <Success message={message}/><ErrorMessage message={error}/>
    {!b?<section><h3>All clear in {currency}</h3><p>Unpaid invoices will appear here automatically.</p></section>:<>
      <fieldset disabled={busy} className="stack">
        <label>Reminder for<select value={b.id} onChange={e=>{show(e.target.value);tell('');warn('')}}>
          {outstanding.map(i=><option key={i.id} value={i.id}>{invoiceNo(i)} · {i.customer_name} · {when(i,today)}</option>)}
        </select></label>
        <button className="ledger-line" onClick={()=>open(b)}><span>{invoiceNo(b)}<small>{when(b,today)}</small></span><strong>{amountText(remaining(b),currency)}</strong></button>
        <p className="reminder-copy">{text}</p>
        <div className="share-line">
          {/^[1-9]\d{7,14}$/.test(phone)&&<a className="button secondary" rel="noreferrer" href={'https://wa.me/'+phone+'?text='+encodeURIComponent(text)}><MessageCircle size={16}/>WhatsApp</a>}
          {customer?.email&&<a className="button secondary" href={'mailto:'+encodeURIComponent(customer.email)+'?subject='+encodeURIComponent('Payment reminder '+invoiceNo(b))+'&body='+encodeURIComponent(text)}><Mail size={16}/>Email</a>}
          <button className="button secondary" onClick={async()=>{try{await navigator.clipboard.writeText(text);tell('Reminder copied.')}catch{warn('Select the message above to copy it.')}}}><Copy size={16}/>Copy</button>
        </div>
        <small>Review the recipient and send in your messaging app. Edit phone numbers and emails under Customers.</small>
        {native&&status.sender&&<>
          <strong>Automatic email</strong>
          <p>Starts on or after the due date, then weekly while unpaid. Up to four messages. The address, business name, customer name, invoice number, due date and balance go to Resend.</p>
          {status.log[b.id]&&<small>{status.log[b.id]}</small>}
          {status.active.includes(b.id)?<button className="button secondary" onClick={()=>configure('stop',{invoice:b.id})}>Stop automatic email</button>:
            customer?.email?<button className="button primary" onClick={()=>{
              if(window.confirm('Allow BillPay to email '+customer.email+' about '+invoiceNo(b)+' automatically? Confirm they agreed to these reminders.'))void configure('approve',{invoice:b.id,email:customer.email})
            }}>Schedule for {customer.email}</button>:<small>Add an email to this customer first.</small>}
        </>}
      </fieldset>
      <section><h3>Follow-up queue</h3>{outstanding.map(i=><button className="ledger-line" key={i.id} aria-pressed={b.id===i.id} onClick={()=>{show(i.id);tell('');warn('');document.querySelector('.collector fieldset')?.scrollIntoView({block:'center'})}}>
        <span>{i.customer_name}<small>{invoiceNo(i)} · {when(i,today)}</small></span>
        <strong>{amountText(remaining(i),currency)}<small>{status.active.includes(i.id)?'Scheduled':'Manual'}</small></strong></button>)}</section>
    </>}
  </>
}
