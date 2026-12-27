import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dailyTotals,resolveCode } from '../src/counter.ts'
import { books } from '../src/books.ts'

test('UPC and zero-prefixed EAN match in both directions only with a valid check digit',()=>{
  const upc='123456789012',ean='0'+upc
  assert.equal(resolveCode(upc,new Set([ean])),ean)
  assert.equal(resolveCode(ean,new Set([upc])),upc)
  assert.equal(resolveCode(ean,new Set([upc,ean])),ean)
  assert.equal(resolveCode('123456789013',new Set(['0123456789013'])),'123456789013')
  assert.equal(resolveCode(' 001 ',new Set(['1'])),'001')
})
test('daily summary separates spending on stock, inventory cost and invoice collections',()=>{
  const posted='2026-12-27'
  const events=[
    {kind:'purchase',code:'ABC',name:'Tea',qty:10,cost:100,price:250},
    {kind:'sale',lines:[{code:'ABC',qty:3}]},
    {kind:'expense',name:'Delivery',amount:150},
  ].map(t=>({posted,payload:JSON.stringify(t)}))
  const {journal}=books({events,
    invoices:[{issue_date:posted,number:1,subtotal:2000,tax:310}],
    payments:[{payment_date:posted,number:1,amount:200},{payment_date:'2026-12-28',number:1,amount:101}]})
  assert.deepEqual(dailyTotals(journal,posted),{sales:750,cost:300,purchases:1000,expenses:150,collected:200,net:-200,result:300})
  assert.equal(dailyTotals(journal,'2026-12-28').net,101)
  assert.equal(dailyTotals(journal,'2026-12-26').net,0)
})
