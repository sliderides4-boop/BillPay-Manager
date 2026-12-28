import {amountText,dateText} from '../src/domain.ts'
import {invoiceNo,reminder} from '../src/collections.ts'

// A small queue for Android background work. Never export the app database or cloud token.
export function queueFor(db,workspace){
  const data=db.exec(`SELECT d.id,d.number,d.customer_name,d.business_name,d.due_date,d.total-d.paid,d.currency,c.email
    FROM documents d JOIN customers c ON d.customer_id=c.id AND d.business_id=c.business_id
    WHERE d.business_id=? AND d.kind='invoice' AND d.total>d.paid ORDER BY d.due_date,d.number`,[workspace])
  return (data[0]?.values??[]).map(([id,number,customer_name,business_name,due,amount,currency,email])=>{
    const b={number,customer_name,business_name}
    return {id,due,email,number:invoiceNo(b),text:reminder(b,amountText(amount,currency),dateText(due))}
  })
}
