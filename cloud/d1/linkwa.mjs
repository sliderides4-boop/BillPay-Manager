import {digest,equalHash} from '../../worker/auth.ts'
import {ownerPage} from './owner.mjs'
const utf=new TextEncoder()
const json=(data,status=200)=>Response.json({...data,ok:status===200},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
const invalid=(reason='Request declined',code=400)=>json({error:reason},code)
const ready=env=>/^[0-9a-f]{64}$/.test(env.OWNER_SHA256||'')&&/^[0-9a-f]{64}$/.test(env.BILLPAY_TOKEN_SHA256||'')&&env.OWNER_SHA256!==env.BILLPAY_TOKEN_SHA256
const goodId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,96}$/.test(id)
const validRef=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(id)
const amount=cents=>(cents/100).toFixed(2)
function amountMatches(raw,cents){
  const value=String(raw)
  return /^\d+(?:\.\d{1,2})?$/.test(value)&&Number(value).toFixed(2)===amount(cents)
}
const schema=[
 'CREATE TABLE IF NOT EXISTS lw_settings (id TEXT PRIMARY KEY,currency TEXT,mode TEXT,sealed TEXT,active INTEGER,created INTEGER)',
 'CREATE UNIQUE INDEX IF NOT EXISTS lw_active ON lw_settings(currency) WHERE active=1',
 'CREATE TABLE IF NOT EXISTS lw_orders (ref TEXT PRIMARY KEY,invoice TEXT,number INTEGER,currency TEXT,amount INTEGER,paid INTEGER,provider TEXT,mode TEXT,status TEXT,remote TEXT,link TEXT,external TEXT,short TEXT,created INTEGER,updated INTEGER)',
 "CREATE UNIQUE INDEX IF NOT EXISTS lw_one_open ON lw_orders(invoice) WHERE status NOT IN ('Declined','Test complete')",
 "CREATE UNIQUE INDEX IF NOT EXISTS lw_payment ON lw_orders(mode,remote) WHERE status IN ('Test complete','Paid')",
 'CREATE UNIQUE INDEX IF NOT EXISTS lw_external ON lw_orders(mode,external)',
 'CREATE UNIQUE INDEX IF NOT EXISTS lw_short ON lw_orders(mode,short)'
]
async function init(db){await db.batch(schema.map(sql=>db.prepare(sql)))}
async function crypt(env,id,data,encode){
  const raw=await crypto.subtle.digest('SHA-256',utf.encode('billpay-linkwa-v1/'+env.OWNER_SHA256+'/'+env.BILLPAY_TOKEN_SHA256))
  const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt'])
  const additionalData=utf.encode(id)
  if(encode){
    const iv=crypto.getRandomValues(new Uint8Array(12))
    const result=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,utf.encode(JSON.stringify(data)))
    return btoa(String.fromCharCode(...iv,...new Uint8Array(result)))
  }
  const value=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:value.slice(0,12),additionalData},key,value.slice(12))))
}

