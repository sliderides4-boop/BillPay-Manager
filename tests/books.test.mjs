import {test} from 'node:test'
import assert from 'node:assert/strict'
import {books} from '../src/books.ts'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'

const purchase={kind:'purchase',name:'Tea',code:'001',qty:2,cost:100,price:200}
const sale={kind:'sale',lines:[{code:'001',qty:1}]}
const run=(...trades)=>books({
  invoices:[{number:1,subtotal:1000,tax:155,issue_date:'2026-01-01'}],
  payments:[{number:1,amount:400,payment_date:'2026-01-02'}],
  events:trades.map(t=>({posted:'2026-01-03',payload:JSON.stringify(t)}))
})
test('settlements, VAT, stock cost and expenditure reconcile',()=>{
  const b=run(purchase,sale,{kind:'expense',name:'Rent',amount:50})
  assert.equal(b.metrics['Customers owe'],755)
  assert.equal(b.metrics['Estimated operating profit'],1050)
  assert.equal(b.metrics['Total paid out'],250)
  assert.equal(b.metrics['Net funds movement'],350)
  assert.equal(b.cashbook.length,4)
  assert.equal([...b.balances.values()].reduce((a,v)=>a+v,0),0)
})
test('weighted average releases all remaining cents',()=>{
  const b=run(purchase,{...purchase,qty:1,cost:101},sale,sale,sale)
  assert.equal(b.stock.get('001').value,0)
  assert.equal(b.metrics['Cost of sales'],301)
})
test('invalid cart, overselling and fractional cents fail',()=>{
  assert.throws(()=>run(sale))
  assert.throws(()=>run(purchase,sale,sale,sale))
  assert.throws(()=>run({...purchase,cost:0.01}))
  assert.throws(()=>run({...purchase,qty:-1}))
})
test('immutable revision and retry constraints are workspace scoped',()=>{
  const db=new DatabaseSync(':memory:')
  for(const file of ['0001_initial','0002_trade']) db.exec(readFileSync('migrations/'+file+'.sql','utf8'))
  db.exec("INSERT INTO owners VALUES('o','Test','test@example.test','s','h'); INSERT INTO businesses(id,owner_id,name) VALUES('a','o','A'),('b','o','B')")
  const add=db.prepare("INSERT INTO trade_events VALUES(?,?,?,?,'2026-01-01','{}') ON CONFLICT DO NOTHING")
  assert.equal(add.run('a','USD',1,'x').changes,1)
  assert.equal(add.run('a','USD',1,'y').changes,0)
  assert.equal(add.run('a','USD',2,'x').changes,0)
  assert.equal(add.run('a','ZWG',1,'z').changes,1)
  assert.equal(add.run('b','USD',1,'x').changes,1)
  assert.throws(()=>db.exec('DELETE FROM trade_events'))
  assert.throws(()=>db.exec('UPDATE trade_events SET revision=5'))
  db.close()
})

import {simulate,initialDevice} from '../src/simulation.ts'
test('training device holds offline receipts until reconnect and prevents duplicate adjustment',()=>{
  assert.equal(simulate(initialDevice,'sale'),initialDevice)
  const open=simulate(initialDevice,'open')
  assert.equal(simulate(open,'credit'),open)
  const offline=simulate(simulate(open,'disconnect'),'sale')
  const credit=simulate(offline,'credit')
  assert.equal(simulate(credit,'close'),credit)
  assert.equal(simulate(credit,'credit'),credit)
  assert.equal(credit.receipts[1].adjusts,1)
  const closed=simulate(simulate(credit,'connect'),'close')
  assert.equal(closed.open,false)
  assert.deepEqual(closed.receipts.map(r=>r.pending),[false,false])
  assert.equal(simulate(closed,'open').day,2)
})
