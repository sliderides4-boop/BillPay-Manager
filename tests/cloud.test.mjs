import './linkwa.test.mjs'
import './smilepay.test.mjs'
import './fdms.test.mjs'
import './catalog.test.mjs'
import {localWorker} from './local-worker.mjs'
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {generateKeyPairSync,randomBytes,verify,createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {sandbox} from '../cloud/zimra.mjs'
import {service} from '../cloud/service.mjs'
import {readFileSync} from 'node:fs'
import {exportRecords,importRecords} from '../cloud/records.mjs'
import {exchange} from '../mobile/cloud.js'
import init from '../mobile/node_modules/sql.js/dist/sql-wasm.js'

const key=randomBytes(32).toString('hex')
const name='Test studio'
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048})
const now=new Date(Date.now()+7200000).toISOString().slice(0,10)
const bill={id:'d',kind:'invoice',paid:1155,total:1155,subtotal:1000,tax:155,vat:1,currency:'USD',number:1,issue_date:now,
  items:JSON.stringify([{description:'Sample',quantity:2,unitPrice:500}])}

test('sandbox lifecycle signs receipt and day and stops on uncertain delivery',async()=>{
  const db=new DatabaseSync(':memory:')
  db.exec('CREATE TABLE operations(id TEXT PRIMARY KEY,day INTEGER,kind TEXT,request TEXT,response TEXT)')
  const env={FDMS_ID:'321',FDMS_HS:'12345678',FDMS_TIN:'test',FDMS_TAX_ID:'1'}
  let open=false,globalNo=0,attempts=0
  const transport={key:privateKey,async send(method,data){
    if(method==='GetStatus') return {fiscalDayStatus:open?'FiscalDayOpened':'FiscalDayClosed',lastFiscalDayNo:open?1:0,lastReceiptGlobalNo:globalNo}
    if(method==='OpenDay'){open=true;return {fiscalDayNo:1}}
    if(method==='GetConfig')return {taxPayerTIN:'test',applicableTaxes:[{taxID:1,taxPercent:15.5,taxValidFrom:'2020-01-01'}]}
    if(method==='SubmitReceipt'){
      attempts++
      if(attempts>1) throw Error('timeout')
      const r=data.receipt
      const text='321FISCALINVOICEUSD1'+r.receiptDate+'115515.501551155'
      assert.equal(r.receiptDeviceSignature.hash,createHash('sha256').update(text).digest('base64'))
      assert.ok(verify('sha256',Buffer.from(text),publicKey,Buffer.from(r.receiptDeviceSignature.signature,'base64')))
      globalNo++
      return {receiptID:42,receiptServerSignature:{signature:'mock'}}
    }
    if(method==='CloseDay'){
      assert.equal(data.receiptCounter,1)
      assert.deepEqual(data.fiscalDayCounters.map(c=>c.fiscalCounterValue),[11.55,1.55,11.55])
      return {operationID:'ok'}
    }
    throw Error()
  }}
  const call=(a,d=bill)=>sandbox(db,env,a,d,transport)
  await assert.rejects(call('submit'))
  await call('open')
  await assert.rejects(call('submit',{...bill,paid:1}))
  assert.match(await call('submit'),/42/)
  await assert.rejects(call('submit'))
  assert.equal(attempts,1)
  await call('close')
  await assert.rejects(call('submit',{...bill,id:'e'}))
  db.exec("DELETE FROM operations WHERE kind='CloseDay'")
  await assert.rejects(call('submit',{...bill,id:'f'}),/timeout/)
  await assert.rejects(call('submit',{...bill,id:'f'}))
  assert.equal(attempts,2)
  db.close()
})

