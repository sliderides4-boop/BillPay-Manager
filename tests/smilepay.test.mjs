import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import {owner,gateway,callback,returned,checkout} from '../cloud/d1/smilepay.mjs'
import {digest} from '../worker/auth.ts'

function database(){
  const raw=new DatabaseSync(':memory:')
  raw.exec("CREATE TABLE snapshots(seq INTEGER, version TEXT); INSERT INTO snapshots VALUES(1,'v1')")
  return {raw,prepare(sql){
    const stmt=()=>raw.prepare(sql)
    let args=[]
    return {bind(...a){args=a;return this},first:()=>stmt().get(...args),all:()=>({results:stmt().all(...args)}),run:()=>({meta:stmt().run(...args)})}
  },batch(items){return items.map(q=>q.run())}}
}
test('SmileCash hosted checkout keeps private keys server-side and reconciles only verified status',async()=>{
  const token=randomBytes(32).toString('hex'),phone=randomBytes(32).toString('hex')
  const key='sandbox-key-'+randomBytes(16).toString('hex'),secret='sandbox-secret-'+randomBytes(16).toString('hex'),origin='https://billpay.example'
  const env={SYNC:database(),OWNER_SHA256:await digest('owner:'+token),BILLPAY_TOKEN_SHA256:await digest('Bearer '+phone),BILLPAY_NAME:'Test shop'}
  const admin=(data,auth=token,site=origin)=>owner(new Request(origin+'/owner/api',{method:'POST',headers:{Authorization:'Bearer '+auth,Origin:site,'Content-Type':'application/json'},body:JSON.stringify(data)}),env)
  const setup={action:'save',currency:'USD',mode:'test',key,secret}
  assert.equal((await admin(setup,phone)).status,403)
  assert.equal((await admin(setup,token,'https://bad.example')).status,403)
  assert.equal((await admin({...setup,mode:'live',liveConfirmed:true})).status,400)
  const configured=await (await admin(setup)).json()
  assert.deepEqual(configured.channels,[{currency:'USD',mode:'test'}])
  for(const credential of [key,secret]){
    assert.ok(!JSON.stringify(configured).includes(credential))
    assert.ok(!env.SYNC.prepare('SELECT sealed FROM smile_settings').first().sealed.includes(credential))
  }
  const bill={kind:'invoice',id:'d',paid:50,total:2100,currency:'USD',number:3,issue_date:'2024-01-01'}
  const records={documents:[bill]}
  let started=0,polls=0,order,hook,rewrite={},replyMode='test',failCreate=false
  const transport=async(url,options)=>{
    const base='https://zbnet.zb.co.zw/'+(replyMode==='test'?'wallet_sandbox_api':'wallet_gateway')+'/payments-gateway'
    assert.equal(options.headers['x-api-key'],key)
    assert.equal(options.headers['x-api-secret'],secret)
    assert.equal(options.redirect,'error')
    if(options.method==='POST'){
      started++
      assert.equal(url,base+'/payments/initiate-transaction')
      const input=JSON.parse(options.body)
      assert.equal(input.amount,20.5)
      assert.equal(input.currencyCode,bill.currency==='USD'?'840':'924')
      assert.equal(input.paymentMethod,'WALLETPLUS')
      assert.equal(input.returnUrl,origin+'/payment/smilecash/return')
      hook=input.resultUrl;order=input.orderReference
      if(failCreate)throw Error('lost response')
      return Response.json({responseCode:'00',transactionReference:'TX-'+started,paymentUrl:'https://zbnet.zb.co.zw/'+(replyMode==='test'?'wallet_sandbox_checkout':'wallet_checkout')+'?reference=abc'+started})
    }
    polls++
    assert.equal(url,base+'/payments/transaction/'+order+'/status/check')
    return Response.json({orderReference:order,reference:'TX-'+started,status:'PAID',paymentOption:'WALLETPLUS',amount:20.5,currencyCode:bill.currency==='USD'?'840':'924',currency:bill.currency,...rewrite})
  }
  const api=(input,send=transport)=>gateway(env,origin,{provider:'smilepay',version:'v1',mode:replyMode,invoice:bill.id,...input},records,send)
  const create=()=>api({operation:'create'})
  assert.equal((await api({provider:'linkwa',operation:'create'})).status,409)
  assert.equal((await api({version:'stale',operation:'create'})).status,409)
  const initial=await (await create()).json()
  assert.equal(initial.order.status,'Created')
  assert.equal((await (await create()).json()).order.ref,initial.order.ref)
  assert.equal(started,1)
  const confirm=()=>api({operation:'check',ref:initial.order.ref})
  for(rewrite of [{orderReference:'other'},{reference:'else'},{amount:20.51},{currencyCode:'924'},{amount:null},{paymentOption:'ECOCASH'},{status:'UNKNOWN'}]){
    assert.equal((await confirm()).status,409)
  }
  rewrite={status:'PENDING'}
  assert.equal((await (await confirm()).json()).order.status,'Pending')
  const before=polls
  await returned(new Request(origin+'/payment/smilecash/return?status=PAID'))
  assert.equal(polls,before)
  const fakeHook=new URL(hook);fakeHook.searchParams.set('token','fake')
  assert.equal((await callback(new Request(fakeHook,{method:'POST'}),env,transport)).status,404)
  rewrite={}
  for(let i=0;i<2;i++)assert.equal((await callback(new Request(hook,{method:'POST',body:'{"status":"PAID","amount":1}'}),env,transport)).status,200)
  assert.equal((await (await confirm()).json()).order.status,'Test complete')
  assert.equal(bill.paid,50)
  assert.throws(()=>checkout('https://zbnet.zb.co.zw.attacker.example/wallet_sandbox_checkout?reference=a','test'))
  assert.throws(()=>checkout('https://zbnet.zb.co.zw/wallet_checkout?reference=a','test'))
  assert.throws(()=>checkout('https://zbnet.zb.co.zw/wallet_sandbox_checkout?reference=a&redirect=https://evil.example','test'))
  assert.equal((await admin({...setup,mode:'live',liveConfirmed:true})).status,400)
  env.SMILEPAY_LIVE_ENABLED='true'
  assert.equal((await admin({...setup,mode:'live'})).status,400)
  assert.equal((await admin({...setup,mode:'live',liveConfirmed:true})).status,200)
  replyMode='live'
  // An outstanding retired-provider order blocks a new live payment.
  env.SYNC.raw.exec("CREATE TABLE lw_orders (ref TEXT, invoice TEXT, number INTEGER,currency TEXT,amount INTEGER,paid INTEGER,mode TEXT,status TEXT,remote TEXT,created INTEGER,updated INTEGER); INSERT INTO lw_orders VALUES('old','d',3,'USD',2050,50,'live','Created',NULL,0,0)")
  assert.equal((await create()).status,409)
  assert.equal(started,1)
  // Another invoice can use SmileCash; previous data remains untouched.
  bill.id='new'
  const live=await (await create()).json()
  assert.equal(live.order.status,'Created')
  assert.equal((await (await api({operation:'check',ref:live.order.ref})).json()).order.status,'Paid')
  assert.equal(env.SYNC.raw.prepare('SELECT count(*) AS n FROM lw_orders').get().n,1)
  assert.equal((await admin({action:'disable',currency:'USD'})).status,200)
  assert.equal((await create()).status,409)
  // ZiG uses the documented numeric currency code.
  assert.equal((await admin({...setup,currency:'ZWG'})).status,200)
  replyMode='test';bill.currency='ZWG';bill.id='zig'
  failCreate=true
  assert.equal((await create()).status,502)
  const retry=await (await create()).json()
  assert.equal(retry.order.status,'Review')
  assert.equal(started,3)
})
