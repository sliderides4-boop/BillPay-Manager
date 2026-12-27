import {createHash} from 'node:crypto'
// Run in CI with a Cloudflare token scoped to Workers Scripts and D1 in one account.
import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync,rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const directory=fileURLToPath(new URL('.',import.meta.url))
const cli=fileURLToPath(new URL('../../node_modules/wrangler/bin/wrangler.js',import.meta.url))
const {BILLPAY_NAME,BILLPAY_TOKEN,CLOUDFLARE_ACCOUNT_ID,CLOUDFLARE_API_TOKEN,...rest}=process.env
const dry=process.argv.includes('--dry-run')
if(!dry&&(!CLOUDFLARE_ACCOUNT_ID||!CLOUDFLARE_API_TOKEN||!BILLPAY_NAME?.trim()||!/^[0-9a-f]{64}$/.test(BILLPAY_TOKEN??''))){
  throw Error('Set all four deployment secrets. Use a 64-character lowercase hexadecimal pairing key.')
}
function run(args,capture=false){
  return execFileSync(process.execPath,[cli,...args],{cwd:directory,encoding:'utf8',
    env:{...rest,CLOUDFLARE_ACCOUNT_ID,CLOUDFLARE_API_TOKEN,WRANGLER_SEND_METRICS:'false'},
    stdio:['ignore',capture?'pipe':'inherit','inherit']})
}
const config=JSON.parse(readFileSync(directory+'wrangler.json','utf8'))
const binding=config.d1_databases[0]
const find=()=>JSON.parse(run(['d1','list','--json'],true)).find(d=>d.name===binding.database_name)
if(!dry){
  let db=find()
  if(!db){
    run(['d1','create',binding.database_name,'--update-config=false'])
    db=find()
  }
  if(!db?.uuid) throw Error('Database ID unavailable. Deployment stopped.')
  binding.database_id=db.uuid
}
const cfg='.generated.json',secrets='.generated-secrets.json'
try{
  writeFileSync(directory+cfg,JSON.stringify(config),{mode:0o600})
  if(dry) run(['deploy','--config',cfg,'--dry-run'])
  else{
    run(['d1','migrations','apply','SYNC','--remote','--config',cfg])
    writeFileSync(directory+secrets,JSON.stringify({BILLPAY_NAME,BILLPAY_TOKEN_SHA256:createHash('sha256').update('Bearer '+BILLPAY_TOKEN).digest('hex')}),{mode:0o600})
    run(['deploy','--config',cfg,'--secrets-file',secrets])
  }
}finally{
  rmSync(directory+cfg,{force:true})
  rmSync(directory+secrets,{force:true})
}