for(const backend of ['Node','D1']) test(backend+' exchanges isolated records and rejects concurrent edits',async t=>{
  let base
  if(backend==='D1') base=await localWorker(t,{name,key})
  else {
  const server=service({BILLPAY_TOKEN:key,BILLPAY_NAME:name,BILLPAY_DB:':memory:'})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>server.close())
  base='http://127.0.0.1:'+server.address().port
  }
  if(backend==='D1'){assert.equal((await fetch(base+'/health')).status,200);assert.equal((await fetch(base+'/billpay/v1/head',{method:'POST'})).status,403)}
  const original=globalThis.fetch
  t.after(()=>{globalThis.fetch=original})
  globalThis.fetch=(url,options)=>original(url.replace('https://sync.example.test',base),options)
  const SQL=await init()
  function device(id){
    const db=new SQL.Database()
    db.run('PRAGMA foreign_keys=ON')
    for(const file of ['0001_initial','0002_trade']) db.exec(readFileSync('migrations/'+file+'.sql','utf8'))
    db.run("INSERT INTO owners VALUES('o','Owner','o@example.test','salt','hash')")
    db.run("INSERT INTO businesses(id,owner_id,name) VALUES(?,'o',?),('other','o','Hidden')",[id,name])
    db.run("INSERT INTO sessions VALUES(?,'o',9999999999)",[createHash('sha256').update(id).digest('hex')])
    db.run("INSERT INTO customers VALUES('hidden','other','Hidden','','','','2026-01-01')")
    const sync=(secret=key)=>exchange(db,id,{workspace:id,endpoint:'https://sync.example.test',secret,command:'sync'})
    return {db,sync}
  }
  const a=device('a'),b=device('b')
  a.db.run("INSERT INTO customers VALUES('c','a','Amy','','','','2026-01-01')")
  a.db.run("INSERT INTO documents VALUES('d','a','c','invoice',1,'USD','2026-01-01','2026-01-01','Test studio','Amy','','','[]','',100,0,0,100,0,'req','hash')")
  a.db.run("INSERT INTO payments VALUES('p','a','d',30,'2026-01-01','','pay','hash')")
  a.db.run("INSERT INTO trade_events VALUES('a','ZWG',1,'r','2026-01-01',?)",[JSON.stringify({kind:'expense',name:'Rent',amount:22})])
  await assert.rejects(a.sync('0'.repeat(64)))
  assert.match(await a.sync(),/Uploaded/)
  assert.match(await b.sync(),/Downloaded/)
  assert.deepEqual(exportRecords(b.db,'b'),exportRecords(a.db,'a'))
  assert.equal(exportRecords(b.db,'b').customers.length,1)
  assert.match(await b.sync(),/Up to date/)
  b.db.run("UPDATE customers SET name='Mary' WHERE id='c'")
  await b.sync()
  await a.sync()
  assert.equal(exportRecords(a.db,'a').customers[0].name,'Mary')
  a.db.run("UPDATE customers SET name='Isaac' WHERE id='c'")
  b.db.run("UPDATE customers SET name='Grace' WHERE id='c'")
  await a.sync()
  await assert.rejects(b.sync(),/Both copies/)
  assert.equal(exportRecords(b.db,'b').customers[0].name,'Grace')
  const bad=exportRecords(b.db,'b')
  bad.documents[0].paid=99
  assert.throws(()=>importRecords(b.db,'b',bad))
  assert.equal(exportRecords(b.db,'b').documents[0].paid,30)
  if(backend==='D1'){
    async function call(action,data){
      return original(base+'/billpay/v1/'+action,{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({name,...data})})
    }
    assert.equal((await call('head',{name:'Other'})).status,403)
    assert.equal((await call('submit',{})).status,503)
    const {version}=await (await call('head',{})).json()
    const records=exportRecords(a.db,'a')
    const race=await Promise.all(['A','B'].map(label=>{
      const next=structuredClone(records)
      next.customers[0].name=label
      return call('push',{version,records:next})
    }))
    assert.deepEqual(race.map(r=>r.status).sort(),[200,409])
    const winner=await race.find(r=>r.ok).json()
    assert.equal((await call('pull',{version})).status,409)
    records.customers[0].address='测试'.repeat(90000)
    const uploaded=await call('push',{version:winner.version,records})
    assert.equal(uploaded.status,200)
    const result=await call('pull',{version:(await uploaded.json()).version})
    assert.equal(result.status,200)
    assert.deepEqual((await result.json()).records,records)
  }
})

import {queueFor} from '../mobile/reminder-data.js'
test('reminder queue respects business, current contact, partial payments and settlement',async t=>{
  const SQL=await init()
  const db=new SQL.Database()
  t.after(()=>db.close())
  db.exec(readFileSync('migrations/0001_initial.sql','utf8'))
  db.run("INSERT INTO owners VALUES('o','Owner','o@example.test','salt','hash')")
  db.run("INSERT INTO businesses(id,owner_id,name) VALUES('w','o','Studio')")
  db.run("INSERT INTO customers VALUES('c','w','Amy','amy@example.test','','','2026-01-01')")
  db.run("INSERT INTO documents VALUES('d','w','c','invoice',1,'USD','2026-01-01','2026-01-10','Studio','Amy','','','[]','',1000,0,0,1000,0,'req','hash')")
  const queue=()=>queueFor(db,'w')
  assert.equal(queueFor(db,'other').length,0)
  assert.equal(queue()[0].email,'amy@example.test')
  assert.equal(queue()[0].due,'2026-01-10')
  assert.match(queue()[0].text,/10\.00/)
  db.run("INSERT INTO payments VALUES('p','w','d',250,'2026-01-06','','p1','hash')")
  assert.match(queue()[0].text,/7\.50/)
  db.run("UPDATE customers SET email='new@example.test'")
  assert.equal(queue()[0].email,'new@example.test')
  db.run("INSERT INTO payments VALUES('q','w','d',750,'2026-01-07','','p2','hash')")
  assert.equal(queue().length,0)
})
