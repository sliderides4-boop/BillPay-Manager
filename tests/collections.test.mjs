import assert from 'node:assert/strict'
import {test} from 'node:test'
import {allocate,debts,suggest,parseStatement} from '../src/collections.ts'

const day='2026-03-05'
const bills=['2026-01-01','2026-02-01','2026-03-01','2026-03-05','2026-03-10'].map((due_date,i)=>({
  number:i+1,id:'i'+i,customer_id:i===4?'b':'a',currency:'USD',total:1000,paid:100*i,kind:'invoice',issue_date:'2026-01-01',due_date
}))
test('aging counts each balance exactly once and excludes paid documents, other currencies and quotations',()=>{
  const extra=[{currency:'ZWG'},{kind:'quote'},{paid:1000}].map(v=>({...bills[0],...v}))
  const info=debts([...extra,...bills],[],'USD',day)
  assert.deepEqual(info.buckets,[600,700,800,900,1000])
  assert.equal(info.total,4000)
  assert.equal(info.overdue,2700)
  assert.equal(info.accounts.length,2)
  assert.equal(info.accounts[0].total,3400)
})
test('matching prioritises invoice number, never guesses between ties or uses later invoices',()=>{
  assert.equal(suggest(bills,800,day,'INV-0001').number,1)
  assert.equal(suggest(bills,800,day,'').number,3)
  assert.equal(suggest([...bills,bills[2]],800,day,''),undefined)
  assert.equal(suggest(bills,800,'2025-12-31','INV-0001'),undefined)
  assert.deepEqual(allocate(bills,1250).parts.map(p=>p.amount),[1000,250])
  assert.equal(allocate(bills,4500).left,500)
})
test('statement rejects duplicate references, negative, invalid or future credits and mixed currencies',()=>{
  const parse=s=>parseStatement('date,currency,amount,reference,memo\n'+s,'USD',day)
  const row='2026-01-13,USD,20.30,T123,INV-0001'
  assert.equal(parse(row)[0].amount,'20.30')
  for(const invalid of [row+'\n'+row.toLowerCase().replace('usd','USD'),row.replace('USD','ZWG'),row.replace('20.30','-5'),row.replace('01-13','02-30'),row.replace('01-13','05-01')])
    assert.throws(()=>parse(invalid))
})
