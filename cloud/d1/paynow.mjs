import {digest,equalHash} from '../../worker/auth.ts'
import {ownerPage} from './owner.mjs'
const utf=new TextEncoder()
const json=(data,status=200)=>Response.json({...data,ok:status===200},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
const invalid=(reason='Request declined',code=400)=>json({error:reason},code)
const ready=env=>/^[0-9a-f]{64}$/.test(env.OWNER_SHA256||'')&&/^[0-9a-f]{64}$/.test(env.BILLPAY_TOKEN_SHA256||'')&&env.OWNER_SHA256!==env.BILLPAY_TOKEN_SHA256
const validCurrency=c=>['USD','ZWG'].includes(c)
const amount=cents=>(cents/100).toFixed(2)
const schema=[
  'CREATE TABLE IF NOT EXISTS merchant_settings (id TEXT PRIMARY KEY,currency TEXT,mode TEXT,sealed TEXT,active INTEGER,created INTEGER)',
  'CREATE UNIQUE INDEX IF NOT EXISTS one_active ON merchant_settings(currency) WHERE active=1',
  'CREATE TABLE IF NOT EXISTS checkout_orders (ref TEXT PRIMARY KEY,invoice TEXT,number INTEGER,currency TEXT,amount INTEGER,paid INTEGER,provider TEXT,mode TEXT,status TEXT,remote TEXT,link TEXT,poll TEXT,created INTEGER,updated INTEGER)',
  "CREATE UNIQUE INDEX IF NOT EXISTS one_open ON checkout_orders(invoice) WHERE status NOT IN ('Cancelled','Failed','Test complete')"
]
async function init(db){await db.batch(schema.map(sql=>db.prepare(sql)))}
async function crypt(env,id,data,encode){
  const raw=await crypto.subtle.digest('SHA-256',utf.encode('billpay-v1/'+env.OWNER_SHA256+'/'+env.BILLPAY_TOKEN_SHA256))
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
export async function paynowHash(values,key){
  const hash=await crypto.subtle.digest('SHA-512',utf.encode([...values].join('')+key))
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('').toUpperCase()
}
export async function signed(raw,key){
  const fields=Object.create(null),values=[]
  for(const [name,value] of new URLSearchParams(raw)){
    const k=name.toLowerCase()
    if(k in fields||!k)throw Error('Invalid response')
    fields[k]=value
    if(k!=='hash')values.push(value)
  }
  if(!fields.hash||!equalHash(await paynowHash(values,key),fields.hash.toUpperCase()))throw Error('Unverified')
  return fields
}
export function providerURL(url,kind){
  const u=new URL(url)
  if(u.protocol!=='https:'||!['www.paynow.co.zw','paynow.co.zw'].includes(u.host)||u.username||u.password||
    !(kind==='poll'?/^\/interface\/checkpayment\/?$/i:/^\/payment\//i).test(u.pathname))throw Error('Invalid provider URL')
  return u.href
}
async function post(url,body,transport){
  const res=await transport(url,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body,
    redirect:'error',signal:AbortSignal.timeout(15000)})
  if(!res.ok)throw Error('Provider unavailable')
  return res.text()
}
async function config(env,id){
  const row=await env.SYNC.prepare('SELECT * FROM merchant_settings WHERE id=?').bind(id).first()
  return crypt(env,row.id,row.sealed,false)
}
const fields='ref,invoice,number,currency,amount,paid,mode,status,remote,created,updated'
async function overview(env,owner=false){
  const db=env.SYNC
  const {results}=await db.prepare('SELECT * FROM merchant_settings WHERE active=1').all()
  const channels=await Promise.all(results.map(async r=>{
    const basic={currency:r.currency,mode:r.mode}
    if(!owner)return basic
    const {integration,email}=await crypt(env,r.id,r.sealed,false)
    return {...basic,integration,email}
  }))
  const {results:orders}=await db.prepare('SELECT '+fields+' FROM checkout_orders ORDER BY created DESC LIMIT 60').all()
  return json({business:env.BILLPAY_NAME,channels,orders})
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
  const {currency,mode,integration,key,email}=data
  if(!validCurrency(currency))return invalid()
  const disable=db.prepare('UPDATE merchant_settings SET active=0 WHERE currency=? AND active=1').bind(currency)
  if(data.action==='disable')await disable.run()
  else if(data.action==='save'){
    if(!['test','live'].includes(mode)||mode==='live'&&data.liveConfirmed!==true||
       typeof integration!=='string'||!/^\d{1,15}$/.test(integration)||typeof key!=='string'||!/^\S{12,160}$/.test(key)||
       typeof email!=='string'||email.length>254||!/^\S+@\S+\.\S+$/.test(email))return invalid('Check the integration, email and mode.')
    const id=crypto.randomUUID()
    const sealed=await crypt(env,id,{integration,key,email},true)
    await db.batch([disable,db.prepare('INSERT INTO merchant_settings VALUES(?,?,?,?,1,?)').bind(id,currency,mode,sealed,Date.now())])
  }else return invalid()
  return overview(env,true)
}
async function getOrder(db,ref){return db.prepare('SELECT * FROM checkout_orders WHERE ref=?').bind(ref).first()}
function result(row){
  const order=Object.fromEntries(fields.split(',').map(f=>[f,row[f]]))
  if(['Created','Sent'].includes(row.status)&&row.link) order.link=providerURL(row.link,'link')
  return json({order})
}
async function check(env,row,source,transport){
  const {key}=await config(env,row.provider)
  function validate(data){
    if(data.reference!==row.ref||data.amount!==amount(row.amount)||!/^\d{1,30}$/.test(data.paynowreference||'')||
      row.remote&&data.paynowreference!==row.remote)throw Error('Order mismatch')
  }
  if(source!==null)validate(await signed(source,key))
  if(!row.poll)throw Error('Missing poll URL')
  const report=await signed(await post(providerURL(row.poll,'poll'),'',transport),key)
  validate(report)
  if(report.currency&&report.currency.toUpperCase()!==row.currency)throw Error('Currency mismatch')
  const allowed=['Paid','Created','Sent','Cancelled','Disputed','Refunded','Awaiting Delivery','Delivered','Failed']
  const status=allowed.find(s=>s.toLowerCase()===report.status?.toLowerCase())
  if(!status)throw Error('Unknown status')
  const next=row.mode==='test'&&status==='Paid'?'Test complete':status
  if(['Refunded','Cancelled','Failed'].includes(row.status)||
    ['Paid','Test complete','Disputed'].includes(row.status)&&!['Refunded','Disputed','Paid'].includes(status))return result(row)
  const db=env.SYNC
  await db.prepare('UPDATE checkout_orders SET remote=?,status=?,updated=? WHERE ref=? AND status=? AND (remote IS NULL OR remote=?)')
    .bind(report.paynowreference,next,Date.now(),row.ref,row.status,report.paynowreference).run()
  return result(await getOrder(db,row.ref))
}
export async function callback(request,env,transport=fetch){
  if(request.method!=='POST'||!ready(env)||Number(request.headers.get('Content-Length'))>16384)return invalid()
  const raw=await request.text()
  if(raw.length>16384)return invalid()
  const ref=new URL(request.url).searchParams.get('id')
  if(!/^[a-f0-9]{32}$/.test(ref||''))return invalid()
  const order=await getOrder(env.SYNC,ref)
  if(!order)return invalid()
  try{await check(env,order,raw,transport);return json({})}catch{return invalid('Unconfirmed',409)}
}

export async function gateway(env,origin,input,records,transport=fetch){
  if(!ready(env))return invalid('Owner setup required.',503)
  const db=env.SYNC
  await init(db)
  if(input.operation==='list')return overview(env)
  if(input.operation==='check'){
    const row=await getOrder(db,input.ref)
    if(!row)return invalid()
    try{return await check(env,row,null,transport)}catch{return invalid('Could not verify this payment. Do not repeat it.',502)}
  }
  if(input.operation!=='create')return invalid()
  const bill=records?.documents.find(d=>d.id===input.invoice&&d.kind==='invoice')
  if(!bill||bill.paid>=bill.total||!validCurrency(bill.currency)||bill.issue_date>new Date(Date.now()+7200000).toISOString().slice(0,10))return invalid('Select an unpaid invoice issued by today.')
  const channel=await db.prepare('SELECT * FROM merchant_settings WHERE active=1 AND currency=?').bind(bill.currency).first()
  if(!channel||input.mode!==channel.mode)return invalid('Check the enabled currency and mode.',409)
  const {integration,key,email}=await config(env,channel.id)
  const ref=crypto.randomUUID().replaceAll('-',''),now=Date.now()
  const value=bill.total-bill.paid
  const saved=await db.prepare(`INSERT OR IGNORE INTO checkout_orders(ref,invoice,number,currency,amount,paid,provider,mode,status,created,updated)
    SELECT ?,?,?,?,?,?,?,?,'Starting',?,? WHERE EXISTS(SELECT 1 FROM merchant_settings WHERE id=? AND active=1)
    AND (SELECT version FROM snapshots ORDER BY seq DESC LIMIT 1)=?`)
    .bind(ref,bill.id,bill.number,bill.currency,value,bill.paid,channel.id,channel.mode,now,now,channel.id,input.version).run()
  if(!saved.meta.changes){
    const prior=await db.prepare("SELECT * FROM checkout_orders WHERE invoice=? AND status NOT IN ('Cancelled','Failed','Test complete')").bind(bill.id).first()
    if(prior&&prior.amount===value&&prior.provider===channel.id)return result(prior)
    return invalid('An earlier request or a balance change needs review. Sync before continuing.',409)
  }
  const args=new URLSearchParams({id:integration,reference:ref,merchanttrace:ref,amount:amount(value),additionalinfo:'Invoice '+bill.number,
    returnurl:origin+'/payment/return',resulturl:origin+'/payment/result?id='+ref})
  if(channel.mode==='test')args.set('authemail',email)
  args.set('status','Message')
  args.set('hash',await paynowHash(args.values(),key))
  try{
    const raw=await post('https://www.paynow.co.zw/interface/initiatetransaction',args.toString(),transport)
    if(/^status=error(&|$)/i.test(raw)){
      await db.prepare("UPDATE checkout_orders SET status='Failed' WHERE ref=?").bind(ref).run()
      return invalid('Paynow declined this setup. Check the credentials and currency.',422)
    }
    const data=await signed(raw,key)
    if(data.status?.toLowerCase()!=='ok')throw Error()
    await db.prepare("UPDATE checkout_orders SET status='Created',link=?,poll=?,remote=? WHERE ref=? AND status='Starting'")
      .bind(providerURL(data.browserurl,'link'),providerURL(data.pollurl,'poll'),data.paynowreference||null,ref).run()
    return result(await getOrder(db,ref))
  }catch{
    await db.prepare("UPDATE checkout_orders SET status='Review' WHERE ref=? AND status='Starting'").bind(ref).run()
    return invalid('Initiation uncertain. Check the merchant dashboard before repeating.',502)
  }
}
