import {tables} from './records.mjs'
import {books} from '../src/books.ts'

export function validate(records){
  if(Object.keys(records).length!==4) throw Error()
  for(const [table,fields] of Object.entries(tables)){
    for(const row of records[table]){
      if(Object.keys(row).join(',')!==fields || Object.values(row).some(v=>typeof v!=='string'&&!Number.isSafeInteger(v))) throw Error()
    }
  }
  const revisions={USD:0,ZWG:0}
  for(const e of records.trade_events){
    if(!['USD','ZWG'].includes(e.currency)||e.revision!==++revisions[e.currency]) throw Error()
  }
  const customers=new Set(records.customers.map(c=>c.id))
  const paid=new Map()
  for(const d of records.documents){
    if(!customers.has(d.customer_id)||!['invoice','quote'].includes(d.kind)||!['USD','ZWG'].includes(d.currency)||
       d.total!==d.subtotal+d.tax||d.tax<0||d.subtotal<=0||d.paid<0||d.paid>d.total) throw Error()
    if(d.kind==='invoice') paid.set(d.id,0)
  }
  for(const p of records.payments){
    if(p.amount<=0||!paid.has(p.document_id)) throw Error()
    paid.set(p.document_id,paid.get(p.document_id)+p.amount)
  }
  for(const d of records.documents) if((paid.get(d.id)??0)!==d.paid) throw Error()
  for(const currency of ['USD','ZWG']){
    const events=records.trade_events.filter(e=>e.currency===currency)
    books({events,invoices:[],payments:[]})
  }
}

