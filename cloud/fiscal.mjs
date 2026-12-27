const time=()=>new Date(Date.now()+7200000).toISOString().slice(0,19)
function requireState(ok){if(!ok) throw Object.assign(Error('Review FDMS state'),{code:'REVIEW'})}
export async function receiptFor(d,device,tax,hs,globalNo,counter,previous,date,sign){
  requireState(d?.kind==='invoice'&&d.paid===d.total&&d.issue_date===date.slice(0,10)&&/^\d{8}$/.test(hs))
  const taxPercent=tax.taxPercent,taxID=tax.taxID
  requireState(Number.isInteger(taxID)&&Number.isFinite(taxPercent)&&taxPercent>=0&&
    ['USD','ZWG'].includes(d.currency)&&d.total>0&&d.total===d.subtotal+d.tax&&Boolean(d.vat)===(taxPercent>0)&&Math.round(d.subtotal*Math.round(taxPercent*100)/10000)===d.tax)
  const receiptLines=JSON.parse(d.items).map((line,i)=>{
    requireState(Number.isSafeInteger(line.quantity)&&line.quantity>0&&Number.isSafeInteger(line.unitPrice)&&line.unitPrice>0)
    return {receiptLineType:'Sale',receiptLineNo:i+1,receiptLineHSCode:hs,receiptLineName:line.description,
      receiptLinePrice:line.unitPrice/100,receiptLineQuantity:line.quantity,
      receiptLineTotal:line.quantity*line.unitPrice/100,taxPercent,taxID}
  })
  requireState(receiptLines.reduce((n,l)=>n+Math.round(l.receiptLineTotal*100),0)===d.subtotal)
  const text=[device,'FISCALINVOICE',d.currency,globalNo,date,d.total,taxPercent.toFixed(2),d.tax,d.total,previous].join('')
  return {receiptType:'FiscalInvoice',receiptCurrency:d.currency,receiptCounter:counter,receiptGlobalNo:globalNo,
    invoiceNo:(d.pos?'POS-'+d.currency+'-':'INV-')+String(d.number).padStart(4,'0'),receiptDate:date,receiptLinesTaxInclusive:false,receiptLines,
    receiptTaxes:[{taxID,taxPercent,taxAmount:d.tax/100,salesAmountWithTax:d.total/100}],
    receiptPayments:[{moneyTypeCode:'Cash',paymentAmount:d.total/100}],receiptTotal:d.total/100,
    receiptPrintForm:'InvoiceA4',receiptDeviceSignature:await sign(text)}
}

async function closeReport(device,day,opened,receipts,sign){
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
  return {fiscalDayNo:day,fiscalDayCounters,receiptCounter:receipts.length,fiscalDayDeviceSignature:await sign(text)}
}


export function activeTaxes(config,date){
  return config.applicableTaxes.filter(t=>{
    const from=t.validFrom??t.taxValidFrom, till=t.validTill??t.taxValidTill
    return Number.isFinite(t.taxPercent)&&from&&from.slice(0,10)<=date&&(!till||till.slice(0,10)>=date)
  })
}

// Both clients commit the outgoing document before network I/O. Only a successful
// response clears the pending flag. A timeout requires reconciliation.
export async function fiscalDay({device,send,sign,ledger,tin,hs,taxId,serial},action,d){
  const status=await send('GetStatus')
  const day=status.lastFiscalDayNo??0
  requireState(typeof status.fiscalDayStatus==='string'&&Number.isSafeInteger(day)&&day>=0&&Number.isSafeInteger(status.lastReceiptGlobalNo??0))
  const unresolved=ledger.pending()
  if(action==='status') return 'Sandbox · '+status.fiscalDayStatus+' · Day '+day+' · Last receipt '+(status.lastReceiptGlobalNo??0)+(unresolved?' · Review pending operation':'')
  requireState(!unresolved)
  async function write(id,no,method,body){
    await ledger.begin(id,no,method,JSON.stringify(body),status.lastReceiptGlobalNo??0)
    const reply=await send(method,body)
    if(method==='SubmitReceipt') requireState(reply.receiptID && reply.receiptServerSignature?.signature && !reply.validationErrors?.length)
    if(method==='OpenDay') requireState(reply.fiscalDayNo===no)
    await ledger.finish(JSON.stringify(reply),id)
    return reply
  }
  if(action==='open'){
    requireState(status.fiscalDayStatus==='FiscalDayClosed')
    await write('open-'+(day+1),day+1,'OpenDay',{fiscalDayNo:day+1,fiscalDayOpened:time()})
    return 'Sandbox day '+(day+1)+' opened.'
  }
  requireState(status.fiscalDayStatus==='FiscalDayOpened')
  const entries=ledger.entries(day)
  requireState(entries[0]?.kind==='OpenDay'&&!entries.some(e=>e.kind==='CloseDay'))
  const receipts=entries.slice(1).map(e=>JSON.parse(e.request).receipt)
  const last=receipts.at(-1)
  const global=status.lastReceiptGlobalNo??0
  requireState(!last||last.receiptGlobalNo===global)
  const opened=JSON.parse(entries[0].request).fiscalDayOpened
  if(!last && ledger.openingGlobal) requireState(global===ledger.openingGlobal(day))
  if(action==='close'){
    await write('close-'+day,day,'CloseDay',await closeReport(device,day,opened,receipts,sign))
    return 'Sandbox closure requested. Check status to confirm.'
  }
  requireState(action==='submit'&&d&&!ledger.has('invoice-'+d.id))
  const config=await send('GetConfig')
  const date=time()
  const tax=activeTaxes(config,date.slice(0,10)).find(t=>t.taxID===Number(taxId))
  requireState(tax && config.taxPayerTIN===tin && (!serial||config.deviceSerialNo===serial) && opened.slice(0,10)===date.slice(0,10))
  const receipt=await receiptFor(d,device,tax,hs,global+1,receipts.length+1,last?.receiptDeviceSignature.hash??'',date,sign)
  const response=await write('invoice-'+d.id,day,'SubmitReceipt',{receipt})
  return 'Sandbox receipt '+response.receiptID+' returned. Not a production invoice.'
}
