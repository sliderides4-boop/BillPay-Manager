import test from 'node:test'
import assert from 'node:assert/strict'
import {activeVersion,validateTarget,validateMigrations,readHead,validateContinuity,origin} from '../cloud/d1/deploy-guard.mjs'
const id='12345678-1234-4234-8234-123456789abc'
const target=()=>({subdomain:{subdomain:'sliderides4'},script:{enabled:true},settings:{bindings:[
  {name:'SYNC',type:'d1',database_id:id},...['BILLPAY_NAME','BILLPAY_TOKEN_SHA256','OWNER_SHA256'].map(name=>({name,type:'secret_text'}))
]},databases:[{name:'billpay-sync',uuid:id}]})
test('exact existing worker, D1 and secret binding names accepted',()=>assert.equal(validateTarget(target()),id))
test('wrong account or disabled public worker fails',()=>{
  const t=target();t.subdomain.subdomain='other';assert.throws(()=>validateTarget(t),/origin/)
  const d=target();d.script.enabled=false;assert.throws(()=>validateTarget(d),/origin/)
})
test('absent or mismatched D1 fails without provisioning',()=>{
  for(const list of [[],[{name:'billpay-sync',uuid:'different'}]]){const t=target();t.databases=list;assert.throws(()=>validateTarget(t),/SYNC database/)}
})
test('missing owner or pairing binding fails',()=>{
  for(const n of ['OWNER_SHA256','BILLPAY_NAME','BILLPAY_TOKEN_SHA256']){const t=target();t.settings.bindings=t.settings.bindings.filter(b=>b.name!==n);assert.throws(()=>validateTarget(t),/Missing/)}
})
test('rejects live true, hidden live value and unexpected resource',()=>{
  for(const b of [{name:'SMILEPAY_LIVE_ENABLED',type:'plain_text',text:'true'},{name:'SMILEPAY_LIVE_ENABLED',type:'secret_text'},{name:'OTHER',type:'kv_namespace'}]){
    const t=target();t.settings.bindings.push(b);assert.throws(()=>validateTarget(t),/live mode|Unexpected/)
  }
  const t=target();t.settings.bindings.push({name:'SMILEPAY_LIVE_ENABLED',type:'plain_text',text:'false'});assert.equal(validateTarget(t),id)
})
test('only exact applied migration history passes',()=>{
  const applied=[{success:true,results:[{name:'0001_sync.sql'},{name:'0002_catalog.sql'}]}]
  assert.doesNotThrow(()=>validateMigrations(applied,['0001_sync.sql','0002_catalog.sql']))
  assert.throws(()=>validateMigrations(applied,['0001_sync.sql','0002_catalog.sql','0003.sql']),/Migration history/)
  assert.throws(()=>validateMigrations([],[]),/Cannot verify/)
})
test('read-only head requires correct URL, method and masked errors',async()=>{
  const version='a'.repeat(64)
  const env={name:'fictional-business',token:'b'.repeat(64)}
  assert.equal(await readHead({...env,fetcher:async(url,options)=>{
    assert.equal(url,origin+'/billpay/v1/head')
    assert.equal(options.method,'POST');assert.equal(options.redirect,'error')
    assert.deepEqual(JSON.parse(options.body),{name:env.name})
    assert.equal(options.headers.Authorization,'Bearer '+env.token)
    return Response.json({ok:true,version})
  }}),version)
  await assert.rejects(readHead({...env,fetcher:async()=>new Response('',{status:403})}),/pairing/)
  await assert.rejects(readHead({...env,fetcher:async()=>{throw Error(env.token)}}),e=>!e.message.includes(env.token))
  await assert.rejects(readHead({...env,fetcher:async()=>Response.json({ok:true})}),/pairing/)
})
test('snapshot head continuity rejects changed and reset values',()=>{
  validateContinuity(null,null);validateContinuity('a','a')
  assert.throws(()=>validateContinuity('a',null),/Snapshot head/)
  assert.throws(()=>validateContinuity('a','b'),/Snapshot head/)
})

test('rejects split rollout and newest unpublished version',()=>{
  const latest={items:[{id}]}
  assert.equal(activeVersion({deployments:[{versions:[{version_id:id,percentage:100}]}]},latest),id)
  assert.throws(()=>activeVersion({deployments:[{versions:[{version_id:id,percentage:50},{version_id:'x',percentage:50}]}]},latest),/sole active/)
  assert.throws(()=>activeVersion({deployments:[{versions:[{version_id:'x',percentage:100}]}]},latest),/sole active/)
})
