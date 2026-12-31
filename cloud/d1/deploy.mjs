// Update the existing installation only. CI credentials are used for a read-only
// continuity check, never for replacing pairing secrets in the Worker.
import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync,rmSync,readdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {origin,activeVersion,validateTarget,validateMigrations,readHead,validateContinuity} from './deploy-guard.mjs'
const directory=fileURLToPath(new URL('.',import.meta.url))
const cli=fileURLToPath(new URL('../../node_modules/wrangler/bin/wrangler.js',import.meta.url))
const {BILLPAY_NAME,BILLPAY_TOKEN,CLOUDFLARE_ACCOUNT_ID,CLOUDFLARE_API_TOKEN,...rest}=process.env
const dry=process.argv.includes('--dry-run')
const preflight=process.argv.includes('--preflight-only')
if(!dry&&(!/^[a-f0-9]{32}$/i.test(CLOUDFLARE_ACCOUNT_ID??'')||!CLOUDFLARE_API_TOKEN||!BILLPAY_NAME?.trim()||!/^[0-9a-f]{64}$/.test(BILLPAY_TOKEN??'')))
  throw Error('Existing deployment credentials required; no setup or rotation performed.')
function run(args,capture=false){
  return execFileSync(process.execPath,[cli,...args],{cwd:directory,encoding:'utf8',
    env:{...rest,CLOUDFLARE_ACCOUNT_ID,CLOUDFLARE_API_TOKEN,WRANGLER_SEND_METRICS:'false'},stdio:['ignore',capture?'pipe':'inherit','inherit']})
}
async function api(path){
  try{
    const response=await fetch('https://api.cloudflare.com/client/v4/accounts/'+CLOUDFLARE_ACCOUNT_ID+path,
      {headers:{Authorization:'Bearer '+CLOUDFLARE_API_TOKEN},redirect:'error',signal:AbortSignal.timeout(15000)})
    if(response.ok){const data=await response.json();if(data.success===true)return data.result}
  }catch{}
  throw Error('Cloudflare target verification failed; nothing will be created.')
}
const config=JSON.parse(readFileSync(directory+'wrangler.json','utf8'))
const binding=config.d1_databases[0]
if(config.name!=='billpay-sync'||binding.binding!=='SYNC'||binding.database_name!=='billpay-sync')throw Error('Unexpected release configuration.')
async function target(){
  const base='/workers/scripts/billpay-sync'
  const [subdomain,script,deployments,versions]=await Promise.all(['/workers/subdomain',base+'/subdomain',base+'/deployments',base+'/versions'].map(api))
  const version=activeVersion(deployments,versions)
  const details=await api(base+'/versions/'+version)
  if(details.id!==version)throw Error('Cloudflare version changed during read.')
  const databases=JSON.parse(run(['d1','list','--json'],true))
  return {id:validateTarget({subdomain,script,settings:details.resources,databases}),version}
}
const cfg='.generated.json'
try{
  let before,previous
  if(!dry) {
    previous=await target()
    binding.database_id=previous.id
    before=await readHead({name:BILLPAY_NAME,token:BILLPAY_TOKEN})
  }
  // keep_vars preserves dashboard plain-text/JSON variables; Wrangler preserves
  // existing encrypted secrets when no secrets file or values are supplied.
  config.keep_vars=true
  writeFileSync(directory+cfg,JSON.stringify(config),{mode:0o600})
  if(dry) run(['deploy','--config',cfg,'--dry-run'])
  else{
    // 0.4.2 adds no D1 migration files. Refuse a pending migration rather than
    // silently running migrations or creating a fresh database on release.
    const names=readdirSync(directory+binding.migrations_dir).filter(name=>name.endsWith('.sql'))
    const migrations=JSON.parse(run(['d1','execute','SYNC','--remote','--config',cfg,'--json','--command','SELECT name FROM d1_migrations'],true))
    validateMigrations(migrations,names)
    const rechecked=await target()
    if(rechecked.id!==binding.database_id||rechecked.version!==previous.version) throw Error('Worker version or SYNC binding changed during preflight.')
    validateContinuity(before,await readHead({name:BILLPAY_NAME,token:BILLPAY_TOKEN}))
    console.log('Existing Worker, D1, migration history and pairing preflight passed; live checkout remains off.')
    if(!preflight){
      run(['deploy','--config',cfg,'--keep-vars'])
      const deployed=await target()
      if(deployed.id!==binding.database_id||deployed.version===previous.version) throw Error('Post-deployment version or SYNC binding mismatch. Inspect before retrying.')
      validateContinuity(before,await readHead({name:BILLPAY_NAME,token:BILLPAY_TOKEN}))
      const owner=await fetch(origin+'/owner',{redirect:'error',signal:AbortSignal.timeout(15000)})
      if(!owner.ok||!(await owner.text()).includes('SmileCash · ZB Smile&amp;Pay'))
        throw Error('New owner page not confirmed. Inspect deployment before retrying.')
      console.log('Pairing and snapshot head unchanged; SmileCash owner page confirmed. Owner sign-in still needs verification.')
    }
  }
}finally{
  rmSync(directory+cfg,{force:true})
}
