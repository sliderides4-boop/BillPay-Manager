import {Capacitor,registerPlugin} from '@capacitor/core'
const plugin=registerPlugin('FdmsTest')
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
    const device={token:sessionStorage.getItem('session')||''}
    const response=await app.fetch(new Request(new URL(path,location.origin),options),{DB:adapter(db),device})
    // Acknowledge writes only after the IndexedDB transaction has committed.
    if(response.status<500 && (options.method || version!==migrations.length)){
      await snapshot(db.export())
      sessionStorage.setItem('session',device.token)
    }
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
      const result=await exchange(db,sessionStorage.getItem('session')||'',options)
      if(options.command==='sync') await snapshot(db.export())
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
      return await testDevice(db,sessionStorage.getItem('session')||'',options,params=>{
        if(!Capacitor.isNativePlatform()) throw Error('Use the Android app to connect a test device.')
        return plugin.exchange(params)
      },()=>snapshot(db.export()))
    }catch(error){
      if(error.code==='REVIEW') throw Error('Check the fiscal day, receipt history and tax settings before proceeding.')
      throw error
    }finally{db.close()}
  })
}
