import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {createHmac,randomBytes} from 'node:crypto'
import {owner,gateway,callback,checkout,returned} from '../cloud/d1/linkwa.mjs'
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
test('Linkwa · private setup, sandbox isolation, checkout retries, verified return and signed events',async()=>{
  const token=randomBytes(32).toString('hex'),phone=randomBytes(32).toString('hex')
  const key='sk_sandbox_'+randomBytes(16).toString('hex'),origin='https://billpay.example'
  const webhook=randomBytes(16).toString('hex')
  const env={SYNC:database(),OWNER_SHA256:await digest('owner:'+token),BILLPAY_TOKEN_SHA256:await digest('Bearer '+phone),BILLPAY_NAME:'Example'}
  const admin=(data,auth=token,site=origin)=>owner(new Request(origin+'/owner/api',{method:'POST',headers:{Authorization:'Bearer '+auth,Origin:site,'Content-Type':'application/json'},body:JSON.stringify(data)}),env)
  const setup={action:'save',currency:'USD',mode:'test',key,webhook}
  assert.equal((await admin(setup,phone)).status,403)
  assert.equal((await admin(setup,token,'https://other.example')).status,403)
  const live={...setup,mode:'live',key:key.replace('sandbox','live')}
  assert.equal((await admin(live)).status,400)
  assert.equal((await admin({...setup,mode:'live',liveConfirmed:true})).status,400)
  assert.equal((await admin({...setup,currency:'ZWG'})).status,400)
  const config=await (await admin(setup)).json()
  assert.equal(config.channels[0].webhookEnabled,true)
  for(const secret of [key,webhook]){
    assert.ok(!JSON.stringify(config).includes(secret))
    assert.ok(!env.SYNC.prepare('SELECT sealed FROM lw_settings').first().sealed.includes(secret))
  }
  const bill={kind:'invoice',id:'d',paid:50,total:2100,currency:'USD',number:3,issue_date:'2024-01-01'}
  const records={documents:[bill]}
  let started=0,polls=0,reply={},redirect,product
  const transport=async(url,options)=>{
    const sandbox=options.headers.Authorization==='Bearer '+key
    const root=sandbox?'https://sandbox.linkwa.co.zw':'https://linkwa.co.zw'
    const base=root+'/api/v1/third-party/payment-links'
    assert.equal(options.redirect,'error')
    if(options.method==='POST'){
      assert.equal(url,base)
      started++
      const input=JSON.parse(options.body)
      assert.equal(input.amount,20.50)
      assert.equal(input.item_type,'invoice')
      assert.equal(input.stock,1)
      assert.equal(input.currency_code,'USD')
      redirect=input.return_url
      product={currency_code:'USD',amount:'20.50',checkout_url:root+'/pay/link'+started,external_payment_link_id:'external'+started}
      return Response.json({product})
    }
    polls++
    assert.equal(url,base+'/link'+started+'/payments/PAY-123/status')
    return Response.json({currency_code:'USD',payment_reference:'PAY-123',amount:20.5,short_url:'link'+started,status:'PAID',...reply})
  }
  const api=(data,send=transport)=>gateway(env,origin,{version:'v1',invoice:'d',mode:'test',provider:'linkwa',...data},records,send)
  const create=(extra={})=>api({operation:'create',...extra})
  assert.equal((await create({provider:undefined})).status,409)
  assert.equal((await create({version:'old'})).status,409)
  assert.equal((await create({mode:'live'})).status,409)
  bill.currency='ZWG';assert.equal((await create()).status,400)
  bill.currency='USD';bill.total=149;assert.equal((await create()).status,400);bill.total=2100
  const a=await (await create()).json()
  assert.equal(a.order.status,'Created')
  assert.equal(a.order.link,product.checkout_url)
  assert.equal(redirect,origin+'/payment/return?order='+a.order.ref)
  assert.equal((await (await create()).json()).order.ref,a.order.ref)
  assert.equal(started,1)
  const list=await (await api({operation:'list'})).json()
  assert.deepEqual(list.channels,[{currency:'USD',mode:'test'}])
  assert.equal(list.orders[0].link,product.checkout_url)
  const check=(ref=a.order.ref,reference='PAY-123')=>api({operation:'check',ref,reference})
  for(reply of [{currency_code:'ZWG'},{amount:20.51},{amount:'20.501'},{short_url:'other'},{payment_reference:'other'},{status:'UNKNOWN'}]){
    assert.equal((await check()).status,409)
  }
  const attempt=async short=>returned(new Request(redirect+'&short_url='+short+'&payment_reference=PAY-123'),env,transport)
  const count=polls
  await attempt('wrong')
  assert.equal(polls,count)
  reply={status:'FAILED'}
  await attempt('link1')
  assert.equal((await (await check()).json()).order.status,'Failed')
  assert.equal((await (await create()).json()).order.ref,a.order.ref)
  reply={}
  await attempt('link1')
  assert.equal((await (await check()).json()).order.status,'Test complete')
  await admin({...live,liveConfirmed:true})
  const b=await (await create({mode:'live'})).json()
  assert.equal(b.order.status,'Created')
  const notify=(change={},secret=webhook)=>{
    const body=JSON.stringify({event:'payment.completed',status:'PAID',currency:'USD',amount:20.50,reference:'PAY-123',
      external_payment_link_id:product.external_payment_link_id,checkout_url:product.checkout_url,...change})
    const signature=createHmac('sha256',secret).update(body).digest('hex')
    return callback(new Request(origin+'/payment/result',{method:'POST',body,headers:{'X-Linkwa-Signature':signature}}),env,transport)
  }
  assert.equal((await notify({},phone)).status,400)
  assert.equal((await notify({amount:20.60})).status,400)
  assert.equal((await notify({currency:'ZWG'})).status,400)
  reply={status:'PENDING'}
  assert.equal((await notify()).status,409)
  reply={status:'COMPLETED'}
  for(let i=0;i<2;i++)assert.equal((await notify()).status,200)
  assert.equal((await (await check(b.order.ref,'')).json()).order.status,'Paid')
  assert.equal((await (await create({mode:'live'})).json()).order.ref,b.order.ref)
  assert.equal(started,2)
  await admin({action:'disable',currency:'USD'})
  assert.equal((await create({mode:'live'})).status,409)
  reply={status:'REFUNDED'}
  assert.equal((await (await check(b.order.ref)).json()).order.status,'Refunded')
  assert.equal(bill.paid,50)
  assert.throws(()=>checkout('https://linkwa.co.zw.other.example/pay/demo','live'))
  assert.throws(()=>checkout('https://linkwa.co.zw/pay/demo','test'))
  assert.throws(()=>checkout('http://linkwa.co.zw/pay/demo','live'))
})