const origins={test:'https://sandbox.linkwa.co.zw',live:'https://linkwa.co.zw'}
async function invoke(transport,mode,key,path,body){
  if(!['test','live'].includes(mode)||!key.startsWith(mode==='test'?'sk_sandbox_':'sk_live_'))throw Error('Key mode mismatch')
  const response=await transport(origins[mode]+'/api/v1/third-party/payment-links'+path,{
    method:body?'POST':'GET',headers:{Authorization:'Bearer '+key,Accept:'application/json','Content-Type':'application/json'},
    redirect:'error',signal:AbortSignal.timeout(15000),body:body?JSON.stringify(body):undefined
  })
  if(!response.ok)throw Object.assign(Error('Linkwa unavailable'),{status:response.status})
  return response.json()
}
export function checkout(raw,mode){
  const u=new URL(raw)
  const allowed=mode==='test'?['sandbox.linkwa.co.zw','sandbox.linkwa.com']:['linkwa.co.zw','www.linkwa.co.zw','linkwa.com','www.linkwa.com']
  const parts=/^\/(?:pay\/|p\/|checkout\/)?([A-Za-z0-9_-]{1,96})\/?$/.exec(u.pathname)
  if(!allowed.includes(u.host)||u.protocol!=='https:'||u.username||u.password||!parts||u.hash||u.search)throw Error('Invalid checkout')
  return {url:u.href,short:parts[1]}
}
async function config(env,id){
  const row=await env.SYNC.prepare('SELECT * FROM lw_settings WHERE id=?').bind(id).first()
  return crypt(env,row.id,row.sealed,false)
}
const fields='ref,invoice,number,currency,amount,paid,mode,status,remote,created,updated'
async function overview(env,owner=false){
  const db=env.SYNC
  const {results}=await db.prepare('SELECT * FROM lw_settings WHERE active=1').all()
  const channels=await Promise.all(results.map(async r=>{
    const basic={currency:r.currency,mode:r.mode}
    if(!owner)return basic
    const {webhook}=await crypt(env,r.id,r.sealed,false)
    return {...basic,webhookEnabled:!!webhook}
  }))
  const {results:orders}=await db.prepare('SELECT '+fields+(owner?'':',link')+' FROM lw_orders ORDER BY created DESC LIMIT 60').all()
  if(!owner)for(const o of orders){
    const stored=o.link
    delete o.link
    if(stored&&canPay(o))o.link=checkout(stored,o.mode).url
  }
  return json({provider:'linkwa',business:env.BILLPAY_NAME,channels,orders})
}
export async function owner(request,env){
  const url=new URL(request.url)
  if(request.method==='GET'&&url.pathname==='/owner')return ownerPage()
  if(request.method!=='POST'||url.pathname!=='/owner/api')return invalid('Unavailable',404)
  if(!ready(env))return invalid('Console is not provisioned.',503)
  const token=request.headers.get('Authorization')||''
  if(request.headers.get('Origin')!==url.origin||!/^Bearer [a-f0-9]{64}$/.test(token)||
     !equalHash(await digest('owner:'+token.slice(7)),env.OWNER_SHA256))return invalid('Check the owner access key.',403)
  if(!request.headers.get('Content-Type')?.startsWith('application/json'))return invalid()
  const data=await request.json(),db=env.SYNC
  await init(db)
  if(data.action==='view')return overview(env,true)

  const {currency,mode,key,webhook=''}=data
  if(currency!=='USD')return invalid('Only USD checkout is available.')
  const disable=db.prepare('UPDATE lw_settings SET active=0 WHERE active=1')
  if(data.action==='disable')await disable.run()
  else if(data.action==='save'){
    if(!['test','live'].includes(mode)||mode==='live'&&data.liveConfirmed!==true||
       typeof key!=='string'||!/^sk_(sandbox|live)_\S{8,300}$/.test(key)||
       !key.startsWith(mode==='test'?'sk_sandbox_':'sk_live_')||typeof webhook!=='string'||
       webhook!==''&&(!/^\S{12,512}$/.test(webhook)||webhook===key))return invalid('Check your Developer API key, mode and optional signing secret.')
    const id=crypto.randomUUID()
    const sealed=await crypt(env,id,{key,webhook},true)
    await db.batch([disable,db.prepare('INSERT INTO lw_settings VALUES(?,?,?,?,1,?)').bind(id,currency,mode,sealed,Date.now())])
  }else return invalid()
  return overview(env,true)
}
const finalStatus=o=>['Paid','Test complete'].includes(o.status)
const canPay=o=>['Created','Pending','Failed','Cancelled','Expired'].includes(o.status)
const getOrder=(db,ref)=>db.prepare('SELECT * FROM lw_orders WHERE ref=?').bind(ref).first()
function result(o){
  const order=Object.fromEntries(fields.split(',').map(f=>[f,o[f]]))
  if(canPay(o)&&o.link)order.link=checkout(o.link,o.mode).url
  return json({order})
}
async function check(env,row,reference,transport){
  if(!row||!goodId(row.short)||!validRef(reference)||finalStatus(row)&&row.remote!==reference)throw Error('Unknown request')
  const {key}=await config(env,row.provider)
  const data=await invoke(transport,row.mode,key,'/'+row.short+'/payments/'+reference+'/status')
  if(data.short_url!==row.short||data.payment_reference!==reference||data.currency_code!==row.currency||
    !amountMatches(data.amount,row.amount)||data.external_payment_link_id&&data.external_payment_link_id!==row.external)throw Error('Mismatched payment')
  const states=new Map([['PAID','Paid'],['COMPLETED','Paid'],['PENDING','Pending'],['PROCESSING','Pending'],['FAILED','Failed'],['CANCELLED','Cancelled'],['EXPIRED','Expired'],['REFUNDED','Refunded'],['DISPUTED','Disputed']])
  let next=states.get(data.status)
  if(!next||finalStatus(row)&&!['Paid','Refunded','Disputed'].includes(next))throw Error('Unconfirmed status')
  if(next==='Paid'&&row.mode==='test')next='Test complete'
  const db=env.SYNC
  await db.prepare(`UPDATE lw_orders SET remote=?,status=?,updated=? WHERE ref=? AND status NOT IN ('Refunded','Disputed')
      AND (status NOT IN ('Paid','Test complete') OR (remote=? AND ? IN ('Refunded','Disputed')))`)
    .bind(reference,next,Date.now(),row.ref,reference,next).run()
  const current=await getOrder(db,row.ref)
  if(current.status!==next||current.remote!==reference)throw Error('Concurrent update')
  return current
}

