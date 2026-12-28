import {cue} from './Feedback'
import { ProductLookup, isRetail } from './ProductLookup'
import { ArrowRight, Barcode, CircleCheck, Globe2, PlusCircle } from 'lucide-react'
import { DayReview, ProductInfo } from './CounterTools'
import { resolveCode } from './counter'
import { Advisor } from './Advisor'
import { ChartNoAxesCombined, ScanLine, RefreshCw, Minus, Plus, Package, ShoppingCart, Wallet, BookOpen, FlaskConical } from 'lucide-react'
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
  return <div>{error?<p role="alert">{error}</p>:<><div className="lens"><video ref={video} muted playsInline/><span aria-hidden="true"/></div><p>Centre one barcode in the frame. Move it away before scanning again.</p></>}
    <button className="button secondary" type="button" onClick={close}>Stop camera</button></div>
}

export function Shop({workspace}:{workspace:string}){
  const [blocked,block]=useState(false)
  const [currency,change]=useState<Currency>(()=>{
    try{return localStorage.getItem('trading:'+workspace)==='ZWG'?'ZWG':'USD'}catch{return 'USD'}
  })
  function switchCurrency(next:Currency){
    change(next)
    try{localStorage.setItem('trading:'+workspace,next)}catch{/* in-memory selection still works */}
  }
  return <div className="shop">
    <div className="shop-tools"><strong>Trading currency</strong><div className="currency-toggle">{currencies.map(c=><button key={c} 
      disabled={blocked} aria-pressed={currency===c} onClick={()=>switchCurrency(c)}>{c==='USD'?'USD':'ZiG'}</button>)}</div></div>
    <Register block={block} key={currency} workspace={workspace} currency={currency}/>
  </div>
}

