import { ScanLine, RefreshCw, Minus, Plus, Package, ShoppingCart, Wallet, BookOpen, FlaskConical } from 'lucide-react'
import { useState, useEffect, useRef, useMemo } from 'react'
import { initialDevice, simulate, type Action } from './simulation'
import { api, json, errorText, ApiError } from './api'
import { currencies, currencyLabel, amountText, parseAmount, type Currency } from './domain'
import { books, type Trade, type Source, type Line } from './books'

type Detector = new () => { detect(video:HTMLVideoElement):Promise<{rawValue:string}[]> }
function Camera({scan,close}:{scan:(code:string)=>void; close:()=>void}) {
  const video=useRef<HTMLVideoElement>(null)
  const callback=useRef(scan)
  useEffect(()=>{callback.current=scan},[scan])
  const [error,setError]=useState('')
  useEffect(()=>{
    let stream:MediaStream|undefined, stopped=false, last='', absent=0
    let timer:number|undefined
    const release=()=>stream?.getTracks().forEach(track=>track.stop())
    async function start(){
      const DetectorClass=(window as unknown as {BarcodeDetector?:Detector}).BarcodeDetector
      if(!DetectorClass || !navigator.mediaDevices){
        setError('Live scanning needs a compatible browser and HTTPS or localhost. Enter the barcode below.')
        return
      }
      try{
        const reader=new DetectorClass()
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false})
        if(stopped || !video.current){release();return}
        video.current.srcObject=stream
        await video.current.play()
        async function frame(){
          if(stopped || !video.current) return
          const [hit]=await reader.detect(video.current)
          if(stopped) return
          if(hit){
            if(hit.rawValue!==last) callback.current(hit.rawValue)
            last=hit.rawValue
            absent=0
          }else if(++absent>=4) last=''
          timer=window.setTimeout(()=>void frame().catch(fail),220)
        }
        await frame()
      }catch{fail()}
    }
    function fail(){
      release()
      if(!stopped) setError('Camera unavailable. Check permissions or enter the barcode below.')
    }
    void start()
    return ()=>{stopped=true; window.clearTimeout(timer); release()}
  },[])
  return <div>{error?<p role="alert">{error}</p>:<><video ref={video} muted playsInline/><p>Move the barcode out of view before scanning it again.</p></>}
    <button className="button secondary" type="button" onClick={close}>Stop camera</button></div>
}

export function Shop({workspace}:{workspace:string}){
  const [blocked,block]=useState(false)
  const [currency,change]=useState<Currency>('USD')
  return <div className="shop">
    <div className="shop-tools"><strong>Trading currency</strong><div className="currency-toggle">{currencies.map(c=><button key={c} 
      disabled={blocked} aria-pressed={currency===c} onClick={()=>change(c)}>{c==='USD'?'USD':'ZiG'}</button>)}</div></div>
    <Register block={block} key={currency} workspace={workspace} currency={currency}/>
  </div>
}

