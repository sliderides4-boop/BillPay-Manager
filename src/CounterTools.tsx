import { useMemo, useState } from 'react'
import { ClipboardList, ScanLine } from 'lucide-react'
import { todayInHarare, parseAmount, currencyLabel, type Currency } from './domain'
import type { books } from './books'
import type { forecast, Horizon } from './forecast'
import { dailyTotals } from './counter'

type Report=ReturnType<typeof books>
type Money=(cents:number)=>string
type Item=ReturnType<typeof forecast>[number]

export function ProductInfo({item,money,inCart,selling,owner}:{
  item:ReturnType<Report['stock']['get']>;money:Money;inCart:number;selling:boolean;owner:boolean
}){
  if(!item) return null
  const remaining=item.qty-inCart
  return <div className="product-info" aria-live="polite" aria-atomic="true">
    <div className="shop-tools"><span><ScanLine size={16}/> {item.code}</span>
      <span className={item.qty?'available':'sold-out'}>{item.qty?item.qty+' in stock':'Sold out'}</span></div>
    <h3>{item.name}</h3>
    <div className="unit-price">{money(item.price)} <small>each</small></div>
    {selling&&inCart>0&&<p>{inCart} in cart · {money(inCart*item.price)} · {remaining} left after sale</p>}
    {owner&&<p>{item.sold} sold in total{item.qty>0?' · Average unit cost '+money(Math.round(item.value/item.qty)):''}</p>}
  </div>
}

export function DayReview({journal,money}:{journal:Report['journal'];money:Money}){
  const today=todayInHarare()
  const [day,choose]=useState(today)
  const d=useMemo(()=>dailyTotals(journal,day),[journal,day])
  return <section className="daily stack">
    <div className="shop-tools"><h3>Daily summary</h3><button className="text-button" onClick={()=>choose(today)}>Today</button></div>
    <label>Trading date<input type="date" value={day} max={today} onChange={e=>choose(e.target.value)}/></label>
    {!day||day>today?<p>Choose today or an earlier date.</p>:<>
      <div className="shop-grid">
        <article>Checkout sales<h2>{money(d.sales)}</h2></article>
        <article>Money in less money out<h2>{money(d.net)}</h2></article>
      </div>
      <details><summary>Where did the money go?</summary>
        {Object.entries({'Invoice payments received':d.collected,'Stock bought':d.purchases,'Expenses paid':d.expenses,
          'Cost of goods sold at checkout':d.cost,'Checkout sales less goods sold and expenses':d.result})
          .map(([label,value])=><p key={label} className="shop-tools"><span>{label}</span><strong>{money(value)}</strong></p>)}
        <p>Money in includes checkout sales and invoice payments. Money out includes stock purchases and expenses. The last figure counts only the cost of stock sold and excludes invoice sales.</p>
      </details>
      <small>All payment methods combined. Excludes opening balances.</small>
    </>}
  </section>
}

export function ShoppingList({list,days,money,currency}:{list:Item[];days:Horizon;money:Money;currency:Currency}){
  const [draft,setDraft]=useState<Map<string,string>>(()=>new Map(list.filter(p=>p.order>0).map(p=>[p.code,String(p.order)])))
  const [budget,setBudget]=useState('')
  const [message,notify]=useState('')
  const rows=list.filter(p=>draft.has(p.code))
  const remaining=list.filter(p=>!draft.has(p.code))
  function change(code:string,qty?:string){
    const next=new Map(draft)
    if(qty===undefined)next.delete(code)
    else next.set(code,qty)
    setDraft(next)
    notify('')
  }
  const units=(p:Item)=>Number(draft.get(p.code))
  const valid=rows.every(p=>Number.isSafeInteger(units(p))&&units(p)>0&&units(p)<=9999)
  const cost=rows.reduce((sum,p)=>sum+units(p)*p.lastCost,0)
  const ready=valid&&Number.isSafeInteger(cost)
  const difference=parseAmount(budget)-cost
  const text=['Shopping list · '+currencyLabel(currency),...rows.map(p=>units(p)+' × '+p.name+' ('+p.code+')')].join('\n')
  async function copy(){
    try{await navigator.clipboard.writeText(text);notify('List copied without costs or budget.')}
    catch{notify('Select the list below and copy it manually.')}
  }
  return <details className="buy-plan">
    <summary><ClipboardList size={18}/> Shopping list · {rows.length}{ready?' · '+money(cost):''}</summary>
    <div className="stack">
      <p>Starts with the {days}-day restock suggestions at your last purchase prices. Copy before changing the forecast, refreshing or leaving. This draft does not record purchases.</p>
      {rows.map(p=><div key={p.code} className="plan-item">
        <div><strong>{p.name}</strong><small>{p.code} · {money(p.lastCost)} each</small>
          {p.avoid&&<small className="plan-warning">Review the buying warning first.</small>}</div>
        <input aria-label={'Order quantity '+p.code} type="number" inputMode="numeric" min="1" max="9999" value={draft.get(p.code)} onChange={e=>change(p.code,e.target.value)}/>
        <button className="text-button" aria-label={'Remove from list '+p.code} onClick={()=>change(p.code)}>Remove</button>
      </div>)}
      {remaining.length>0&&<label>Add a product<select value="" onChange={e=>{if(e.target.value)change(e.target.value,'1')}}>
        <option value="">Choose product</option>
        {remaining.map(p=><option key={p.code} value={p.code}>{p.name} · {p.code} · {p.qty} left</option>)}
      </select></label>}
      {rows.length>0&&<>
        <label>Buying budget (optional)<input inputMode="decimal" placeholder="0.00" value={budget} onChange={e=>setBudget(e.target.value)}/></label>
        {!ready?<p role="alert">Use 1 to 9,999 whole units per product and keep the total within range.</p>:<>
          <strong>Estimated cost · {money(cost)}</strong>
          {budget.trim()&&<strong className={difference<0?'plan-warning':''}>{!Number.isFinite(difference)?'Check the budget amount.':
            difference<0?'Over budget by '+money(-difference):money(difference)+' remaining'}</strong>}
          <button className="button secondary" onClick={copy}>Copy shopping list</button>
          {message&&<><small aria-live="polite">{message}</small><textarea readOnly aria-label="Shopping list text" rows={4} value={text} onFocus={e=>e.target.select()}/></>}
        </>}
      </>}
    </div>
  </details>
}
