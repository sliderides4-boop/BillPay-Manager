import {createServer} from 'node:http'
import {DatabaseSync} from 'node:sqlite'
import {createHash,timingSafeEqual} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {tables,extendsHistory} from './records.mjs'
import {books} from '../src/books.ts'
import {sandbox} from './zimra.mjs'

function validate(records){
  if(Object.keys(records).length!==4) throw Error()
  for(const [table,fields] of Object.entries(tables)){
    for(const row of records[table]){
      if(Object.keys(row).join(',')!==fields || Object.values(row).some(v=>typeof v!=='string'&&!Number.isSafeInteger(v))) throw Error()
    }
  }
  const customers=new Set(records.customers.map(c=>c.id))
  const paid=new Map()
  for(const d of records.documents){
    if(!customers.has(d.customer_id)||!['invoice','quote'].includes(d.kind)||!['USD','ZWG'].includes(d.currency)||
       d.total!==d.subtotal+d.tax||d.tax<0||d.subtotal<=0||d.paid<0||d.paid>d.total) throw Error()
    if(d.kind==='invoice') paid.set(d.id,0)
  }
  for(const p of records.payments){
    if(p.amount<=0||!paid.has(p.document_id)) throw Error()
    paid.set(p.document_id,paid.get(p.document_id)+p.amount)
  }
  for(const d of records.documents) if((paid.get(d.id)??0)!==d.paid) throw Error()
  for(const currency of ['USD','ZWG']){
    const events=records.trade_events.filter(e=>e.currency===currency)
    if(events.some((e,i)=>e.revision!==i+1)) throw Error()
    books({events,invoices:[],payments:[]})
  }
}

export function service(env,transport){
  const key=env.BILLPAY_TOKEN
  if(!/^[a-f0-9]{64}$/.test(key)||!env.BILLPAY_NAME||!env.BILLPAY_DB) throw Error('Supply a random 32-byte hex key, business name and database path.')
  const db=new DatabaseSync(env.BILLPAY_DB)
  db.exec(`CREATE TABLE IF NOT EXISTS versions(seq INTEGER PRIMARY KEY,hash TEXT UNIQUE,body TEXT NOT NULL,created TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE IF NOT EXISTS identity(name TEXT PRIMARY KEY,device TEXT);
    CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY,day INTEGER,kind TEXT,request TEXT,response TEXT);`)
  if(!db.prepare('SELECT 1 FROM identity').get()) db.prepare('INSERT INTO identity VALUES(?,?)').run(env.BILLPAY_NAME,env.FDMS_ID||null)
  const identity=db.prepare('SELECT * FROM identity').get()
  if(identity.name!==env.BILLPAY_NAME || (identity.device && identity.device!==env.FDMS_ID)) throw Error('Use a dedicated database for each business and device.')
  if(!identity.device && env.FDMS_ID) db.prepare('UPDATE identity SET device=?').run(env.FDMS_ID)
  let busy=false
  const server=createServer(async(req,res)=>{
    const reply=(status,data={})=>{
      res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'})
      res.end(JSON.stringify({...data,ok:status===200}))
    }
    const auth=Buffer.from(req.headers.authorization||'')
    const expected=Buffer.from('Bearer '+key)
    if(auth.length!==expected.length||!timingSafeEqual(auth,expected)) return reply(403)
    if(req.method!=='POST'||!/^\/billpay\/v1\/(head|push|pull|status|open|submit|close)$/.test(req.url)) return reply(404)
    const action=req.url.split('/').at(-1)
    let owns=false
    try{
      const parts=[]
      let size=0
      for await(const chunk of req){
        size+=chunk.length
        if(size>5000000) return reply(413)
        parts.push(chunk)
      }
      const input=JSON.parse(Buffer.concat(parts).toString())
      if(input.name!==env.BILLPAY_NAME) return reply(403)
      if(busy) return reply(409)
      busy=owns=true
      const current=db.prepare('SELECT hash,body FROM versions ORDER BY seq DESC LIMIT 1').get()
      const version=current?.hash??null
      if(action==='head') return reply(200,{version})
      if(input.version!==version) return reply(409)
      const records=current?JSON.parse(current.body):null
      if(action==='push'){
        validate(input.records)
        extendsHistory(records??{customers:[],documents:[],payments:[],trade_events:[]},input.records)
        const body=JSON.stringify(input.records)
        const hash=createHash('sha256').update(body).digest('hex')
        if(hash!==version) db.prepare('INSERT INTO versions(hash,body) VALUES (?,?)').run(hash,body)
        return reply(200,{version:hash})
      }
      if(!records) return reply(409)
      if(action==='pull') return reply(200,{records})
      if(!env.FDMS_ID) return reply(503)
      const invoice=records.documents.find(d=>d.id===input.invoice)
      return reply(200,{message:await sandbox(db,env,action,invoice,transport)})
    }catch(error){return reply(error.code==='REVIEW'?409:422)}
    finally{if(owns) busy=false}
  })
  server.on('close',()=>db.close())
  return server
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  process.umask(0o077)
  service(process.env).listen(Number(process.env.PORT||8788),'127.0.0.1')
}