const tabs=['Checkout','Buy stock','Expense','Books','Stock AI','FDMS practice'] as const
function Register({workspace,currency,block}:{workspace:string;currency:Currency;block:(value:boolean)=>void}){
  const url='/books/'+currency
  const [data,setData]=useState<Source>()
  const [error,warn]=useState('')
  const [notice,tell]=useState('')
  const [saving,lock]=useState(false)
  const [tab,select]=useState<typeof tabs[number]>('Checkout')
  const [filter,search]=useState('')
  const [code,enter]=useState('')
  const [online,setOnline]=useState(()=>{
    try{return localStorage.getItem('catalog:'+workspace)!=='off'}catch{return true}
  })
  function toggleLookup(){
    try{localStorage.setItem('catalog:'+workspace,online?'off':'on')}catch{/* session only */}
    setOnline(!online)
  }
  const [lookup,setLookup]=useState(false)
  const [lastScan,setScan]=useState('')
  const [formKey,resetForm]=useState(0)
  const [quote,setQuote]=useState({units:'',cost:'',price:''})
  const [cash,setCash]=useState('')
  const [changeDue,setChangeDue]=useState<number>()
  const [camera,show]=useState(false)
  const [cart,update]=useState<Line[]>([])
  const [pending,retry]=useState<{options:RequestInit;trade:Trade}>()
  const [lastCode,highlight]=useState('')
  const writing=useRef(false)
  const feedback=useRef<HTMLDivElement>(null)
  const info=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    if(camera&&lastScan)info.current?.scrollIntoView({block:'nearest'})
  },[lastScan,camera])
  const barcodeInput=useRef<HTMLInputElement>(null)
  useEffect(()=>{
    if(!camera&&(error||notice)) feedback.current?.scrollIntoView({block:'nearest'})
  },[error,notice,data])
  useEffect(()=>block(saving||!!pending||cart.length>0),[block,saving,pending,cart])
  const result=useMemo(()=>data && books(data),[data])
  const money=(n:number)=>amountText(n,currency)
  async function refresh(){
    lock(true)
    warn('')
    try{
      const next=await api<Source>(url,{},workspace)
      setData(next)
      return next
    }
    catch(e){warn(errorText(e))}
    finally{lock(false)}
  }
  useEffect(()=>{void refresh()},[workspace,url])
  if(!result || !data) return error?<p role="alert">{notice} {error} <button onClick={refresh}>Reload</button></p>:<p>Loading books…</p>
  const {stock,metrics,journal,cashbook,balances}=result
  const revision=data.events.length+1
  const product=stock.get(resolveCode(code,stock))
  const quotedPrice=parseAmount(quote.price)
  const quotedCost=parseAmount(quote.cost)
  const quotedUnits=Number(quote.units)
  const viewed=code?product:stock.get(lastScan)
  const inCart=cart.find(l=>l.code===viewed?.code)?.qty??0
  const total=cart.reduce((n,l)=>n+l.qty*(stock.get(l.code)?.price??0),0)
  const tendered=cash.trim()?parseAmount(cash):total
  const enough=Number.isFinite(tendered)&&tendered>=total
  function clearResult(){
    tell('')
    warn('')
    setScan('')
    setChangeDue(undefined)
  }
  function scan(raw:string,checkOnly=false){
    clearResult()
    const value=resolveCode(raw,stock)
    if(!/^[A-Za-z0-9._-]{1,64}$/.test(value)){
      enter('')
      warn('Unsupported code. Scan a product barcode or enter its SKU.')
      show(false)
      return
    }
    if(tab==='Buy stock'){restock(value);return}
    if(!stock.has(value)){
      enter(value)
      show(false)
      if(!online||!isRetail(value))warn('Unknown code in '+currencyLabel(currency)+'. Check the currency or register this product.')
      return
    }
    if(checkOnly){
      setScan(value)
      enter('')
    }else add(value)
  }
  function add(value:string){
    const item=stock.get(value)
    if(!item)return
    setChangeDue(undefined)
    setScan(value)
    tell('')
    enter('')
    const qty=cart.find(l=>l.code===value)?.qty??0
    if(qty>=item.qty){warn('No more units available for '+item.name);return}
    setCash('')
    update([...cart.filter(l=>l.code!==value),{code:value,qty:qty+1}])
    tell('Added '+item.name)
    warn('')
  }
  async function send(options:RequestInit,trade:Trade){
    if(writing.current) return
    writing.current=true
    show(false)
    lock(true)
    warn('')
    tell('')
    try{
      await api(url,options,workspace)
      if(trade.kind==='sale')cue('success')
    }catch(e){
      if(trade.kind==='sale')cue('error')
      if(!(e instanceof ApiError) || e.status>=500) retry({options,trade})
      else retry(undefined)
      warn(errorText(e))
      lock(false)
      writing.current=false
      return
    }
    retry(undefined)
    setScan('')
    setChangeDue(undefined)
    if(trade.kind==='sale'){
      setChangeDue(cash.trim()&&enough?tendered-total:undefined)
      setCash('')
      update([])
    }
    search('')
    enter('')
    setData(undefined)
    tell('Entry #'+revision+' accepted. Reload to verify before repeating it.')
    const next=await refresh()
    writing.current=false
    if(!next) return
    if(next.events[revision-1]?.payload!==JSON.stringify(trade)){
      tell('')
      warn('The saved entry could not be verified. Refresh before entering it again.')
      return
    }
    if(trade.kind==='purchase'){
      const saved=books(next).stock.get(trade.code)
      setQuote({units:'',cost:'',price:''})
      highlight(trade.code)
      tell('Added '+trade.qty+' × '+trade.name+' · '+saved?.qty+' in stock · '+currencyLabel(currency)+' · '+trade.code)
    }else tell('Saved entry #'+revision+'.')
  }
  function save(trade:Trade){
    void send(json({trade,revision,requestId:crypto.randomUUID()}),trade)
  }
  function restock(value:string){
    clearResult()
    enter(value)
    resetForm(n=>n+1)
    setQuote({units:'',cost:'',price:''})
    show(false)
    requestAnimationFrame(()=>barcodeInput.current?.scrollIntoView({block:'center'}))
  }
  const products=[...stock.values()].sort((a,b)=>Number(b.code===lastCode)-Number(a.code===lastCode))
  const visible=products.filter(p=>(p.name+' '+p.code).toLowerCase().includes(filter.trim().toLowerCase()))
  const icons=[ShoppingCart,Package,Wallet,BookOpen,ChartNoAxesCombined,FlaskConical]
  return <>
    <div className="shop-nav">{['Trading','Books & tools'].map((group,index)=>
    <div key={group}><span className="nav-group">{group}</span>
    <div className="tabs">{tabs.map((t,i)=>{
      if(Math.floor(i/3)!==index)return null
      const Icon=icons[i]
      return <button key={t} aria-pressed={tab===t}
        onClick={()=>{if(t!==tab){select(t);show(false);clearResult();search('');enter('');setQuote({units:'',cost:'',price:''});setLookup(false)}}} disabled={saving||!!pending}><Icon size={19}/>{t}</button>
    })}</div></div>)}</div>
    <div className="shop-tools"><h2>{tab}</h2><button className="text-button" disabled={saving||!!pending} onClick={()=>{show(false);void refresh()}}><RefreshCw size={15}/>Refresh</button></div>
    <div className="shop-feedback" ref={feedback}>
    {error && <strong role="alert">{error}</strong>}
    {notice && <strong role="status">{notice}</strong>}
    {changeDue!==undefined&&tab==='Checkout'&&<strong>Change to give · {money(changeDue)}</strong>}
    </div>
    {pending && <button className="button primary" disabled={saving} onClick={()=>send(pending.options,pending.trade)}>Retry the same entry safely</button>}
    {tab==='Stock AI'?<Advisor key={data.events.length} events={data.events} report={result} currency={currency} buy={value=>{
      select('Buy stock')
      restock(value)
    }}/>:tab==='FDMS practice'?<Practice currency={currency}/>:tab==='Books'?<>
      <DayReview journal={journal} money={money}/>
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
    </>:<fieldset disabled={saving||!!pending} className={'stack register-panel'+(tab==='Buy stock'?' receiving':'')}>
      {tab!=='Expense' && <>
        {tab==='Checkout'&&<div className="scan-switch" role="group" aria-label="Scan mode">
          {['Sell','Price check'].map((label,i)=><button type="button" key={label} aria-pressed={lookup===(i===1)}
            onClick={()=>{if(lookup!==(i===1)){show(false);clearResult();enter('');search('');setLookup(i===1)}}}>{label}</button>)}
        </div>}
        {lookup&&<small>Look up prices without changing the cart. Switch to Sell to finish a sale.</small>}
        {camera?<Camera close={()=>show(false)} scan={value=>scan(value,lookup)}/>:
          <button type="button" aria-label="Scan with camera" className="scan-action" onClick={()=>{clearResult();if(tab==='Checkout')enter('');show(true)}}>
            <span><ScanLine size={26}/></span><div>Scan with camera<small>{tab==='Buy stock'?'Find a product name':lookup?'Look up a price':'Add to the current sale'}</small></div><ArrowRight size={19}/>
          </button>}
        {viewed&&<div ref={info} style={{scrollMarginBottom:110}}><ProductInfo item={viewed} money={money} inCart={inCart} selling={tab==='Checkout'&&!lookup} owner={tab==='Buy stock'}/></div>}
        <div className="code-line">
          <label htmlFor="register-code">Barcode or SKU</label>
          <button className="catalog-toggle" type="button" aria-pressed={online} onClick={toggleLookup}><Globe2 size={14}/>Auto-name {online?'on':'off'}</button>
        </div>
        <div className="code-entry"><Barcode aria-hidden="true" size={21}/><input id="register-code" ref={barcodeInput} placeholder={tab==='Buy stock'?'Optional · Auto-create a code':'Scan or type a code'} value={code} maxLength={64}
          onChange={e=>{
            clearResult()
            const value=e.target.value.trim()
            if(stock.get(resolveCode(value,stock))!==product)setQuote({units:'',cost:'',price:''})
            enter(value)
          }}
          onKeyDown={e=>{if(e.key==='Enter'&&code){e.preventDefault();scan(code,lookup)}}}/></div>
        {tab==='Checkout'&&code&&!product&&<ProductLookup key={code} code={code} buying={false} online={online}/>}
        {tab==='Checkout'&&code&&!product&&/^[A-Za-z0-9._-]{1,64}$/.test(code)&&
          <button className="button secondary" onClick={()=>{select('Buy stock');restock(code);setLookup(false);search('')}}><PlusCircle size={17}/>Register this code in Buy stock</button>}
      </>}
      {tab==='Checkout'?<>
        <button type="button" className="button secondary" disabled={!code} onClick={()=>scan(code,lookup)}>{lookup?'Check price':'Add to cart'}</button>
        {!lookup&&<>
        <div className="basket">
          <h3>Current sale</h3>
          {!cart.length && <p>Scan a code or choose an item below.</p>}
          {cart.map(l=><div key={l.code} className="sale-line">
            <div><strong>{stock.get(l.code)?.name}</strong><small>{money(l.qty*(stock.get(l.code)?.price??0))}</small></div>
            <button type="button" aria-label={'Subtract '+l.code} onClick={()=>{clearResult();setCash('');update(cart.map(x=>x===l?{...l,qty:l.qty-1}:x).filter(x=>x.qty))}}><Minus size={16}/></button>
            <strong>{l.qty}</strong>
            <button type="button" aria-label={'Add '+l.code} onClick={()=>add(l.code)}><Plus size={16}/></button>
          </div>)}
          {cart.length>0&&<>
            <label>Cash received (optional)<input inputMode="decimal" onFocus={()=>show(false)} value={cash} placeholder="Leave blank for exact payment" onChange={e=>setCash(e.target.value)}/></label>
            {cash.trim()&&<strong className={enough?'change-ok':'plan-warning'} aria-live="polite">
              {!Number.isFinite(tendered)?'Enter a valid cash amount.':enough?'Change · '+money(tendered-total):'Still due · '+money(total-tendered)}
            </strong>}
          </>}
          <button className="button primary" disabled={!cart.length||!enough} onClick={()=>save({kind:'sale',lines:cart})}>Record sale · {money(total)}</button>
          <p>Paid sales only · No VAT or fiscal receipt. Don’t invoice the same sale again.</p>
        </div>
        </>}
        <h3>Products · {products.length}</h3>
        {!products.length?<p>Use Buy stock to register your first product.</p>:
          <input type="search" aria-label="Find product" placeholder="Search by product or code" value={filter} onChange={e=>search(e.target.value)}/>}
        {!!products.length && !visible.length && <p>No matching products.</p>}
        <div className="catalog">{visible.map(p=><button key={p.code} disabled={!lookup&&!p.qty} onClick={()=>{scan(p.code,lookup);if(lookup)requestAnimationFrame(()=>barcodeInput.current?.scrollIntoView({block:'center'}))}}>
          <div>{p.name}<small>{p.code} · {p.qty} left</small></div><strong>{money(p.price)}</strong></button>)}</div>
      </>:<><form className="stack" key={JSON.stringify([tab,revision,formKey,product?.code])} noValidate
        onInput={e=>{
          if(tab!=='Buy stock')return
          const fields=new FormData(e.currentTarget)
          setQuote({units:String(fields.get('qty')),cost:String(fields.get('cost')),price:String(fields.get('price'))})
        }} onSubmit={e=>{
        e.preventDefault()
        const values=new FormData(e.currentTarget)
        const field=(key:string)=>String(values.get(key)).trim()
        const name=field('name')
        function invalid(message:string,key:string){
          tell('')
          warn(message)
          const target=key==='code'?barcodeInput.current:valuesForm.querySelector<HTMLInputElement>('[name="'+key+'"]')
          target?.focus()
          feedback.current?.scrollIntoView({block:'nearest'})
        }
        const valuesForm=e.currentTarget
        if(!name) return invalid(tab==='Expense'?'Enter an expense description.':'Enter a product name.','name')
        if(tab==='Expense'){
          const amount=parseAmount(field('amount'))
          if(!(amount>0)) return invalid('Enter a positive expense amount, for example 2.50.','amount')
          save({kind:'expense',name,amount})
          return
        }
        if(code&&!/^[A-Za-z0-9._-]{1,64}$/.test(code)) return invalid('Use letters, numbers, dots, underscores or dashes for the code.','code')
        const qty=Number(field('qty')),cost=parseAmount(field('cost')),price=parseAmount(field('price'))
        if(!Number.isInteger(qty)||qty<1||qty>9999) return invalid('Enter 1 to 9,999 whole units.','qty')
        if(!(cost>0)) return invalid('Enter a positive cost per unit, for example 1.25.','cost')
        if(!(price>0)) return invalid('Enter a positive selling price, for example 2.50.','price')
        if(qty*cost>9999999999) return invalid('Purchase total exceeds the limit. Reduce the quantity.','qty')
        const matches=products.filter(p=>p.name.toLowerCase()===name.toLowerCase())
        if(!code&&matches.length>1) return invalid('Several products have this name. Select the correct code from Stock on hand.','code')
        const existing=code?product:matches[0]
        const sku=existing?.code||code||'SKU-'+crypto.randomUUID().slice(0,12).toUpperCase()
        save({kind:'purchase',code:sku,name:existing?.name??name,qty,cost,price})
      }}>
        {tab==='Expense'?<><label>Expense description<input required name="name" maxLength={100}/></label>
          <label>Amount paid<input required name="amount" inputMode="decimal"/></label></>:<>
          {product?<label>Product name<input name="name" required readOnly value={product.name}/></label>:
            <ProductLookup key={code} code={code} buying online={online}/>}
          <div className="receive-fields">
            <label>Units purchased<input name="qty" type="number" inputMode="numeric" placeholder="0" min="1" max="9999" required/></label>
            <label>Cost per unit<input name="cost" inputMode="decimal" placeholder="0.00" required/></label>
            <label>Selling price per unit<input name="price" inputMode="decimal" placeholder="0.00" required defaultValue={product?(product.price/100).toFixed(2):''}/></label>
          </div>
          {quotedCost>0&&quotedPrice>0&&<div className="price-preview" aria-live="polite">
            {Number.isInteger(quotedUnits)&&quotedUnits>0&&quotedUnits<=9999&&<strong>Purchase total · {money(quotedUnits*quotedCost)}</strong>}
            {quotedPrice>quotedCost&&<span className="margin-tag">{((quotedPrice-quotedCost)/quotedPrice*100).toFixed(1)}% margin</span>}
            <p className={quotedPrice<=quotedCost?'plan-warning':''}>{quotedPrice>quotedCost?
              money(quotedPrice-quotedCost)+' left per unit before other expenses.':quotedPrice===quotedCost?
              'This price only covers the purchase cost.':money(quotedCost-quotedPrice)+' loss per unit at this price.'}</p>
          </div>}
        </>}
        <button className="button primary" type="submit"><CircleCheck size={18}/>{saving?'Saving…':tab==='Expense'?'Record paid expense':'Record paid purchase'}</button>
        {tab==='Buy stock'&&online&&<small className="privacy-note">Auto-name sends new retail barcodes to BillPay and Open Food Facts. Your costs and prices stay out of the lookup.</small>}
      </form>
      {tab==='Buy stock' && <div className="stack stock-list">
        <h3>Stock on hand · {currencyLabel(currency)} · {products.length}</h3>
        {!products.length && <p>New products will appear here and at checkout.</p>}
        {products.length>0 && <input type="search" aria-label="Search stock" placeholder="Search name or code" value={filter} onChange={e=>search(e.target.value)}/>}
        {!visible.length&&!!products.length&&<p>No matching stock.</p>}
        <div className="catalog">{visible.map(p=><button key={p.code} type="button" aria-label={'Restock '+p.name+' '+p.code} onClick={()=>restock(p.code)}>
          <div>{p.name}<small>{p.code} · {p.qty} in stock</small></div><div>{money(p.price)}<small>Restock</small></div>
        </button>)}</div>
      </div>}
      </>}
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
