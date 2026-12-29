import {digest,equalHash} from '../../worker/auth.ts'
import {ownerPage} from './owner.mjs'
const utf=new TextEncoder()
const json=(data={},status=200)=>Response.json({...data,ok:status===200},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
const invalid=(error='Request declined',code=400)=>json({error},code)
const ready=env=>/^[0-9a-f]{64}$/.test(env.OWNER_SHA256||'')&&/^[0-9a-f]{64}$/.test(env.BILLPAY_TOKEN_SHA256||'')&&env.OWNER_SHA256!==env.BILLPAY_TOKEN_SHA256
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,96}$/.test(v)
const money=cents=>(cents/100).toFixed(2)
const currencies={USD:'840',ZWG:'924'}
const origin={test:'https://zbnet.zb.co.zw/wallet_sandbox_api/payments-gateway',live:'https://zbnet.zb.co.zw/wallet_gateway/payments-gateway'}
const fields='ref,invoice,number,currency,amount,paid,mode,status,remote,created,updated'
const schema=[
 'CREATE TABLE IF NOT EXISTS smile_settings (id TEXT PRIMARY KEY,currency TEXT NOT NULL,mode TEXT NOT NULL,sealed TEXT NOT NULL,active INTEGER NOT NULL,created INTEGER NOT NULL)',
 'CREATE UNIQUE INDEX IF NOT EXISTS smile_active ON smile_settings(currency) WHERE active=1',
 'CREATE TABLE IF NOT EXISTS smile_orders (ref TEXT PRIMARY KEY,invoice TEXT NOT NULL,number INTEGER,currency TEXT NOT NULL,amount INTEGER NOT NULL,paid INTEGER NOT NULL,provider TEXT NOT NULL,mode TEXT NOT NULL,status TEXT NOT NULL,remote TEXT,link TEXT,callback_token TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL)',
 "CREATE UNIQUE INDEX IF NOT EXISTS smile_one_open ON smile_orders(invoice,mode) WHERE status NOT IN ('Declined','Test complete')",
 "CREATE UNIQUE INDEX IF NOT EXISTS smile_remote ON smile_orders(mode,remote) WHERE remote IS NOT NULL"
]
async function init(db){await db.batch(schema.map(sql=>db.prepare(sql)))}
async function crypt(env,ref,data,encrypt){
  const raw=await crypto.subtle.digest('SHA-256',utf.encode('billpay-smilepay-v1/'+env.OWNER_SHA256+'/'+env.BILLPAY_TOKEN_SHA256))
  const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt'])
  const additionalData=utf.encode(ref)
  if(encrypt){
    const iv=crypto.getRandomValues(new Uint8Array(12))
    const result=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,utf.encode(JSON.stringify(data)))
    return btoa(String.fromCharCode(...iv,...new Uint8Array(result)))
  }
  const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12),additionalData},key,bytes.slice(12))))
}
async function config(env,ref){
  const row=await env.SYNC.prepare('SELECT * FROM smile_settings WHERE id=?').bind(ref).first()
  if(!row)throw Error('Missing merchant configuration')
  return crypt(env,row.id,row.sealed,false)
}
async function invoke(transport,mode,credentials,path,body){
  if(!origin[mode])throw Error('Unknown environment')
  const response=await transport(origin[mode]+path,{
    method:body?'POST':'GET',headers:{'x-api-key':credentials.key,'x-api-secret':credentials.secret,Accept:'application/json','Content-Type':'application/json'},
    redirect:'error',signal:AbortSignal.timeout(15000),body:body?JSON.stringify(body):undefined
  })
  if(!response.ok)throw Object.assign(Error('Smile&Pay unavailable'),{status:response.status})
  return response.json()
}
export function checkout(value,mode){
  const u=new URL(value)
  // Only ZB-hosted checkout, never an arbitrary URL returned by a provider.
  const path=mode==='test'?/^\/wallet_sandbox_checkout\/?$/:/^\/wallet_(?:gateway_)?checkout\/?$/
  if(u.protocol!=='https:'||u.host!=='zbnet.zb.co.zw'||u.username||u.password||u.hash||!path.test(u.pathname)||
     [...u.searchParams.keys()].length!==1||!id(u.searchParams.get('reference')))throw Error('Invalid ZB checkout URL')
  return u.href
}
const canPay=o=>['Created','Pending','Failed'].includes(o.status)
const final=o=>['Paid','Test complete'].includes(o.status)
function view(o,withLink=true){
  const order=Object.fromEntries(fields.split(',').map(f=>[f,o[f]]))
  if(withLink&&canPay(o)&&o.link)order.link=checkout(o.link,o.mode)
  return order
}
async function legacy(db,invoice=null){
  const table=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='lw_orders'").first()
  if(!table)return []
  // A retired provider may still have a payable link. Do not start a second
  // live request for it even if the prior outcome was uncertain.
  const q=db.prepare("SELECT "+fields+" FROM lw_orders WHERE mode='live' AND status NOT IN ('Declined','Test complete')"+(invoice?' AND invoice=?':'')+" ORDER BY created DESC LIMIT 60")
  return (await (invoice?q.bind(invoice):q).all()).results
}
async function overview(env,admin=false){
  const db=env.SYNC
  const {results:channels}=await db.prepare('SELECT currency,mode FROM smile_settings WHERE active=1').all()
  const {results:orders}=await db.prepare('SELECT * FROM smile_orders ORDER BY created DESC LIMIT 60').all()
  const previous=await legacy(db)
  return json({provider:'smilepay',business:env.BILLPAY_NAME,channels,orders:orders.map(o=>view(o,!admin)),
    legacyOrders:admin?previous:previous.map(o=>({invoice:o.invoice,status:o.status})),liveAllowed:env.SMILEPAY_LIVE_ENABLED==='true'})
}
export async function owner(request,env){
  const url=new URL(request.url)
  if(request.method==='GET'&&url.pathname==='/owner')return ownerPage()
  if(request.method!=='POST'||url.pathname!=='/owner/api')return invalid('Unavailable',404)
  if(!ready(env))return invalid('Console is not provisioned.',503)
  const token=request.headers.get('Authorization')||''
  if(request.headers.get('Origin')!==url.origin||!/^Bearer [a-f0-9]{64}$/.test(token)||!equalHash(await digest('owner:'+token.slice(7)),env.OWNER_SHA256))return invalid('Check the owner access key.',403)
  if(!request.headers.get('Content-Type')?.startsWith('application/json'))return invalid()
  const raw=await request.text()
  if(raw.length>8192)return invalid()
  const data=JSON.parse(raw),db=env.SYNC
  await init(db)
  if(data.action==='view')return overview(env,true)
  const {currency,mode,key,secret}=data
  if(!Object.hasOwn(currencies,currency))return invalid('Select USD or ZiG.')
  const disable=db.prepare('UPDATE smile_settings SET active=0 WHERE currency=? AND active=1').bind(currency)
  if(data.action==='disable')await disable.run()
  else if(data.action==='save'){
    if(!['test','live'].includes(mode)||mode==='live'&&(env.SMILEPAY_LIVE_ENABLED!=='true'||data.liveConfirmed!==true))return invalid('Live checkout is locked until sandbox verification.')
    if(typeof key!=='string'||typeof secret!=='string'||!/^\S{8,512}$/.test(key)||!/^\S{8,512}$/.test(secret)||key===secret)return invalid('Enter the ZB merchant API key and API secret.')
    const ref=crypto.randomUUID(),sealed=await crypt(env,ref,{key,secret},true)
    await db.batch([disable,db.prepare('INSERT INTO smile_settings VALUES(?,?,?,?,1,?)').bind(ref,currency,mode,sealed,Date.now())])
  }else return invalid()
  return overview(env,true)
}
const getOrder=(db,ref)=>db.prepare('SELECT * FROM smile_orders WHERE ref=?').bind(ref).first()
function matchesAmount(raw,cents){
  return /^\d+(?:\.\d{1,2})?$/.test(String(raw))&&Number(raw).toFixed(2)===money(cents)
}
async function check(env,row,transport){
  if(!row||!id(row.ref))throw Error('Unknown request')
  const credentials=await config(env,row.provider)
  const data=await invoke(transport,row.mode,credentials,'/payments/transaction/'+row.ref+'/status/check')
  // The public docs specify the callback fields but not a complete status
  // response example. Fail closed if the authenticated response omits any
  // payment evidence; confirm its actual shape with authorized sandbox access.
  const remote=data.reference??data.transactionReference
  if(data.orderReference!==row.ref||!id(remote)||row.remote&&row.remote!==remote||
     String(data.currencyCode)!==currencies[row.currency]||!matchesAmount(data.amount,row.amount))throw Error('Payment evidence mismatch')
  if(data.currency!==undefined&&data.currency!==row.currency)throw Error('Currency mismatch')
  const statuses=new Map([['PAID','Paid'],['SUCCESS','Paid'],['PENDING','Pending'],['PROCESSING','Pending'],['FAILED','Failed'],['CANCELLED','Cancelled'],['EXPIRED','Expired'],['REFUNDED','Refunded'],['DISPUTED','Disputed']])
  let next=statuses.get(data.status)
  if(!next||final(row)&&!['Paid','Refunded','Disputed'].includes(next))throw Error('Unconfirmed state')
  // Only wallet payments may settle an invoice through this integration.
  if(next==='Paid'&&!['WALLETPLUS','SMILECASH'].includes(data.paymentOption??data.paymentMethod))throw Error('SmileCash payment not verified')
  if(next==='Paid'&&row.mode==='test')next='Test complete'
  await env.SYNC.prepare(`UPDATE smile_orders SET remote=?,status=?,updated=? WHERE ref=? AND status NOT IN ('Refunded','Disputed')
    AND (status NOT IN ('Paid','Test complete') OR (remote=? AND ? IN ('Refunded','Disputed')))`).bind(remote,next,Date.now(),row.ref,remote,next).run()
  const current=await getOrder(env.SYNC,row.ref)
  if(current.status!==next||current.remote!==remote)throw Error('Concurrent payment update')
  return current
}
// Browser returns never change the ledger. Callbacks only trigger a fresh,
// authenticated status check, not trust any of the caller's payment claims.
export async function returned(request){
  return new Response('Return to BillPay and tap Check status. Payment is not confirmed by this page.',{headers:{'Content-Type':'text/plain;charset=UTF-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}})
}
export async function callback(request,env,transport=fetch){
  if(request.method!=='POST'||!ready(env))return invalid()
  const params=new URL(request.url).searchParams
  const ref=params.get('order'),token=params.get('token')
  if(!id(ref)||!id(token))return invalid()
  try{
    const row=await getOrder(env.SYNC,ref)
    if(!row||!equalHash(await digest(token),row.callback_token))return invalid('Unavailable',404)
    await check(env,row,transport)
    return json()
  }catch{return invalid('Payment not independently confirmed',503)}
}
export async function gateway(env,host,input,records,transport=fetch){
  if(!ready(env))return invalid('Owner setup required.',503)
  if(input.provider!=='smilepay')return invalid('Install the SmileCash update. New requests through older providers are disabled.',409)
  const db=env.SYNC
  await init(db)
  if(input.operation==='list')return overview(env)
  if(input.operation==='check'){
    if(!id(input.ref))return invalid()
    try{return json({order:view(await check(env,await getOrder(db,input.ref),transport))})}
    catch{return invalid('Unable to verify this payment. Check the merchant dashboard; no receipt has been recorded.',409)}
  }
  if(input.operation!=='create')return invalid()
  const bill=records?.documents.find(d=>d.id===input.invoice&&d.kind==='invoice')
  if(!bill||!Object.hasOwn(currencies,bill.currency)||!Number.isSafeInteger(bill.total)||!Number.isSafeInteger(bill.paid)||bill.total-bill.paid<100||bill.issue_date>new Date(Date.now()+7200000).toISOString().slice(0,10))return invalid('Choose an issued invoice with at least 1 currency unit outstanding.')
  const channel=await db.prepare('SELECT * FROM smile_settings WHERE active=1 AND currency=?').bind(bill.currency).first()
  if(!channel||input.mode!==channel.mode)return invalid('Check SmileCash settings and environment.',409)
  if(channel.mode==='live'&&env.SMILEPAY_LIVE_ENABLED!=='true')return invalid('Live checkout is locked until sandbox verification.',409)
  if(channel.mode==='live'&&(await legacy(db,bill.id)).length)return invalid('An existing payment request from the retired provider needs reconciliation before a new live request.',409)
  const credentials=await config(env,channel.id)
  const ref='BP-'+crypto.randomUUID().replaceAll('-',''),token=crypto.randomUUID().replaceAll('-',''),now=Date.now(),value=bill.total-bill.paid
  const saved=await db.prepare(`INSERT OR IGNORE INTO smile_orders(ref,invoice,number,currency,amount,paid,provider,mode,status,callback_token,created,updated)
    SELECT ?,?,?,?,?,?,?,?,'Starting',?,?,? WHERE EXISTS(SELECT 1 FROM smile_settings WHERE id=? AND active=1)
    AND (SELECT version FROM snapshots ORDER BY seq DESC LIMIT 1)=?`).bind(ref,bill.id,bill.number,bill.currency,value,bill.paid,channel.id,channel.mode,await digest(token),now,now,channel.id,input.version).run()
  if(!saved.meta.changes){
    const prior=await db.prepare("SELECT * FROM smile_orders WHERE invoice=? AND mode=? AND status NOT IN ('Declined','Test complete')").bind(bill.id,channel.mode).first()
    if(prior&&prior.amount===value&&prior.provider===channel.id)return json({order:view(prior)})
    return invalid('An earlier request or balance change needs review. Check payment history.',409)
  }
  try{
    const reply=await invoke(transport,channel.mode,credentials,'/payments/initiate-transaction',{
      orderReference:ref,amount:Number(money(value)),currencyCode:currencies[bill.currency],
      itemName:'Invoice INV-'+String(bill.number).padStart(4,'0'),itemDescription:'BillPay invoice payment',
      paymentMethod:'WALLETPLUS',returnUrl:host+'/payment/smilecash/return',resultUrl:host+'/payment/smilecash/result?order='+ref+'&token='+token
    })
    if(reply.responseCode!=='00'||!id(reply.transactionReference))throw Error('Initiation unconfirmed')
    const link=checkout(reply.paymentUrl,channel.mode)
    await db.prepare("UPDATE smile_orders SET status='Created',link=?,remote=? WHERE ref=? AND status='Starting'").bind(link,reply.transactionReference,ref).run()
    return json({order:view(await getOrder(db,ref))})
  }catch(e){
    // A timeout or unexpected reply may have created a provider transaction.
    const declined=[401,403,422].includes(e.status)
    await db.prepare("UPDATE smile_orders SET status=? WHERE ref=? AND status='Starting'").bind(declined?'Declined':'Review',ref).run()
    return invalid(declined?'Smile&Pay declined the request. Check merchant credentials.':'Initiation uncertain. Check ZB merchant dashboard before retrying.',declined?422:502)
  }
}
