// Release-specific safety checks for the existing BillPay installation.
// Never print settings, credentials, business names or snapshot hashes.
export const origin='https://billpay-sync.sliderides4.workers.dev'
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const reject=message=>{throw Error(message+' Deployment stopped.')}
export function activeVersion(deployments,versions){
  const live=deployments?.deployments?.[0]?.versions
  const latest=versions?.items?.[0]?.id
  if(!Array.isArray(live)||live.length!==1||live[0].percentage!==100||!uuid.test(latest??'')||live[0].version_id!==latest)
    reject('Latest uploaded Worker version is not the sole active version.')
  return latest
}
export function validateTarget({subdomain,script,settings,databases}){
  if(subdomain?.subdomain!=='sliderides4'||script?.enabled!==true)
    reject('Cloudflare account or live Worker origin does not match.')
  const bindings=settings?.bindings
  if(!Array.isArray(bindings)) reject('Existing Worker settings unavailable.')
  const lookup=name=>{
    const found=bindings.filter(b=>b.name===name)
    if(found.length!==1) reject('Missing or ambiguous existing binding: '+name+'.')
    return found[0]
  }
  const sync=lookup('SYNC'), db=Array.isArray(databases)?databases.filter(d=>d.name==='billpay-sync'):[]
  if(sync.type!=='d1'||!uuid.test(sync.database_id??'')||db.length!==1||db[0].uuid!==sync.database_id)
    reject('Existing SYNC database does not match the account database.')
  for(const name of ['BILLPAY_NAME','BILLPAY_TOKEN_SHA256','OWNER_SHA256'])
    if(lookup(name).type!=='secret_text') reject('Existing protected binding not found: '+name+'.')
  for(const b of bindings){
    if(b.name==='SMILEPAY_LIVE_ENABLED'&&(b.type!=='plain_text'||b.text!=='false'))
      reject('SmileCash live mode is not confirmed off.')
    if(b.name!=='SYNC'&&!['secret_text','plain_text','json'].includes(b.type))
      reject('Unexpected non-inheritable Worker binding.')
  }
  return sync.database_id
}
export function validateMigrations(response,expected){
  if(!Array.isArray(response)||response.length!==1||response[0].success!==true||!Array.isArray(response[0].results))
    reject('Cannot verify the existing D1 migration history.')
  const names=response[0].results.map(row=>row.name)
  if(expected.length!==names.length||!expected.every(name=>names.includes(name)))
    reject('Migration history differs from this release; review separately.')
}
export async function readHead({name,token,fetcher=fetch}){
  let response, body
  try{
    response=await fetcher(origin+'/billpay/v1/head',{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({name})})
    if(response.ok) body=await response.json()
  }catch{reject('Could not verify the paired phone credentials.')}
  if(!response?.ok||body?.ok!==true||!(body.version===null||/^[a-f0-9]{64}$/.test(body.version??'')))
    reject('Existing business and phone pairing do not match CI credentials.')
  return body.version
}
export function validateContinuity(before,after){
  if(before!==after) reject('Snapshot head changed; inspect existing deployment and device activity before retrying.')
}
