import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createHash,randomBytes} from 'node:crypto'
import {owner,gateway,callback,providerURL,signed} from '../cloud/d1/paynow.mjs'
import {digest} from '../worker/auth.ts'

function database(){
  const db=new DatabaseSync(':memory:')
  db.exec("CREATE TABLE snapshots(seq INTEGER, version TEXT); INSERT INTO snapshots VALUES(1,'v1')")
  return {prepare(sql){
    const stmt=()=>db.prepare(sql)
    let args=[]
    return {bind(...a){args=a;return this},first:()=>stmt().get(...args),all:()=>({results:stmt().all(...args)}),run:()=>({meta:stmt().run(...args)})}
  },batch(items){return items.map(q=>q.run())}}
}
test('owner-only Paynow setup, signed checkout, version guard and verified callback',async()=>{
  const token=randomBytes(32).toString('hex'),phone=randomBytes(32).toString('hex')
  const key=randomBytes(16).toString('hex'),origin='https://billpay.example'
  const env={SYNC:database(),OWNER_SHA256:await digest('owner:'+token),BILLPAY_TOKEN_SHA256:await digest('Bearer '+phone),BILLPAY_NAME:'Example'}
  const admin=(data,auth=token,site=origin)=>owner(new Request(origin+'/owner/api',{method:'POST',headers:{Authorization:'Bearer '+auth,Origin:site,'Content-Type':'application/json'},body:JSON.stringify(data)}),env)
  const setup={action:'save',currency:'USD',mode:'test',key,email:'merchant@example.org',integration:'1337'}
  assert.equal((await admin(setup,phone)).status,403)
  assert.equal((await admin(setup,token,'https://other.example')).status,403)
  assert.equal((await admin({...setup,mode:'live'})).status,400)
  const channel=await (await admin(setup)).json()
  assert.equal(channel.channels.length,1)
  assert.ok(!JSON.stringify(channel).includes(key))
  assert.ok(!env.SYNC.prepare('SELECT sealed FROM merchant_settings').first().sealed.includes(key))
  const records={documents:[{kind:'invoice',id:'d',paid:50,total:2100,currency:'USD',number:3,issue_date:'2024-01-01'}]}
  let started=0,reference,report
  const sign=data=>{
    const hash=createHash('sha512').update(Object.values(data).join('')+key).digest('hex').toUpperCase()
    return new URLSearchParams({...data,hash}).toString()
  }
  const transport=async(url,options)=>{
    if(url.includes('initiatetransaction')){
      started++
      const input=await signed(options.body,key)
      reference=input.reference
      assert.equal(input.amount,'20.50')
      assert.equal(input.id,'1337')
      assert.equal(input.status,'Message')
      assert.equal(input.resulturl,origin+'/payment/result?id='+reference)
      return new Response(sign({status:'Ok',browserurl:'https://www.paynow.co.zw/Payment/ConfirmPayment/125',pollurl:'https://www.paynow.co.zw/Interface/CheckPayment/?guid=abc',paynowreference:'125'}))
    }
    return new Response(report)
  }
  const api=data=>gateway(env,origin,{version:'v1',invoice:'d',mode:'test',...data},records,transport)
  assert.equal((await api({operation:'create',version:'old'})).status,409)
  assert.equal((await api({operation:'create',mode:'live'})).status,409)
  const create=()=>api({operation:'create'}).then(r=>r.json())
  const a=await create()
  assert.equal(a.order.status,'Created')
  assert.equal((await create()).order.ref,reference)
  assert.equal(started,1)
  const list=await (await api({operation:'list'})).text()
  assert.ok(!list.includes('integration')&&!list.includes('merchant@')&&!list.includes('guid='))
  const update=body=>callback(new Request(origin+'/payment/result?id='+reference,{method:'POST',body}),env,transport)
  const paid={reference,paynowreference:'125',status:'Paid',amount:'20.50'}
  report=sign(paid)
  assert.equal((await update(report+'x')).status,409)
  assert.equal((await update(sign({...paid,amount:'1.00'}))).status,409)
  assert.equal((await update(sign({...paid,reference:'unrelated'}))).status,409)
  report=sign({...paid,amount:'0.01'})
  assert.equal((await update(sign(paid))).status,409)
  report=sign(paid)
  for(let i=0;i<2;i++)assert.equal((await update(report)).status,200)
  const check=async()=> (await (await api({operation:'check',ref:reference})).json()).order
  assert.equal((await check()).status,'Test complete')
  await admin({...setup,mode:'live',liveConfirmed:true})
  assert.equal((await api({operation:'create',mode:'live'})).status,200)
  report=sign({...paid,reference})
  assert.equal((await check()).status,'Paid')
  await admin({action:'disable',currency:'USD'})
  assert.equal((await api({operation:'create',mode:'live'})).status,409)
  report=sign({...paid,reference,status:'Refunded'})
  assert.equal((await check()).status,'Refunded')
  assert.equal(records.documents[0].paid,50)
  assert.throws(()=>providerURL('https://example.org/Payment/ConfirmPayment/1','link'))
})
