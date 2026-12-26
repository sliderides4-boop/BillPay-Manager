import {request} from 'node:https'
import {readFileSync} from 'node:fs'
import {createHash,sign} from 'node:crypto'

const time=()=>new Date(Date.now()+7200000).toISOString().slice(0,19)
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

export function receiptFor(d,device,tax,hs,globalNo,counter,previous,date,key){
  requireState(d?.kind==='invoice'&&d.paid===d.total&&d.issue_date===date.slice(0,10)&&/^\d{8}$/.test(hs))
  const taxPercent=tax.taxPercent,taxID=tax.taxID
  requireState(Number.isInteger(taxID)&&Number.isFinite(taxPercent)&&taxPercent>=0&&
    Boolean(d.vat)===(taxPercent>0)&&Math.round(d.subtotal*Math.round(taxPercent*100)/10000)===d.tax)
  const receiptLines=JSON.parse(d.items).map((line,i)=>{
    requireState(Number.isSafeInteger(line.quantity)&&line.quantity>0&&Number.isSafeInteger(line.unitPrice)&&line.unitPrice>0)
    return {receiptLineType:'Sale',receiptLineNo:i+1,receiptLineHSCode:hs,receiptLineName:line.description,
      receiptLinePrice:line.unitPrice/100,receiptLineQuantity:line.quantity,
      receiptLineTotal:line.quantity*line.unitPrice/100,taxPercent,taxID}
  })
  requireState(receiptLines.reduce((n,l)=>n+Math.round(l.receiptLineTotal*100),0)===d.subtotal)
  const text=[device,'FISCALINVOICE',d.currency,globalNo,date,d.total,taxPercent.toFixed(2),d.tax,d.total,previous].join('')
  return {receiptType:'FiscalInvoice',receiptCurrency:d.currency,receiptCounter:counter,receiptGlobalNo:globalNo,
    invoiceNo:'INV-'+String(d.number).padStart(4,'0'),receiptDate:date,receiptLinesTaxInclusive:false,receiptLines,
    receiptTaxes:[{taxID,taxPercent,taxAmount:d.tax/100,salesAmountWithTax:d.total/100}],
    receiptPayments:[{moneyTypeCode:'Cash',paymentAmount:d.total/100}],receiptTotal:d.total/100,
    receiptPrintForm:'InvoiceA4',receiptDeviceSignature:signature(key,text)}
}

function closeReport(device,day,opened,receipts,key){
  const fiscalDayCounters=[]
  let text=device+String(day)+opened.slice(0,10)
  for(const type of ['SaleByTax','SaleTaxByTax','BalanceByMoneyType']){
    for(const currency of ['USD','ZWG']){
      const totals=new Map()
      for(const r of receipts.filter(r=>r.receiptCurrency===currency)){
        const t=r.receiptTaxes[0]
        const id=type==='BalanceByMoneyType'?0:t.taxID
        const entry=totals.get(id)??{amount:0,rate:t.taxPercent}
        entry.amount+=Math.round((type==='SaleTaxByTax'?t.taxAmount:r.receiptTotal)*100)
        totals.set(id,entry)
      }
      for(const [id,{amount,rate}] of [...totals].sort((a,b)=>a[0]-b[0])){
        if(!amount) continue
        const cash=type==='BalanceByMoneyType'
        fiscalDayCounters.push({fiscalCounterType:type,fiscalCounterCurrency:currency,fiscalCounterValue:amount/100,
          ...(cash?{fiscalCounterMoneyType:'Cash'}:{fiscalCounterTaxID:id,fiscalCounterTaxPercent:rate})})
        text+=type.toUpperCase()+currency+(cash?'CASH':rate.toFixed(2))+amount
      }
    }
  }
  return {fiscalDayNo:day,fiscalDayCounters,receiptCounter:receipts.length,fiscalDayDeviceSignature:signature(key,text)}
}

export async function sandbox(db,env,action,d,transport){
  const device=env.FDMS_ID
  requireState(/^[1-9]\d{0,9}$/.test(device))
  const key=transport?transport.key:readFileSync(env.FDMS_KEY)
  const send=transport?.send??sender(env,key)
  const status=await send('GetStatus')
  const day=status.lastFiscalDayNo??0
  const unresolved=db.prepare('SELECT id FROM operations WHERE response IS NULL').get()
  if(action==='status') return 'Sandbox · '+status.fiscalDayStatus+' · Day '+day+' · Last receipt '+(status.lastReceiptGlobalNo??0)+(unresolved?' · Review pending operation':'')
  requireState(!unresolved)
  async function write(id,no,method,body){
    db.prepare('INSERT INTO operations VALUES(?,?,?,?,NULL)').run(id,no,method,JSON.stringify(body))
    const reply=await send(method,body)
    if(method==='SubmitReceipt') requireState(reply.receiptID && reply.receiptServerSignature?.signature && !reply.validationErrors?.length)
    if(method==='OpenDay') requireState(reply.fiscalDayNo===no)
    db.prepare('UPDATE operations SET response=? WHERE id=?').run(JSON.stringify(reply),id)
    return reply
  }
  if(action==='open'){
    requireState(status.fiscalDayStatus==='FiscalDayClosed')
    await write('open-'+(day+1),day+1,'OpenDay',{fiscalDayNo:day+1,fiscalDayOpened:time()})
    return 'Sandbox day '+(day+1)+' opened.'
  }
  requireState(status.fiscalDayStatus==='FiscalDayOpened')
  const entries=db.prepare('SELECT * FROM operations WHERE day=? ORDER BY rowid').all(day)
  requireState(entries[0]?.kind==='OpenDay'&&!entries.some(e=>e.kind==='CloseDay'))
  const receipts=entries.slice(1).map(e=>JSON.parse(e.request).receipt)
  const last=receipts.at(-1)
  const global=status.lastReceiptGlobalNo??0
  requireState(!last||last.receiptGlobalNo===global)
  const opened=JSON.parse(entries[0].request).fiscalDayOpened
  if(action==='close'){
    await write('close-'+day,day,'CloseDay',closeReport(device,day,opened,receipts,key))
    return 'Sandbox closure requested. Check status to confirm.'
  }
  requireState(action==='submit'&&d&&!db.prepare('SELECT id FROM operations WHERE id=?').get('invoice-'+d.id))
  const config=await send('GetConfig')
  const date=time()
  const tax=config.applicableTaxes.find(t=>t.taxID===Number(env.FDMS_TAX_ID)&&t.taxValidFrom.slice(0,10)<=date.slice(0,10)&&(!t.taxValidTill||t.taxValidTill.slice(0,10)>=date.slice(0,10)))
  requireState(tax && config.taxPayerTIN===env.FDMS_TIN && opened.slice(0,10)===date.slice(0,10))
  const receipt=receiptFor(d,device,tax,env.FDMS_HS,global+1,receipts.length+1,last?.receiptDeviceSignature.hash??'',date,key)
  const response=await write('invoice-'+d.id,day,'SubmitReceipt',{receipt})
  return 'Sandbox receipt '+response.receiptID+' returned. Not a production invoice.'
}
