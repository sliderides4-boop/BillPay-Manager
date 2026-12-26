export type Line = { code:string; qty:number }
export type Trade =
  | { kind:'purchase'; code:string; name:string; qty:number; cost:number; price:number }
  | { kind:'expense'; name:string; amount:number }
  | { kind:'sale'; lines:Line[] }
export type EventRow = { posted:string; payload:string }
export type Source = { events:EventRow[]
  invoices:{number:number; issue_date:string; subtotal:number; tax:number}[]
  payments:{number:number; payment_date:string; amount:number}[] }
type Product = { code:string; name:string; qty:number; value:number; price:number; sold:number; revenue:number; cost:number }
type Posting = { day:string; note:string; debit:string; credit:string; amount:number }

export class TradeError extends Error {}
function check(ok:boolean, reason:string) {
  if (!ok) throw new TradeError(reason)
}
function positive(n:number, max=9999999999) {
  check(Number.isSafeInteger(n) && n>0 && n<=max,'Check the amount or quantity.')
}
function barcode(s:string) {
  check(typeof s==='string' && /^[A-Za-z0-9._-]{1,64}$/.test(s),'Enter a valid product code.')
}
function label(s:string) {
  check(typeof s==='string' && !!s.trim() && s.length<=100,'Enter a name up to 100 characters.')
}

// Replay one business and currency. Each posting represents both sides of a journal entry.
export function books({events,invoices,payments}:Source) {
  const stock = new Map<string,Product>()
  const journal:Posting[]=[]
  const balances = new Map<string,number>()
  const balance = (key:string)=>balances.get(key) ?? 0
  function post(day:string,note:string,debit:string,credit:string,amount:number) {
    if(amount===0) return
    positive(amount)
    balances.set(debit,balance(debit)+amount)
    balances.set(credit,balance(credit)-amount)
    check([balance(debit),balance(credit)].every(Number.isSafeInteger),'Account limit exceeded.')
    journal.push({day,note,debit,credit,amount})
  }
  for(const i of invoices){
    const ref='Invoice '+i.number
    post(i.issue_date,ref,'Receivables','Sales',i.subtotal)
    post(i.issue_date,ref,'Receivables','VAT payable',i.tax)
  }
  for(const p of payments) post(p.payment_date,'Invoice '+p.number,'Funds','Receivables',p.amount)
  events.forEach(({posted,payload},index)=>{
    const t:Trade=JSON.parse(payload)
    const ref='#'+(index+1)+' · '
    if(t.kind==='expense'){
      label(t.name)
      positive(t.amount)
      post(posted,ref+t.name,'Expenses','Funds',t.amount)
    } else if(t.kind==='purchase'){
      barcode(t.code)
      label(t.name)
      positive(t.qty,9999)
      positive(t.price)
      positive(t.cost)
      const total=t.cost*t.qty
      positive(total)
      const p=stock.get(t.code) ?? {code:t.code,name:t.name,value:0,qty:0,price:t.price,sold:0,revenue:0,cost:0}
      check(p.name===t.name,'This code already belongs to '+p.name+'.')
      p.value+=total
      p.qty+=t.qty
      p.price=t.price
      stock.set(t.code,p)
      post(posted,ref+p.name+' × '+t.qty,'Inventory','Funds',total)
    } else {
      check(t.kind==='sale' && Array.isArray(t.lines) && t.lines.length>0 && t.lines.length<=100,'Check your cart.')
      let total=0
      for(const line of t.lines){
        if(!line) throw new TradeError('Invalid cart line.')
        const {code,qty}=line
        barcode(code)
        positive(qty,9999)
        const p=stock.get(code)
        if(!p || qty>p.qty) throw new TradeError('Insufficient stock for '+code+'.')
        // Allocate remaining cost exactly when the final unit is sold.
        const cost=Number((BigInt(p.value)*BigInt(qty)+BigInt(Math.floor(p.qty/2)))/BigInt(p.qty))
        const amount=p.price*qty
        total+=amount
        positive(total)
        p.qty-=qty
        p.value-=cost
        p.sold+=qty
        p.revenue+=amount
        p.cost+=cost
        const note=ref+p.name+' × '+qty
        post(posted,note,'Funds','Sales',amount)
        post(posted,note,'Cost of sales','Inventory',cost)
      }
    }
  })
  journal.sort((a,b)=>a.day.localeCompare(b.day))
  const cashbook=journal.filter(j=>j.debit==='Funds'||j.credit==='Funds')
  const revenue=0-balance('Sales'), cost=balance('Cost of sales'), expenses=balance('Expenses')
  const spent=cashbook.reduce((sum,j)=>sum+(j.credit==='Funds'?j.amount:0),0)
  check([spent,revenue-cost-expenses].every(Number.isSafeInteger),'Report limit exceeded.')
  return {stock,journal,cashbook,balances,metrics:{
    'Sales excluding VAT':revenue,'Cost of sales':cost,'Operating expenses':expenses,
    'Estimated operating profit':revenue-cost-expenses,'Total paid out':spent,
    'Net funds movement':balance('Funds'),'Inventory at cost':balance('Inventory'),
    'Customers owe':balance('Receivables'),'Invoice VAT':0-balance('VAT payable'),
  }}
}