const tabs=['Checkout','Buy stock','Expense','Books','FDMS practice'] as const
function Register({workspace,currency,block}:{workspace:string;currency:Currency;block:(value:boolean)=>void}){
  const url='/books/'+currency
  const [data,setData]=useState<Source>()
  const [error,warn]=useState('')
  const [notice,tell]=useState('')
  const [saving,lock]=useState(false)
  const [tab,select]=useState<typeof tabs[number]>('Checkout')
  const [filter,search]=useState('')
  const [code,enter]=useState('')
  const [camera,show]=useState(false)
  const [cart,update]=useState<Line[]>([])
  const [pending,retry]=useState<ReturnType<typeof json>>()
  useEffect(()=>block(saving||!!pending||cart.length>0),[block,saving,pending,cart])
  const result=useMemo(()=>data && books(data),[data])
  const money=(n:number)=>amountText(n,currency)
  async function refresh(){
    lock(true)
    warn('')
    try{setData(await api<Source>(url,{},workspace))}
    catch(e){warn(errorText(e))}
    finally{lock(false)}
  }
  useEffect(()=>{void refresh()},[workspace,url])
  if(!result || !data) return error?<p role="alert">{error} <button onClick={refresh}>Reload</button></p>:<p>Loading books…</p>
  const {stock,metrics,journal,cashbook,balances}=result
  const revision=data.events.length+1
  const product=stock.get(code)
  const total=cart.reduce((n,l)=>n+l.qty*(stock.get(l.code)?.price??0),0)
  function add(value:string){
    const item=stock.get(value)
    if(!item){enter(value);warn('Unknown code. Register it under Buy stock.');return}
    const qty=cart.find(l=>l.code===value)?.qty??0
    if(qty>=item.qty){warn('No more units available for '+item.name);return}
    update([...cart.filter(l=>l.code!==value),{code:value,qty:qty+1}])
    tell('Added '+item.name)
    warn('')
    enter('')
  }
  async function send(options:RequestInit){
    show(false)
    lock(true)
    warn('')
    tell('')
    try{
      await api(url,options,workspace)
    }catch(e){
      if(!(e instanceof ApiError) || e.status>=500) retry(options)
      else retry(undefined)
      warn(errorText(e))
      lock(false)
      return
    }
    retry(undefined)
    update([])
    enter('')
    setData(undefined)
    tell('Saved entry #'+revision+'.')
    await refresh()
  }
  function save(trade:Trade){
    void send(json({trade,revision,requestId:crypto.randomUUID()}))
  }
  const products=[...stock.values()]
  const visible=products.filter(p=>(p.name+' '+p.code).toLowerCase().includes(filter.trim().toLowerCase()))
  const icons=[ShoppingCart,Package,Wallet,BookOpen,FlaskConical]
  return <>
    <div className="tabs">{tabs.map((t,i)=>{
      const Icon=icons[i]
      return <button key={t} aria-pressed={tab===t}
        onClick={()=>{select(t);show(false);warn('');tell('')}} disabled={saving||!!pending}><Icon size={19}/>{t}</button>
    })}</div>
    <div className="shop-tools"><h2>{tab}</h2><button className="text-button" disabled={saving||!!pending} onClick={()=>{show(false);void refresh()}}><RefreshCw size={15}/>Refresh</button></div>
    {error && <strong role="alert">{error}</strong>}
    {notice && <strong role="status">{notice}</strong>}
    {pending && <button className="button primary" disabled={saving} onClick={()=>send(pending)}>Retry the same entry safely</button>}
    {tab==='FDMS practice'?<Practice currency={currency}/>:tab==='Books'?<>
      <h2>All-time results · {currencyLabel(currency)}</h2>
      <div className="shop-grid">{Object.entries(metrics).map(([label,value])=><article key={label}>{label}<h2>{money(value)}</h2></article>)}</div>
      <p>Profit uses recorded expenses and checkout costs only. Standard invoices have no item costs. Funds combine all payment methods and exclude opening balances.</p>
      <section><h2>Goods sold</h2>{!products.length && <p>No products recorded yet.</p>}{products.map(p=><p key={p.code}>{p.name} · {p.sold} {p.sold===1?'unit':'units'} · {money(p.revenue)} sales · {money(p.revenue-p.cost)} gross profit</p>)}</section>
      <details><summary>Trial balance</summary>{[...balances].map(([account,value])=><p key={account}>{account} · {money(Math.abs(value))} {value<0?'Cr':'Dr'}</p>)}</details>
      {['Cashbook','Journal'].map((title,i)=><details key={title}><summary>{title}</summary>{!(i?journal:cashbook).length && <p>No entries yet.</p>}
        {[...(i?journal:cashbook)].reverse().map((j,k)=><article key={k}>
          <small>{j.day} · {j.note}</small>
          <div>{i?'Dr '+j.debit+' / Cr '+j.credit:j.debit==='Funds'?'Received':'Paid out'} · <strong>{money(j.amount)}</strong></div>
        </article>)}</details>)}
    </>:<fieldset disabled={saving||!!pending} className="stack">
      {tab!=='Expense' && <>
        {camera?<Camera close={()=>show(false)} scan={value=>{
          if(tab==='Checkout') add(value)
          else {enter(value);show(false)}
        }}/>:<button className="button secondary" onClick={()=>show(true)}><ScanLine size={20}/>Scan with camera</button>}
        <label>Barcode or SKU<input value={code} maxLength={64} onChange={e=>enter(e.target.value.trim())}
          onKeyDown={e=>{if(e.key==='Enter'&&tab==='Checkout'){e.preventDefault();add(code)}}}/></label>
      </>}
      {tab==='Checkout'?<>
        <button className="button secondary" disabled={!code} onClick={()=>add(code)}>Add to cart</button>
        <div className="basket">
          <h3>Current sale</h3>
          {!cart.length && <p>Scan a code or choose an item below.</p>}
          {cart.map(l=><div key={l.code} className="sale-line">
            <div><strong>{stock.get(l.code)?.name}</strong><small>{money(l.qty*(stock.get(l.code)?.price??0))}</small></div>
            <button type="button" aria-label={'Subtract '+l.code} onClick={()=>update(cart.map(x=>x===l?{...l,qty:l.qty-1}:x).filter(x=>x.qty))}><Minus size={16}/></button>
            <strong>{l.qty}</strong>
            <button type="button" aria-label={'Add '+l.code} onClick={()=>add(l.code)}><Plus size={16}/></button>
          </div>)}
          <button className="button primary" disabled={!cart.length} onClick={()=>save({kind:'sale',lines:cart})}>Record sale · {money(total)}</button>
          <p>Paid sales only · No VAT or fiscal receipt. Don’t invoice the same sale again.</p>
        </div>
        <h3>Products · {products.length}</h3>
        {!products.length?<p>Use Buy stock to register your first product.</p>:
          <input type="search" aria-label="Find product" placeholder="Search by product or code" value={filter} onChange={e=>search(e.target.value)}/>}
        {!!products.length && !visible.length && <p>No matching products.</p>}
        <div className="catalog">{visible.map(p=><button key={p.code} disabled={!p.qty} onClick={()=>add(p.code)}>
          <div>{p.name}<small>{p.code} · {p.qty} left</small></div><strong>{money(p.price)}</strong></button>)}</div>
      </>:<form className="stack" key={tab+revision} onSubmit={e=>{
        e.preventDefault()
        const values=new FormData(e.currentTarget)
        const field=(key:string)=>String(values.get(key)).trim()
        const name=field('name')
        if(tab==='Expense') save({kind:'expense',name,amount:parseAmount(field('amount'))})
        else save({kind:'purchase',code,name,qty:Number(field('qty')),cost:parseAmount(field('cost')),price:parseAmount(field('price'))})
      }}>
        {tab==='Expense'?<><label>Expense description<input required name="name" maxLength={100}/></label>
          <label>Amount paid<input required name="amount" inputMode="decimal"/></label></>:<>
          <label>Product name<input key={product?.code??''} name="name" required readOnly={!!product} defaultValue={product?.name} maxLength={100}/></label>
          <label>Units purchased<input name="qty" type="number" min="1" max="9999" required/></label>
          <label>Cost per unit<input name="cost" inputMode="decimal" required/></label>
          <label>Selling price per unit<input key={product?.code??''} name="price" inputMode="decimal" required defaultValue={product?(product.price/100).toFixed(2):''}/></label>
        </>}
        <button className="button primary" disabled={tab==='Buy stock'&&!code}>Record paid {tab==='Expense'?'expense':'purchase'}</button>
      </form>}
    </fieldset>}
  </>
}

