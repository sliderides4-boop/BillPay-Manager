import { ShoppingList } from './CounterTools'
import { useMemo, useState } from 'react'
import { ArrowRight, ChartNoAxesCombined } from 'lucide-react'
import { amountText, todayInHarare, type Currency } from './domain'
import { forecast, type Horizon } from './forecast'
import type { books, EventRow } from './books'

type Product=ReturnType<typeof forecast>[number]
type Money=(n:number)=>string
function advice(p:Product,money:Money,days:Horizon){
  switch(p.reason){
    case 'dates': return ['Check dates','Some entries are out of order or in the future. Check your phone date and records before ordering.']
    case 'price': {
      const diff=p.unitCost-p.price
      const basis=p.unitCost===p.lastCost?'last purchase cost':'average cost of remaining stock'
      return ['Check the price','Your price of '+money(p.price)+(diff?' is '+money(diff)+' below ':' only covers ')+
        'the '+basis+' of '+money(p.unitCost)+'. Check supplier prices and delivery costs before buying more.']
    }
    case 'idle': return ['Pause buying','No sales in '+(p.quiet===84?'at least ':'')+p.quiet+' days with stock. You have '+money(p.value)+' tied up here. Move it into view and ask customers why they pass it by.']
    case 'excess': return ['Use existing stock','You have over eight weeks of stock at the last four weeks’ average pace. Sell some of the '+money(p.value)+' already on your shelf before buying more.']
    case 'learning': return ['Still learning', (p.qty===0?'Sold out. Check for repeat requests before placing a large order. ':'Record every sale in Checkout. ')+
      'In the last 28 completed days, you had '+p.available+' days with stock and '+p.daysSold+' days with sales. Estimates start after 7 days with stock and 3 selling days.']
    case 'restock': return ['Consider '+p.order+' more','You have '+p.qty+' left. About '+p.expected+' may sell over '+days+' days. Buying the difference would cost about '+money(p.order*p.lastCost)+' at your last cost. Check for deliveries already on the way.']
    default: return ['Enough for now','Your '+p.qty+' units cover the estimate for '+days+' days. Keep money for bills and check again before your supplier’s next delivery.']
  }
}

