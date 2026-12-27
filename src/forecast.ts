import type { books, EventRow, Trade } from './books'

type Stock = ReturnType<typeof books>['stock']
type Day = { bought:number; sold:number }
type History = { days:Map<number,Day>; lastCost:number }
export type Horizon = 7 | 14 | 30
const dayNumber=(date:string)=>Date.parse(date+'T00:00:00Z')/86400000
const sum=(values:number[])=>values.reduce((a,b)=>a+b,0)

// Each sample ends before the target day. Null means unavailable, zero means
// available with no recorded sale. Fit a constrained least-squares blend per SKU.
function estimate(history:(number|null)[], horizon:Horizon){
  function features(end:number){
    const recent:number[]=[], weekday:number[]=[]
    for(let i=end-1;i>=0 && end-i<=28;i--){
      const units=history[i]
      if(units===null) continue
      if(recent.length<14) recent.push(units)
      if((end-i)%7===0) weekday.push(units)
    }
    const base=sum(recent)/Math.max(1,recent.length)
    return {base,delta:weekday.length>=2?sum(weekday)/weekday.length-base:0}
  }
  let cross=0, squares=0, samples=0
  for(let i=14;i<history.length;i++){
    const actual=history[i]
    if(actual===null) continue
    const {base,delta}=features(i)
    if(delta===0) continue
    cross+=delta*(actual-base)
    squares+=delta*delta
    samples++
  }
  // Shrink the weekday effect toward the recent average with few examples.
  const weight=samples<7?0:Math.max(0,Math.min(1,cross/squares))*samples/(samples+7)
  const end=history.length
  const {base}=features(end)
  let total=0
  for(let offset=0;offset<horizon;offset++){
    const likeDays:number[]=[]
    for(let i=end-7+offset%7;i>=end-28;i-=7){
      const n=history[i]
      if(n!==null) likeDays.push(n)
    }
    total+=likeDays.length>=2?base*(1-weight)+weight*sum(likeDays)/likeDays.length:base
  }
  return {expected:Math.round(total),weekdayWeight:weight}
}

export function forecast(events:EventRow[],stock:Stock,today:string,horizon:Horizon){
  const now=dayNumber(today)
  const records=new Map<string,History>()
  let datesOK=Number.isInteger(now), previous=-Infinity
  function record(code:string,age:number,bought:number,sold:number,cost?:number){
    let item=records.get(code)
    if(!item){item={days:new Map(),lastCost:0};records.set(code,item)}
    if(cost!==undefined) item.lastCost=cost
    if(age>84) return
    const day=item.days.get(age)??{bought:0,sold:0}
    day.bought+=bought
    day.sold+=sold
    item.days.set(age,day)
  }
  for(const row of events){
    const day=dayNumber(row.posted), age=now-day
    if(!Number.isInteger(age)||age<0||day<previous) datesOK=false
    previous=day
    const t:Trade=JSON.parse(row.payload)
    if(t.kind==='purchase') record(t.code,age,t.qty,0,t.cost)
    if(t.kind==='sale') for(const line of t.lines) record(line.code,age,0,line.qty)
  }
  return [...stock.values()].map(p=>{
    const {days,lastCost}=records.get(p.code)!
    // Walk back from current inventory to include items bought before the window.
    let left=p.qty, sold28=0, quiet=0, saleSeen=false
    const history:(number|null)[]=[]
    for(let age=0;age<=84;age++){
      const {bought,sold}=days.get(age)??{bought:0,sold:0}
      if(age<28) sold28+=sold
      if(sold) saleSeen=true
      if(age>0){
        const available=left>0||sold>0
        history.push(available?sold:null)
        if(!saleSeen&&available) quiet++
      }
      left+=sold-bought
    }
    history.reverse()
    const recent=history.slice(-28).filter((n):n is number=>n!==null)
    const daysSold=recent.filter(x=>x>0).length
    const ready=datesOK&&recent.length>=7&&daysSold>=3&&quiet<14
    const model=ready?estimate(history,horizon):null
    const expected=model?.expected??null
    const cost=p.qty?Math.max(lastCost,Math.ceil(p.value/p.qty)):lastCost
    const reason=!datesOK?'dates':p.price<=cost?'price':
      quiet>=14&&p.qty>0?'idle':!ready?'learning':
      p.qty>0 && p.qty>2*sum(recent)*28/recent.length?'excess':
      expected!==null && expected>p.qty?'restock':'enough'
    const avoid=reason==='price'||reason==='idle'||reason==='excess'
    const order=reason==='restock'?expected!-p.qty:0
    return {...p,reason,avoid,sold28,quiet,daysSold,available:recent.length,
      expected,order,lastCost,unitCost:cost,weekdayWeight:model?.weekdayWeight??0}
  }).sort((a,b)=>b.sold28-a.sold28||b.sold-a.sold||a.code.localeCompare(b.code))
}
