// Portable workspace format. Never replicate owner, session or rate limit rows.
export const tables = {
  customers:'id,name,email,phone,address,created_at',
  documents:'id,customer_id,kind,number,currency,issue_date,due_date,business_name,customer_name,customer_email,customer_address,items,notes,subtotal,tax,vat,total,paid,request_id,request_hash',
  payments:'id,document_id,amount,payment_date,reference,request_id,request_hash',
  trade_events:'currency,revision,request_id,posted,payload'
}
export function exportRecords(db,id){
  const records={}
  for(const [table,cols] of Object.entries(tables)){
    const rows=db.exec('SELECT '+cols+' FROM '+table+' WHERE business_id=? ORDER BY '+(table==='trade_events'?'currency,revision':'id'),[id])
    records[table]=(rows[0]?.values??[]).map(values=>Object.fromEntries(cols.split(',').map((c,i)=>[c,values[i]])))
  }
  return records
}
export function empty(records){return Object.keys(tables).every(t=>!records[t].length)}
export function extendsHistory(old,next){
  for(const table of Object.keys(tables)){
    const key=r=>table==='trade_events'?r.currency+':'+r.revision:r.id
    const latest=new Map(next[table].map(row=>[key(row),row]))
    if(latest.size!==next[table].length) throw Error('Duplicate records')
    for(const row of old[table]){
      const found=latest.get(key(row))
      if(!found) throw Error('Missing records')
      if(table==='customers') continue
      for(const field of tables[table].split(',')){
        if(table==='documents' && field==='paid') continue
        if(row[field]!==found[field]) throw Error('History differs')
      }
    }
  }
}
export function importRecords(db,id,next){
  const old=exportRecords(db,id)
  extendsHistory(old,next)
  db.run('BEGIN')
  try{
    for(const [table,cols] of Object.entries(tables)){
      const existing=new Set(old[table].map(r=>r.id??r.request_id))
      const fields=cols.split(',')
      for(const row of next[table]){
        if(existing.has(row.id??row.request_id)){
          if(table==='customers') db.run('UPDATE customers SET name=?,email=?,phone=?,address=? WHERE id=? AND business_id=?',
            [row.name,row.email,row.phone,row.address,row.id,id])
          continue
        }
        // Payments replay the existing paid-balance trigger exactly once.
        db.run('INSERT INTO '+table+' (business_id,'+cols+') VALUES (?'+',?'.repeat(fields.length)+')',
          [id,...fields.map(f=>f==='paid'?0:row[f])])
      }
    }
    db.run(`UPDATE businesses SET
      next_invoice=1+(SELECT coalesce(max(number),0) FROM documents WHERE business_id=? AND kind='invoice'),
      next_quote=1+(SELECT coalesce(max(number),0) FROM documents WHERE business_id=? AND kind='quote') WHERE id=?`,[id,id,id])
    if(JSON.stringify(exportRecords(db,id))!==JSON.stringify(next)) throw Error('Reconciliation failed')
    db.run('COMMIT')
  }catch(e){db.run('ROLLBACK');throw e}
}
