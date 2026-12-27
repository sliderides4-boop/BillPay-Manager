import type { books } from './books'
type Report = ReturnType<typeof books>

// Some readers return a UPC-A as an EAN-13 with a leading zero.
// Never drop arbitrary zeros from an internal SKU or override an exact match.
export function resolveCode(raw:string, stock:Pick<Report['stock'],'has'>) {
  const code=raw.trim()
  if(stock.has(code)||! /^(?:\d{12}|0\d{12})$/.test(code)) return code
  const upc=code.slice(-12)
  const checksum=[...upc].reduce((sum,digit,i)=>sum+Number(digit)*(i%2?1:3),0)
  const alt=code.length===12?'0'+upc:upc
  return checksum%10===0 && stock.has(alt)?alt:code
}

export function dailyTotals(journal:Report['journal'],day:string) {
  let sales=0,cost=0,expenses=0,purchases=0,collected=0
  for(const row of journal){
    if(row.day!==day)continue
    if(row.debit==='Funds'&&row.credit==='Sales') sales+=row.amount
    if(row.debit==='Cost of sales') cost+=row.amount
    if(row.debit==='Expenses') expenses+=row.amount
    if(row.debit==='Inventory') purchases+=row.amount
    if(row.credit==='Receivables'&&row.debit==='Funds') collected+=row.amount
  }
  return {sales,cost,expenses,purchases,collected,net:sales+collected-expenses-purchases,
    result:sales-cost-expenses}
}