export function Advisor({events,report,currency,buy}:{events:EventRow[];report:ReturnType<typeof books>;currency:Currency;buy:(code:string)=>void}){
  const [days,setDays]=useState<Horizon>(7)
  const [filter,setFilter]=useState('All')
  const [search,setSearch]=useState('')
  const today=todayInHarare()
  const list=useMemo(()=>forecast(events,report.stock,today,days),[events,report,today,days])
  const money:Money=n=>amountText(n,currency)
  const top=list[0]
  if(!top) return <section><h3>Start with one product</h3><p>Enter a purchase, then use Checkout for every sale. You’ll see popular products here as soon as you sell them.</p>
    <button className="button primary" onClick={()=>buy('')}>Add your first product</button></section>
  const datesOK=top.reason!=='dates'
  const orders=list.filter(p=>p.order>0), avoid=list.filter(p=>p.avoid)
  const choices=[['All',list],['Restock',orders],['Avoid buying',avoid]] as const
  const shown=(choices.find(([name])=>name===filter)?.[1]??list).filter(p=>
    (p.name+' '+p.code).toLowerCase().includes(search.trim().toLowerCase()))
  const earned=list.reduce((n,p)=>n+p.revenue-p.cost,0)
  const expenses=report.metrics['Operating expenses']
  const owed=report.metrics['Customers owe']
  const best=list.reduce((a,b)=>a.revenue-a.cost>=b.revenue-b.cost?a:b)
  return <div className="coach">
    <section className="leader">
      <strong><ChartNoAxesCombined size={18}/> Most sold · Last 28 days</strong>
      <h3>{!datesOK?'Check entry dates':top.sold28?top.name:'No recent sales'}</h3>
      <p>{!datesOK?'Forecasts paused until the dates are in order.':top.sold28?
        top.sold28+' sold · '+top.qty+' left · '+top.code:'Use Checkout to track which products sell.'}</p>
      <div className="plan"><span><b>{orders.length}</b> to restock</span><span><b>{avoid.length}</b> to review</span></div>
    </section>
    <section className="lesson"><h3>How is my shop doing?</h3>
      {best.revenue>best.cost&&best.code!==top.code&&<p><strong>{best.name}</strong> brought in the most after paying for the goods sold ({money(best.revenue-best.cost)}). Check how quickly it sells before buying more.</p>}
      <p>{earned<0?'Checkout sales fell '+money(-earned)+' short of what the goods cost. Review your prices first.':
        'After paying for the goods sold, checkout sales left '+money(earned)+'.'} You recorded {money(expenses)} in expenses.</p>
      {earned>expenses&&<p>That leaves {money(earned-expenses)} after recorded expenses. Set aside money for the next delivery and upcoming bills before taking money home.</p>}
      {!expenses&&<p>Use Expense to record costs like transport and rent. Leaving them out makes the shop look more profitable.</p>}
      {expenses>0&&earned<expenses&&<p>Checkout alone hasn’t covered those expenses. Review recurring costs and check what other income covers the gap.</p>}
      {owed>0&&<p>Customers still owe {money(owed)}. Check invoice due dates before counting on this money for stock.</p>}
      <small>All time · Excludes invoice sales and unrecorded costs. This is not your cash balance.</small>
    </section>
    <div className="horizon"><strong>Forecast</strong><div>{([7,14,30] as const).map(n=>
      <button key={n} aria-pressed={n===days} onClick={()=>setDays(n)}>{n} days</button>)}</div></div>
    <ShoppingList key={days} list={list} days={days} money={money} currency={currency}/>
    <div className="choices">{choices.map(([name,rows])=><button key={name} aria-pressed={filter===name}
      onClick={()=>setFilter(name)}>{name} · {rows.length}</button>)}</div>
    <input type="search" aria-label="Search forecasts" placeholder="Find a product or code" value={search} onChange={e=>setSearch(e.target.value)}/>
    <small>Ranked by units sold in 28 days, including today. Estimates assume stock is available. Check your budget first.</small>
    {!shown.length&&<p>{search?'No matching products.':filter==='Restock'?'No suggested orders. Check items still learning.':'No price or slow sales warnings yet.'}</p>}
    {shown.map(p=>{
      const [title,why]=advice(p,money,days)
      return <section key={p.code} className="insight">
        <div><h3>{p.name}</h3><small>{p.code}</small></div>
        <div className="figures">
          <span>Sold · 28d<b>{datesOK?p.sold28:'—'}</b></span>
          <span>In stock<b>{p.qty}</b></span>
          <span>Next {days} days<b>{p.expected===null?'—':'≈ '+p.expected}</b></span>
        </div>
        <div className={'reason '+(p.avoid?'caution':p.order?'order':'')}><strong>{title}</strong><p>{why}</p></div>
        {p.order>0&&<button className="text-button" onClick={()=>buy(p.code)}>Open Buy stock <ArrowRight size={16}/></button>}
        <details><summary>See the numbers</summary>
          <p>Last 28 completed days · {p.available} days with stock, {p.daysSold} with sales.</p>
          {p.expected!==null&&<p>{p.weekdayWeight?'The model learned from sales on matching weekdays and your recent average.':'The estimate uses your recent average on days with stock.'}</p>}
          <p>All time · {p.sold} sold for {money(p.revenue)}. Those goods cost {money(p.cost)}. {p.revenue<p.cost?'Loss':'Left'} before other expenses · {money(Math.abs(p.revenue-p.cost))}.</p>
        </details>
      </section>
    })}
    <details><summary>How Stock AI works</summary>
      <p>BillPay learns on this device from up to 84 completed days of Checkout history in this currency. It tests how well matching weekdays predicted past sales and blends that pattern with up to 14 recent days with stock.</p>
      <p>Days without stock are skipped. Closed days with stock count as zero sales. Missing entries, holidays, bulk orders and selling out early can change the estimate. Invoices don't track stock.</p>
      <p>Price warnings use the higher of the last unit cost and the average cost on hand, rounded up. Slow sales warnings start after 14 days with stock and no sales, or over eight weeks of supply. No orders are placed automatically.</p>
    </details>
  </div>
}
