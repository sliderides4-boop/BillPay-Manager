import {Capacitor,CapacitorHttp} from '@capacitor/core'
import {exportRecords,importRecords,empty} from '../cloud/records.mjs'
import {books} from '../src/books.ts'
import {digest} from '../worker/auth.ts'

export async function exchange(db,token,{workspace,endpoint,secret,command,invoice,operation,mode,ref,reference}){
  if(command==='payment'&&endpoint!=='https://billpay-sync.sliderides4.workers.dev')throw Error('Use the BillPay payment server.')
  const user=db.exec('SELECT b.name FROM businesses b JOIN sessions s ON b.owner_id=s.owner_id WHERE b.id=? AND s.token_hash=? AND s.expires>?',
    [workspace,await digest(token),Math.floor(Date.now()/1000)])
  if(!user.length) throw Error('Sign in again.')
  const name=user[0].values[0][0]
  const origin=new URL(endpoint)
  if(origin.protocol!=='https:' || origin.origin!==endpoint || !/^[a-f0-9]{64}$/.test(secret)) throw Error('Check the HTTPS origin and pairing key.')
  const local=exportRecords(db,workspace)
  const hash=await digest(JSON.stringify(local))
  db.run('CREATE TABLE IF NOT EXISTS sync_state (business TEXT PRIMARY KEY, origin TEXT, version TEXT)')
  const last=db.exec('SELECT origin,version FROM sync_state WHERE business=?',[workspace])[0]?.values[0]
  if(last && last[0]!==endpoint) throw Error('Workspace already paired with another server.')
  async function call(action,extra={}){
    const url=endpoint+'/billpay/v1/'+action
    const headers={'Content-Type':'application/json',Authorization:'Bearer '+secret}
    const data={name,...extra}
    let status,reply
    try{
      if(Capacitor.isNativePlatform()){
        const response=await CapacitorHttp.post({url,headers,data,disableRedirects:true,connectTimeout:10000,readTimeout:60000})
        status=response.status
        reply=response.data
      }else{
        const response=await fetch(url,{method:'POST',redirect:'error',headers,body:JSON.stringify(data)})
        status=response.status
        reply=await response.json()
      }
    }catch{throw Error('Connection interrupted. Check sync or FDMS status before retrying.')}
    if(action==='payment'&&status!==200&&reply?.error)throw Error(reply.error)
    if(status!==200 || !reply?.ok) throw Error(status===409?'Conflict or unresolved submission. Records preserved. Review server history.':status===403?'Check the pairing key and business name.':'Service unavailable. Check configuration and sandbox status.')
    return reply
  }
  if(command!=='sync'){
    if(!last || last[1]!==hash) throw Error('Sync this workspace first.')
    if(command==='payment')return JSON.stringify(await call('payment',{provider:'smilepay',operation,mode,ref,reference,invoice,version:hash}))
    return (await call(command,{invoice,version:hash})).message
  }
  const remote=await call('head')
  let version=remote.version, result='Up to date'
  if(version!==hash){
    if((!last && empty(local) && version) || (last && hash===last[1] && version)){
      const pulled=await call('pull',{version})
      if(await digest(JSON.stringify(pulled.records))!==version) throw Error('Remote snapshot changed. Retry sync.')
      for(const currency of ['USD','ZWG']) books({events:pulled.records.trade_events.filter(e=>e.currency===currency),invoices:[],payments:[]})
      importRecords(db,workspace,pulled.records)
      result='Downloaded records'
    }else if((last?.[1]??null)===version){
      const saved=await call('push',{version,records:local})
      if(saved.version!==hash) throw Error('Sync not confirmed. Check again.')
      version=hash
      result='Uploaded records'
    }else throw Error('Both copies contain changes. Nothing overwritten. Keep both copies for reconciliation.')
  }
  db.run('INSERT OR REPLACE INTO sync_state VALUES (?,?,?)',[workspace,endpoint,version])
  return result+' · '+new Date().toLocaleString()
}