function Practice({currency}:{currency:Currency}){
  const [device,setDevice]=useState(initialDevice)
  const actions:[Action,string][]=[
    [device.online?'disconnect':'connect',device.online?'Simulate outage':'Reconnect and sync'],
    [device.open?'close':'open',device.open?'Close day':'Open day'],
    ['sale','Sample sale'],['credit','Credit latest sale'],['debit','Debit latest sale'],
  ]
  return <section>
    <strong>SIMULATION ONLY · NOT FISCAL</strong>
    <p>Practice with sample amounts. Nothing goes to ZIMRA or your books. Leaving this tab clears the session.</p>
    <h2>Day {device.day} · {device.open?'Open':'Closed'} · {device.online?'Online':'Offline'}</h2>
    <div className="shop-row">{actions.map(([action,title])=><button key={action} className="button secondary"
      disabled={simulate(device,action)===device} onClick={()=>setDevice(d=>simulate(d,action))}>{title}</button>)}</div>
    <p>Apply one sample adjustment per sale. Reconnect before closing. Opening another day clears these examples.</p>
    <strong>Day total · {amountText(device.receipts.reduce((sum,r)=>sum+r.amount,0),currency)}</strong>
    {device.receipts.map(r=><article key={r.number}>NOT FISCAL · #{r.number} · {r.adjusts?
      (r.amount<0?'Credit':'Debit')+' for #'+r.adjusts:'Sale'} · {amountText(r.amount,currency)} · {r.pending?'Queued':'Simulated sync'}</article>)}
  </section>
}
