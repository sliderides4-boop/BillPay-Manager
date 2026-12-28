import {session,remember} from './session'
import {Capacitor,registerPlugin} from '@capacitor/core'
import {queueFor} from './reminder-data'
import {digest} from '../worker/auth.ts'
const plugin=registerPlugin('FdmsTest')
const reminders=registerPlugin('BillPayReminders')
import initSqlJs from 'sql.js'
import wasm from 'sql.js/dist/sql-wasm-browser.wasm?url'
import initial from '../migrations/0001_initial.sql?raw'
import trade from '../migrations/0002_trade.sql?raw'
import app from '../worker/index'

const migrations=[initial,trade]
const sqlite=initSqlJs({locateFile:()=>wasm})
const storage=new Promise((resolve,reject)=>{
  const req=indexedDB.open('billpay-local',1)
  req.onupgradeneeded=()=>req.result.createObjectStore('snapshots')
  req.onsuccess=()=>resolve(req.result)
  req.onerror=()=>reject(req.error)
})
async function snapshot(bytes){
  const db=await storage
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('snapshots',bytes?'readwrite':'readonly')
    const store=tx.objectStore('snapshots')
    const op=bytes?store.put(bytes,'database'):store.get('database')
    tx.oncomplete=()=>resolve(op.result)
    tx.onabort=()=>reject(tx.error)
  })
}

// Pause the old queue before committing any new balances. A crash between commits
// leaves sending paused until this workspace is next opened, never using stale amounts.
async function save(db,workspace){
  if(!workspace||!Capacitor.isNativePlatform())return snapshot(db.export())
  await reminders.manage({workspace,action:'pause'})
  await snapshot(db.export())
  try{await reminders.manage({workspace,action:'replace',rows:queueFor(db,workspace)})}
  catch{/* Next read reconstructs a paused queue. The accounting transaction already committed. */}
}

export function reminderSettings(options){
  return navigator.locks.request('billpay-device-db',async()=>{
    const SQL=await sqlite
    const db=new SQL.Database(await snapshot())
    try{
      const {workspace}=options
      const hash=await digest(await session())
      if(!db.exec('SELECT 1 FROM businesses b JOIN sessions s ON s.owner_id=b.owner_id WHERE b.id=? AND s.token_hash=? AND s.expires>?',[workspace,hash,Math.floor(Date.now()/1000)]).length)
        throw Error('Sign in again.')
      return await reminders.manage({...options,rows:queueFor(db,workspace)})
    }finally{db.close()}
  })
}

// Implement only the prepared statement and transactional batch operations used by the shared API.
function adapter(db){
  function prepare(sql){
    let params=[]
    function run(){
      const stmt=db.prepare(sql)
      const results=[]
      try{
        stmt.bind(params)
        while(stmt.step()) results.push(stmt.getAsObject())
        return {results,meta:{changes:db.getRowsModified()}}
      }finally{stmt.free()}
    }
    return {bind(...args){params=args;return this},run,all:run,first:()=>run().results[0]??null}
  }
  function batch(statements){
    db.run('BEGIN')
    try{
      const result=statements.map(s=>s.run())
      db.run('COMMIT')
      return result
    }catch(error){db.run('ROLLBACK');throw error}
  }
  return {prepare,batch}
}

async function request(path,options){
  const SQL=await sqlite
  const db=new SQL.Database(await snapshot())
  try{
    db.run('PRAGMA foreign_keys=ON')
    const version=db.exec('PRAGMA user_version')[0].values[0][0]
    if(version>migrations.length) throw new Error('Update BillPay to open this database.')
    for(const script of migrations.slice(version)) db.exec(script)
    db.run('PRAGMA user_version='+migrations.length)
    const device={token:await session()}
    const response=await app.fetch(new Request(new URL(path,location.origin),options),{DB:adapter(db),device})
    // Acknowledge writes only after the IndexedDB transaction has committed.
    if(response.status<500 && (options.method || version!==migrations.length)){
      const workspace=new Headers(options.headers).get('X-Workspace')
      await save(db,/^\/api\/(documents|customers|reconcile)(\/|$)/.test(path)?workspace:null)
      if(device.token!==await session())await remember(device.token)
    }
    if(response.status===401&&path==='/api/session')await remember('')
    return response
  }finally{db.close()}
}
export function localRequest(path,options){
  return navigator.locks.request('billpay-device-db',()=>request(path,options))
}

export async function connect(options){
  return navigator.locks.request('billpay-device-db',async()=>{
    const {exchange}=await import('./cloud')
    const SQL=await sqlite
    const db=new SQL.Database(await snapshot())
    try{
      db.run('PRAGMA foreign_keys=ON')
      const result=await exchange(db,await session(),options)
      if(options.command==='sync') await save(db,options.workspace)
      return result
    }finally{db.close()}
  })
}

export async function fiscal(options){
  return navigator.locks.request('billpay-device-db',async()=>{
    const {testDevice}=await import('./fdms')
    const SQL=await sqlite
    const db=new SQL.Database(await snapshot())
    try{
      return await testDevice(db,await session(),options,params=>{
        if(!Capacitor.isNativePlatform()) throw Error('Use the Android app to connect a test device.')
        return plugin.exchange(params)
      },()=>snapshot(db.export()))
    }catch(error){
      if(error.code==='REVIEW') throw Error('Check the fiscal day, receipt history and tax settings before proceeding.')
      throw error
    }finally{db.close()}
  })
}
