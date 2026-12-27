import {fiscalDay} from './fiscal.mjs'
import {request} from 'node:https'
import {readFileSync} from 'node:fs'
import {createHash,sign} from 'node:crypto'

function requireState(ok){if(!ok) throw Object.assign(Error('Review FDMS state'),{code:'REVIEW'})}
function signature(key,text){
  return {hash:createHash('sha256').update(text).digest('base64'),signature:sign('sha256',Buffer.from(text),key).toString('base64')}
}
function sender(env,key){
  const cert=readFileSync(env.FDMS_CERT)
  return (method,data)=>new Promise((resolve,reject)=>{
    const req=request({
      hostname:'fdmsapitest.zimra.co.zw',path:'/Device/v1/'+env.FDMS_ID+'/'+method,
      method:data?'POST':'GET',cert,key,signal:AbortSignal.timeout(35000),
      headers:{DeviceModelName:env.FDMS_MODEL,DeviceModelVersion:env.FDMS_VERSION,'Content-Type':'application/json'}
    },res=>{
      let raw=''
      res.setEncoding('utf8')
      res.on('data',s=>{raw+=s})
      res.on('error',reject)
      res.on('end',()=>{
        try{
          const value=JSON.parse(raw)
          if(res.statusCode!==200||!value.operationID) throw Error('FDMS response requires review')
          resolve(value)
        }catch(e){reject(e)}
      })
    })
    req.on('error',reject)
    req.end(data?JSON.stringify(data):undefined)
  })
}

export async function sandbox(db,env,action,d,transport){
  const device=env.FDMS_ID
  requireState(/^[1-9]\d{0,9}$/.test(device))
  const key=transport?transport.key:readFileSync(env.FDMS_KEY)
  const send=transport?.send??sender(env,key)
  const ledger={
    pending:()=>db.prepare('SELECT id FROM operations WHERE response IS NULL').get(),
    begin:(id,no,method,body)=>db.prepare('INSERT INTO operations VALUES(?,?,?,?,NULL)').run(id,no,method,body),
    finish:(reply,id)=>db.prepare('UPDATE operations SET response=? WHERE id=?').run(reply,id),
    entries:day=>db.prepare('SELECT * FROM operations WHERE day=? ORDER BY rowid').all(day),
    has:id=>db.prepare('SELECT id FROM operations WHERE id=?').get(id)
  }
  return fiscalDay({device,send,sign:text=>signature(key,text),ledger,tin:env.FDMS_TIN,hs:env.FDMS_HS,taxId:env.FDMS_TAX_ID},action,d)
}
