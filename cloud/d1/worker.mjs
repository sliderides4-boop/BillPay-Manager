import {owner,gateway,callback,returned} from './smilepay.mjs'
import {callback as legacyCallback,returned as legacyReturned} from './linkwa.mjs'
import {catalog} from './catalog.mjs'
import {extendsHistory} from '../records.mjs'
import {validate} from '../validate.mjs'
import {digest,equalHash} from '../../worker/auth.ts'

const encoder=new TextEncoder()
const maxBytes=5_000_000
const reply=(status,data={})=>Response.json({...data,ok:status===200},{status,headers:{'Cache-Control':'no-store'}})
const latest=db=>db.prepare('SELECT seq,business,version FROM snapshots ORDER BY seq DESC LIMIT 1').first()

async function read(db,head){
  const {results}=await db.prepare('SELECT payload AS data FROM chunks WHERE seq=? ORDER BY part').bind(head.seq).all()
  const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false})
  let body=''
  for(const row of results){
    body+=decoder.decode(new Uint8Array(row.data),{stream:true})
  }
  body+=decoder.decode()
  if(await digest(body)!==head.version) throw Error('Snapshot integrity check failed')
  return JSON.parse(body)
}

async function sync(request,env){
  const path=new URL(request.url).pathname
  if(path==='/owner'||path==='/owner/api')return owner(request,env)
  if(path==='/payment/smilecash/result')return callback(request,env)
  if(path==='/payment/smilecash/return')return returned(request,env)
  if(path==='/payment/result')return legacyCallback(request,env)
  if(path==='/payment/return')return legacyReturned(request,env)
  if(request.method==='GET'&&path.startsWith('/billpay/v1/catalog/'))return catalog(path.slice('/billpay/v1/catalog/'.length),env.SYNC)
  if(request.method==='GET'&&path==='/health'){
    if(!env.BILLPAY_NAME||!/^[a-f0-9]{64}$/.test(env.BILLPAY_TOKEN_SHA256??'')) return reply(503)
    await latest(env.SYNC)
    return reply(200)
  }
  if(request.method!=='POST'||!/^\/billpay\/v1\/(head|push|pull|payment|open|close|status|submit)$/.test(path)) return reply(404)
  if(!env.BILLPAY_NAME||!/^[a-f0-9]{64}$/.test(env.BILLPAY_TOKEN_SHA256??'')) return reply(503)
  const auth=request.headers.get('Authorization')??''
  if(!equalHash(await digest(auth),env.BILLPAY_TOKEN_SHA256)) return reply(403)
  const action=path.split('/').pop()
  if(!['head','push','pull','payment'].includes(action)) return reply(503)
  if(request.headers.get('Content-Type')?.split(';')[0]!=='application/json') return reply(415)
  if(Number(request.headers.get('Content-Length'))>maxBytes) return reply(413)
  let input
  try{
    const reader=request.body.getReader()
    const decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false})
    let size=0,raw=''
    while(true){
      const {done,value}=await reader.read()
      if(done) break
      size+=value.length
      if(size>maxBytes){await reader.cancel();return reply(413)}
      raw+=decoder.decode(value,{stream:true})
    }
    input=JSON.parse(raw+decoder.decode())
  }catch{return reply(400)}
  if(input?.name!==env.BILLPAY_NAME) return reply(403)
  const db=env.SYNC
  const current=await latest(db)
  if(current&&current.business!==input.name) return reply(403)
  const version=current?.version??null
  if(action==='head') return reply(200,{version})
  if(input.version!==version) return reply(409)
  const old=current?await read(db,current):null
  if(action==='payment')return gateway(env,new URL(request.url).origin,input,old)
  if(action==='pull') return old?reply(200,{records:old}):reply(409)
  try{
    validate(input.records)
    extendsHistory(old??{customers:[],documents:[],payments:[],trade_events:[]},input.records)
  }catch{return reply(422)}
  const body=JSON.stringify(input.records)
  const hash=await digest(body)
  if(hash===version) return reply(200,{version})
  const seq=(current?.seq??0)+1
  const batch=[db.prepare('INSERT INTO snapshots(seq,business,version,previous) VALUES(?,?,?,?)')
    .bind(seq,input.name,hash,version)]
  const bytes=encoder.encode(body)
  // Stay below D1's row size limit, even for multi-byte descriptions.
  for(let start=0,part=0;start<bytes.length;start+=500000,part++){
    batch.push(db.prepare('INSERT INTO chunks(seq,part,payload) VALUES(?,?,?)')
      .bind(seq,part,bytes.slice(start,start+500000).buffer))
  }
  batch.push(db.prepare('DELETE FROM snapshots WHERE seq<=?').bind(seq-3))
  try{await db.batch(batch)}
  catch(error){
    if(String(error).includes('stale_snapshot')||(await latest(db))?.seq!==current?.seq) return reply(409)
    throw error
  }
  return reply(200,{version:hash})
}

export default {
  async fetch(request,env){
    try{return await sync(request,env)}
    catch{return reply(503)}
  }
}
