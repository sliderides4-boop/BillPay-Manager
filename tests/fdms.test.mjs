import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {digest} from '../worker/auth.ts'
import {testDevice} from '../mobile/fdms.js'
import {exportRecords} from '../cloud/records.mjs'
import {todayInHarare} from '../src/domain.ts'
import init from '../mobile/node_modules/sql.js/dist/sql-wasm.js'

const data={device:'31',serial:'BILLPAY-TEST',model:'model',version:'1',activation:'TESTKEY1'}
const identity={name:'Fictional shop',tin:'1234567890',branch:'Sample store'}
const today=todayInHarare()

async function setup(t){
  const SQL=await init()
  let db=new SQL.Database(),saved
  t.after(()=>db.close())
  for(const file of ['0001_initial','0002_trade']) db.exec(readFileSync('migrations/'+file+'.sql','utf8'))
  db.run("INSERT INTO owners VALUES('o','Owner','o@example.test','salt','hash')")
  db.run("INSERT INTO businesses(id,owner_id,name) VALUES('w','o','Store'),('other','o','Other')")
  db.run("INSERT INTO sessions VALUES(?,'o',9999999999)",[await digest('token')])
  let revision=0
  function post(event){db.run("INSERT INTO trade_events VALUES('w','USD',?,?,?,?)",[++revision,'event'+revision,today,JSON.stringify(event)])}
  const buy={kind:'purchase',code:'x',name:'Sample',price:199,qty:6,cost:100}
  post(buy)
  post({kind:'sale',lines:[{code:'x',qty:2}]})
  post({...buy,price:999})
  const before=exportRecords(db,'w')
  let day=0,global=0
  const state={sends:0}
  async function execute(p){
    if(p.method==='VerifyTaxpayerInformation')return identity
    if(p.method==='RegisterDevice'){
      assert.ok(saved)
      assert.equal(Buffer.from(saved).includes(data.activation),false)
      if(state.fail)throw Error('timeout')
      return {operationID:'r',certificate:'TEST CERT'}
    }
    assert.equal(p.certificate,'TEST CERT')
    assert.equal(p.activation,undefined)
    if(p.method==='GetConfig')return {taxPayerTIN:identity.tin,deviceSerialNo:data.serial,applicableTaxes:[
      {taxID:2,taxPercent:0,validFrom:today},{taxID:3,taxPercent:10,validFrom:'2000-01-01',validTill:'2000-02-01'},
      {taxID:4,taxPercent:15.5,validFrom:today}]}
    if(p.method==='GetStatus') return {fiscalDayStatus:day?'FiscalDayOpened':'FiscalDayClosed',lastFiscalDayNo:day,lastReceiptGlobalNo:global}
    if(p.method==='OpenDay')return {operationID:'open',fiscalDayNo:++day}
    if(p.method==='Sign')return {signature:'sample',hash:await digest(p.text)}
    if(p.method==='SubmitReceipt'){
      state.sends++
      assert.equal(p.body.receipt.receiptTotal,3.98)
      assert.equal(p.body.receipt.receiptLines[0].receiptLinePrice,1.99)
      assert.equal(p.body.receipt.invoiceNo,'POS-USD-0002')
      if(state.fail) throw Error('timeout')
      return {operationID:'receipt',receiptID:++global,receiptServerSignature:{signature:'test'}}
    }
    if(p.method==='CloseDay'){
      assert.equal(p.body.receiptCounter,1)
      assert.deepEqual(p.body.fiscalDayCounters.map(c=>c.fiscalCounterValue),[3.98,3.98])
      return {operationID:'close'}
    }
    throw Error('Unexpected method')
  }
  function run(action,params={},token='token'){
    return testDevice(db,token,{workspace:'w',action,...params},execute,async()=>{saved=db.export()})
  }
  function restart(){db.close();db=new SQL.Database(saved);assert.deepEqual(exportRecords(db,'w'),before)}
  const register=()=>run('register',{...data,...identity,confirmed:'yes'})
  const submit=(overrides={})=>run('submit',{invoice:'pos-event2',hs:'12345678',taxId:'2',confirmed:'yes',...overrides})
  return {state,run,restart,register,submit}
}

test('phone test device verifies the branch, protects the key and preserves POS prices and sync records',async t=>{
  const {run,restart,register,state,submit}=await setup(t)
  await assert.rejects(run('verify',data,'wrong'),/Sign in/)
  assert.equal((await run('verify',data)).branch,identity.branch)
  await assert.rejects(run('register',{...data,...identity,branch:'Changed',confirmed:'yes'}),/changed/)
  await register()
  restart()
  assert.equal((await run('read')).registered,true)
  assert.equal((await run('read',{workspace:'other'})).registered,false)
  await assert.rejects(run('verify',{...data,workspace:'other'}),/assigned/)
  assert.deepEqual((await run('status')).taxes.map(t=>t.taxID),[2,4])
  await run('open')
  await assert.rejects(submit({taxId:'4'}),/rate/)
  await assert.rejects(submit({confirmed:'no'}))
  await submit()
  restart()
  await assert.rejects(submit())
  assert.equal(state.sends,1)
  assert.equal((await run('read')).samples.length,0)
  assert.equal((await run('read')).history[0].receipt,1)
  await run('close')
  restart()
})

test('phone keeps an uncertain receipt locked across restart',async t=>{
  const {run,restart,register,state,submit}=await setup(t)
  await register()
  await run('open')
  state.fail=true
  await assert.rejects(submit(),/timeout/)
  restart()
  assert.equal((await run('read')).blocked,true)
  await assert.rejects(submit(),/unconfirmed/)
  await assert.rejects(run('close'),/unconfirmed/)
  assert.equal(state.sends,1)
})

test('registration timeout cannot silently issue a new key',async t=>{
  const {run,restart,register,state}=await setup(t)
  state.fail=true
  await assert.rejects(register(),/timeout/)
  restart()
  assert.equal((await run('read')).registered,false)
  await assert.rejects(register())
})