// Only a matching provider status response can change an order. A browser return is untrusted.
export async function returned(request,env,transport=fetch){
  const respond=message=>new Response('BillPay Manager · '+message+' Return to BillPay and tap Check status.',{headers:{
    'Content-Type':'text/plain;charset=UTF-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}})
  const params=new URL(request.url).searchParams
  const ref=params.get('order')
  if(request.method==='GET'&&ready(env)&&/^[a-f0-9]{32}$/.test(ref||'')){
    try{
      const order=await getOrder(env.SYNC,ref)
      if(order?.short&&order.short===params.get('short_url')){
        const updated=await check(env,order,params.get('payment_reference'),transport)
        return respond(updated.mode==='test'?'Sandbox attempt checked. No money recorded.':'Linkwa reported '+updated.status+'.')
      }
    }catch{/* Leave the invoice untouched until a verified check. */}
  }
  return respond('Payment unconfirmed. Keep your Linkwa reference.')
}
export async function callback(request,env,transport=fetch){
  const signature=request.headers.get('X-Linkwa-Signature')||''
  if(request.method!=='POST'||!ready(env)||!/^([a-f0-9]{64})$/i.test(signature)||Number(request.headers.get('Content-Length'))>65536)return invalid()
  try{
    const raw=await request.arrayBuffer()
    if(raw.byteLength>65536)return invalid()
    const data=JSON.parse(new TextDecoder().decode(raw))
    if(data.event!=='payment.completed'||!goodId(data.external_payment_link_id)||!validRef(data.reference))return invalid()
    const {results}=await env.SYNC.prepare('SELECT * FROM lw_orders WHERE external=?').bind(data.external_payment_link_id).all()
    for(const row of results){
      const {webhook}=await config(env,row.provider)
      if(!webhook)continue
      const signer=await crypto.subtle.importKey('raw',utf.encode(webhook),{name:'HMAC',hash:'SHA-256'},false,['verify'])
      const bytes=Uint8Array.from(signature.match(/../g),v=>parseInt(v,16))
      if(!await crypto.subtle.verify('HMAC',signer,bytes,raw))continue
      if(!['COMPLETED','PAID'].includes(data.status)||data.currency!==row.currency||!amountMatches(data.amount,row.amount)||
        checkout(data.checkout_url,row.mode).short!==row.short)return invalid()
      const checked=await check(env,row,data.reference,transport)
      return finalStatus(checked)?json({}):invalid('Pending',409)
    }
  }catch{return invalid('Unconfirmed',409)}
  return invalid()
}
export async function gateway(env,origin,input,records,transport=fetch){
  if(!ready(env))return invalid('Owner setup required.',503)
  if(input.provider!=='linkwa')return invalid('Install BillPay 0.4.1 or later for Linkwa.',409)
  const db=env.SYNC
  await init(db)
  if(input.operation==='list')return overview(env)
  if(input.operation==='check'){
    if(!goodId(input.ref))return invalid()
    const row=await getOrder(db,input.ref)
    if(!row)return invalid()
    const reference=input.reference||row.remote
    if(!reference)return invalid('No payment attempt received yet. Finish checkout or enter the Linkwa payment reference.')
    try{return result(await check(env,row,reference,transport))}
    catch{return invalid('Unable to verify that attempt. Check the Linkwa reference before retrying.',409)}
  }
  if(input.operation!=='create')return invalid()
  const bill=records?.documents.find(d=>d.id===input.invoice&&d.kind==='invoice')
  if(!bill||bill.total-bill.paid<100||bill.currency!=='USD'||bill.issue_date>new Date(Date.now()+7200000).toISOString().slice(0,10))return invalid('Select a USD invoice with at least US$1 outstanding, issued by today.')
  const channel=await db.prepare("SELECT * FROM lw_settings WHERE active=1 AND currency='USD'").first()
  if(!channel||input.mode!==channel.mode)return invalid('Check Linkwa settings and mode.',409)
  const {key}=await config(env,channel.id)
  const ref=crypto.randomUUID().replaceAll('-',''),now=Date.now()
  const value=bill.total-bill.paid
  const saved=await db.prepare(`INSERT OR IGNORE INTO lw_orders(ref,invoice,number,currency,amount,paid,provider,mode,status,created,updated)
    SELECT ?,?,?,?,?,?,?,?,'Starting',?,? WHERE EXISTS(SELECT 1 FROM lw_settings WHERE id=? AND active=1)
    AND (SELECT version FROM snapshots ORDER BY seq DESC LIMIT 1)=?`)
    .bind(ref,bill.id,bill.number,bill.currency,value,bill.paid,channel.id,channel.mode,now,now,channel.id,input.version).run()
  if(!saved.meta.changes){
    const prior=await db.prepare("SELECT * FROM lw_orders WHERE invoice=? AND status NOT IN ('Declined','Test complete')").bind(bill.id).first()
    if(prior&&prior.amount===value&&prior.provider===channel.id)return result(prior)
    return invalid('An earlier request or balance change needs review. Sync and check your payment history.',409)
  }
  try{
    const {product}=await invoke(transport,channel.mode,key,'',{amount:Number(amount(value)),currency_code:'USD',stock:1,
      payment_link_name:'Invoice INV-'+String(bill.number).padStart(4,'0'),item_type:'invoice',return_url:origin+'/payment/return?order='+ref})
    if(!goodId(product.external_payment_link_id)||product.currency_code!=='USD'||!amountMatches(product.amount,value))throw Error()
    const {url,short}=checkout(product.checkout_url,channel.mode)
    await db.prepare("UPDATE lw_orders SET status='Created',link=?,short=?,external=? WHERE ref=? AND status='Starting'")
      .bind(url,short,product.external_payment_link_id,ref).run()
    return result(await getOrder(db,ref))
  }catch(e){
    const rejected=[401,403,422].includes(e.status)
    await db.prepare("UPDATE lw_orders SET status=? WHERE ref=? AND status='Starting'").bind(rejected?'Declined':'Review',ref).run()
    return rejected?invalid('Linkwa declined this request. Check the Developer API key, plan and amount.',422):
      invalid('Initiation uncertain. Check the Linkwa dashboard before repeating.',502)
  }
}
