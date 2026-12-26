import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { ArrowRight, CheckCircle2, CircleAlert, FileText, Receipt, X } from 'lucide-react'
import { amountText, dateText, documentNumber } from './domain'
import type { Bill } from './domain'

export function Brand() {
  return <div className="brand"><span className="brand-icon"><Receipt size={23} strokeWidth={2.15} /></span>
    <div><strong>BillPay</strong><span>MANAGER</span></div>
  </div>
}

export function ErrorMessage({ message }: { message: string }) {
  return message ? <div className="notice error" role="alert"><CircleAlert size={17} />{message}</div> : null
}

export function Success({ message }: { message: string }) {
  return message ? <div className="notice success" role="status"><CheckCircle2 size={17} />{message}</div> : null
}

export function Modal({ title, subtitle, close, children, wide = false }: {
  title: string; subtitle?: string; close: () => void; children: ReactNode; wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => { dialog?.close() }
  }, [])
  return <dialog className={wide ? 'dialog wide' : 'dialog'} aria-labelledby="modal-title" ref={ref}
    onCancel={event => { event.preventDefault(); close() }}>
    <div className="dialog-head">
      <div><h2 id="modal-title">{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      <button type="button" className="icon-button" aria-label="Close dialog" onClick={close}><X size={21} /></button>
    </div>
    {children}
  </dialog>
}

export function Empty({ icon = <FileText size={24} />, title, detail, action }: {
  icon?: ReactNode; title: string; detail: string; action?: ReactNode
}) {
  return <div className="empty"><span className="empty-icon">{icon}</span><h3>{title}</h3><p>{detail}</p>{action}</div>
}

export function Status({ bill }: { bill: Bill }) {
  const label = bill.kind === 'quote' ? 'Issued' : bill.paid === bill.total ? 'Paid' : bill.paid ? 'Part paid' : 'Unpaid'
  return <span className={`status ${label.toLowerCase().replace(' ', '-')}`}><i />{label}</span>
}

export function BillList({ bills, open }: { bills: Bill[]; open: (bill: Bill) => void }) {
  return <ul className="bill-list">
    {bills.map(bill => <li key={bill.id}>
      <button className="bill-row" type="button" onClick={() => open(bill)}>
        <span className="row-icon"><FileText size={19} /></span>
        <span className="bill-identity"><strong>{documentNumber(bill)}</strong><small>{bill.customer_name}</small></span>
        <span className="bill-date">{dateText(bill.issue_date)}</span>
        <Status bill={bill} />
        <strong className="bill-value">{amountText(bill.total, bill.currency)}</strong>
        <ArrowRight size={17} className="row-arrow" />
      </button>
    </li>)}
  </ul>
}
