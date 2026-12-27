import {activeTaxes,fiscalDay} from '../cloud/fiscal.mjs'
import {todayInHarare} from '../src/domain.ts'
import {digest} from '../worker/auth.ts'

function requireCheck(condition,message='Check your test device details.'){
  if(!condition) throw Error(message)
}

function rows(db,sql,...args){
  const result=db.exec(sql,args)[0]
  return result?.values.map(values=>Object.fromEntries(result.columns.map((k,i)=>[k,values[i]])))??[]
}

// Replay prices at the time of each sale. Later purchases may have changed them.
function samples(db,workspace,today){
  const documents=rows(db,"SELECT id,number,currency,issue_date,items,kind,total,paid,subtotal,tax,vat FROM documents WHERE business_id=? AND kind='invoice' AND paid=total AND issue_date=?",workspace,today)
  const products=new Map()
  for(const row of rows(db,'SELECT * FROM trade_events WHERE business_id=? ORDER BY currency,revision',workspace)){
    const t=JSON.parse(row.payload)
    if(t.kind==='purchase') products.set(row.currency+t.code,t)
    if(t.kind!=='sale'||row.posted!==today) continue
    const items=t.lines.map(({code,qty})=>{
      const product=products.get(row.currency+code)
      return {description:product.name,quantity:qty,unitPrice:product.price}
    })
    const total=items.reduce((sum,l)=>sum+l.quantity*l.unitPrice,0)
    documents.push({id:'pos-'+row.request_id,pos:true,number:row.revision,currency:row.currency,issue_date:today,
      kind:'invoice',items:JSON.stringify(items),total,subtotal:total,paid:total,tax:0,vat:0})
  }
  return documents
}

export async function testDevice(db,token,input,execute,persist){
  const {workspace,action}=input
  requireCheck(rows(db,'SELECT b.id FROM businesses b JOIN sessions s ON b.owner_id=s.owner_id WHERE b.id=? AND s.token_hash=? AND s.expires>?',
    workspace,await digest(token),Math.floor(Date.now()/1000)).length,'Sign in again.')
  db.exec(`CREATE TABLE IF NOT EXISTS fdms_test(workspace TEXT PRIMARY KEY, device TEXT NOT NULL UNIQUE, profile TEXT NOT NULL, certificate TEXT);
    CREATE TABLE IF NOT EXISTS fdms_ops(workspace TEXT, id TEXT, day INTEGER, kind TEXT, request TEXT, response TEXT, prior INTEGER, PRIMARY KEY(workspace,id));`)
  const existing=rows(db,'SELECT * FROM fdms_test WHERE workspace=?',workspace)[0]
  const today=todayInHarare()
  const docs=samples(db,workspace,today)
  const ops=(clause='',...args)=>rows(db,'SELECT * FROM fdms_ops WHERE workspace=? '+clause,workspace,...args)
  const ledger={
    pending:()=>ops('AND response IS NULL').length,
    entries:day=>ops('AND day=? ORDER BY rowid',day),
    has:id=>ops('AND id=?',id).length,
    openingGlobal:day=>ops("AND day=? AND kind='OpenDay'",day)[0]?.prior,
    async begin(id,day,kind,request,prior){
      db.run('INSERT INTO fdms_ops VALUES(?,?,?,?,?,NULL,?)',[workspace,id,day,kind,request,prior])
      await persist()
    },
    async finish(reply,id){
      db.run('UPDATE fdms_ops SET response=? WHERE workspace=? AND id=?',[reply,workspace,id])
      await persist()
    }
  }
  if(action==='read'){
    const submitted=new Set(ops("AND kind='SubmitReceipt'").map(r=>r.id))
    return {profile:existing&&JSON.parse(existing.profile),registered:!!existing?.certificate,blocked:!!ledger.pending(),
      samples:docs.filter(d=>!submitted.has('invoice-'+d.id)).map(({id,pos,number,currency,total,items,tax,vat})=>({id,pos,number,currency,total,items:JSON.parse(items),tax,vat})),
      history:ops('ORDER BY rowid DESC LIMIT 10').map(o=>{
        const response=JSON.parse(o.response)
        return {day:o.day,kind:o.kind,invoice:JSON.parse(o.request).receipt?.invoiceNo,receipt:response?.receiptID,operation:response?.operationID}
      })}
  }
  if(action==='verify'||action==='register'){
    const {device,serial,model,version,activation}=input
    requireCheck(!existing&&/^[1-9]\d{0,9}$/.test(device)&&Number(device)<=2147483647&&/^[a-zA-Z0-9._:-]{1,20}$/.test(serial)
      &&/^[ -~]{1,80}$/.test(model)&&/^[ -~]{1,40}$/.test(version)&&/^[a-zA-Z0-9]{8}$/.test(activation))
    requireCheck(!rows(db,'SELECT device FROM fdms_test WHERE device=?',device).length,'This device is already assigned to a business.')
    const params={device,serial,model,version}
    const {name,tin,branch}=await execute({...params,activation,method:'VerifyTaxpayerInformation'})
    requireCheck([name,tin,branch].every(v=>typeof v==='string'&&v.trim()),'Incomplete taxpayer details. Check with ZIMRA.')
    const profile={...params,name,tin,branch}
    if(action==='verify') return profile
    requireCheck(input.confirmed==='yes'&&input.tin===tin&&input.name===name&&input.branch===branch,'Taxpayer details changed. Verify again.')
    db.run('INSERT INTO fdms_test VALUES(?,?,?,NULL)',[workspace,device,JSON.stringify(profile)])
    await persist()
    const {certificate,operationID}=await execute({...params,activation,method:'RegisterDevice'})
    requireCheck(certificate&&operationID,'Registration uncertain. Check with ZIMRA.')
    db.run('UPDATE fdms_test SET certificate=? WHERE workspace=?',[certificate,workspace])
    await persist()
    return {message:'Test certificate saved. Check device status to load the available taxes.'}
  }
  requireCheck(existing?.certificate,'Register your test device first.')
  const {device,tin,model,version,serial}=JSON.parse(existing.profile)
  const base={device,model,version,serial,certificate:existing.certificate}
  const send=(method,body)=>execute({...base,method,body})
  const sign=text=>execute({...base,method:'Sign',text})
  requireCheck(['status','open','submit','close'].includes(action))
  if(action!=='status') requireCheck(!ledger.pending(),'Review the unconfirmed operation with ZIMRA first.')
  const config=await send('GetConfig')
  requireCheck(config.taxPayerTIN===tin&&config.deviceSerialNo===serial,'Test taxpayer or serial mismatch. Contact ZIMRA.')
  const taxes=activeTaxes(config,today)
  const doc=docs.find(d=>d.id===input.invoice)
  if(action==='submit'){
    requireCheck(input.confirmed==='yes'&&doc&&/^\d{8}$/.test(input.hs),'Choose a sample and confirm its HS code.')
    const tax=taxes.find(t=>t.taxID===Number(input.taxId))
    requireCheck(tax&&Boolean(doc.vat)===(tax.taxPercent>0)&&Math.round(doc.subtotal*Math.round(tax.taxPercent*100)/10000)===doc.tax,
      'The selected rate does not match the recorded tax. POS samples require a 0% rate.')
  }
  const message=await fiscalDay({device,send,sign,ledger,tin,serial,hs:input.hs,taxId:input.taxId},action,doc)
  return {message,taxes}
}
