import {cue} from './Feedback'
import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ArrowRight, CirclePlus, Download, Plus, Trash2 } from 'lucide-react'
import { api, downloadPdf, errorText, json } from './api'
import { Brand, ErrorMessage, Modal, Status } from './components'
import { amountText, currencies, currencyLabel, dateText, documentNumber, parseAmount, todayInHarare, vatFor } from './domain'
import type { Bill, Business, Currency, Customer, Kind, Payment, Profile } from './domain'

function asFields(event: FormEvent<HTMLFormElement>) {
  event.preventDefault()
  return Object.fromEntries(new FormData(event.currentTarget))
}

export function Auth({ onAuth }: { onAuth: (profile: Profile) => void }) {
  const [register, setRegister] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent<HTMLFormElement>) {
    const fields = asFields(event)
    setError('')
    setBusy(true)
    try {
      if (register) {
        onAuth(await api('/register', json(fields)))
      } else {
        await api('/login', json(fields))
        onAuth(await api('/session'))
      }
    } catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }

  return <main className="auth-page">
    <section className="auth-intro">
      <Brand />
      <div className="auth-pitch">
        <span className="pitch-label"><i /> USD &amp; ZiG · ZIMBABWE</span>
        <h1>Know who owes you.</h1>
        <p>Issue invoices, match payments and follow up on overdue balances. Keep sales, stock and books together.</p>
      </div>
      <span className="auth-footer">BillPay Manager · Zimbabwe</span>
    </section>
    <section className="auth-form-area">
      <div className="auth-form">
        <h2>{register ? 'Create your account' : 'Welcome back'}</h2>
        <p>{register ? 'Set up your first business workspace.' : 'Sign in to your business workspace.'}</p>
        {import.meta.env.MODE==='android' && <p className="device-note">Test build · Records stay on this device until you sync. Use sample data only.</p>}
        <form className="stack" onSubmit={submit}>
          {register && <><label>Full name<input name="name" required maxLength={90} autoComplete="name" /></label>
            <label>Business name<input name="businessName" required maxLength={120} autoComplete="organization" /></label></>}
          <label>Email address<input name="email" type="email" required maxLength={254} autoComplete="email" placeholder="you@example.com" /></label>
          <label>Password<input name="password" type="password" required minLength={register ? 12 : undefined} maxLength={128}
            autoComplete={register ? 'new-password' : 'current-password'} />
            {register && <small>At least 12 characters.</small>}</label>
          <ErrorMessage message={error} />
          <button className="button primary" disabled={busy}>{busy ? 'Please wait…' : register ? 'Create account' : 'Sign in'} <ArrowRight size={18} /></button>
        </form>
        <div className="auth-switch">{register ? 'Already have an account?' : 'New to BillPay Manager?'}{' '}
          <button type="button" className="text-button" disabled={busy} onClick={() => { setError(''); setRegister(!register) }}>{register ? 'Sign in' : 'Create an account'}</button>
        </div>
      </div>
    </section>
  </main>
}

export function CustomerForm({ workspace, customer, close, saved }: {
  workspace: string; customer?: Customer; close: () => void; saved: (customer: Customer) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    const fields = asFields(event)
    setBusy(true)
    setError('')
    try {
      saved(await api(customer ? `/customers/${customer.id}` : '/customers', json(fields, customer ? 'PUT' : 'POST'), workspace))
    } catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }
  return <Modal title={customer ? 'Edit customer' : 'Add customer'} subtitle="Save billing details for invoices and quotations." close={() => { if (!busy) close() }}>
    <form className="stack" onSubmit={submit}>
      <label>Customer name<input name="name" required maxLength={150} defaultValue={customer?.name} /></label>
      <div className="form-grid">
        <label>Email address<input name="email" type="email" maxLength={254} defaultValue={customer?.email} /></label>
        <label>Phone number<input name="phone" type="tel" maxLength={40} defaultValue={customer?.phone} /></label>
      </div>
      <label>Billing address<textarea name="address" maxLength={500} rows={3} defaultValue={customer?.address} /></label>
      <ErrorMessage message={error} />
      <div className="dialog-actions"><button type="button" className="button secondary" onClick={close} disabled={busy}>Cancel</button>
        <button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save customer'}</button></div>
    </form>
  </Modal>
}

export function BusinessForm({ close, saved }: { close: () => void; saved: (business: Business) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    const fields = asFields(event)
    setBusy(true)
    setError('')
    try { saved(await api('/businesses', json(fields))) }
    catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }
  return <Modal title="Add business" subtitle="Create a separate workspace for this business." close={() => { if (!busy) close() }}>
    <form className="stack" onSubmit={submit}>
      <label>Business name<input name="name" required maxLength={120} /></label>
      <ErrorMessage message={error} />
      <div className="dialog-actions"><button type="button" className="button secondary" onClick={close} disabled={busy}>Cancel</button>
        <button className="button primary" disabled={busy}>{busy ? 'Creating…' : 'Create business'}</button></div>
    </form>
  </Modal>
}

const newItem = () => ({ id: crypto.randomUUID(), description: '', quantity: '1', price: '' })

export function DocumentForm({ workspace, customers, kind, close, saved }: {
  workspace: string; customers: Customer[]; kind: Kind; close: () => void; saved: (bill: Bill) => void
}) {
  const [items, setItems] = useState(() => [newItem()])
  const [currency, setCurrency] = useState<Currency>('USD')
  const [vat, setVat] = useState(false)
  const [issue, setIssue] = useState(todayInHarare())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const requestId = useRef(crypto.randomUUID())
  const itemLabel = useId()
  const subtotal = items.reduce((sum, item) => sum + ((Number(item.quantity) * parseAmount(item.price)) || 0), 0)
  const tax = vat ? vatFor(subtotal) : 0
  const label = kind === 'invoice' ? 'invoice' : 'quotation'

  function changeItem(id: string, field: 'description' | 'quantity' | 'price', value: string) {
    setItems(previous => previous.map(item => item.id === id ? { ...item, [field]: value } : item))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    const fields = asFields(event)
    setBusy(true)
    setError('')
    try {
      const lines = items.map(item => ({ description: item.description, quantity: Number(item.quantity), unitPrice: parseAmount(item.price) }))
      saved(await api('/documents', json({
        ...fields, requestId: requestId.current, kind, currency, vat, items: lines,
      }), workspace))
    } catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }

  return <Modal wide title={`New ${label}`} subtitle="This document is for internal billing records." close={() => { if (!busy) close() }}>
    <form className="stack" onSubmit={submit}>
      <div className="form-grid">
        <label>Customer<select name="customerId" aria-label="Customer" required defaultValue=""><option value="" disabled>Select a customer</option>
          {customers.map(customer => <option key={customer.id} value={customer.id}>{customer.name}</option>)}</select></label>
        <label>Currency<select aria-label="Currency" value={currency} onChange={event => setCurrency(event.target.value as Currency)}>
          {currencies.map(code => <option key={code} value={code}>{currencyLabel(code)}</option>)}</select></label>
        <label>Issue date<input name="issueDate" type="date" required value={issue} onChange={event => setIssue(event.target.value)} /></label>
        <label>{kind === 'invoice' ? 'Due date' : 'Valid until'}<input name="dueDate" required type="date" min={issue} defaultValue={todayInHarare(14)} /></label>
      </div>
      <div className="line-editor" role="group" aria-labelledby={itemLabel}>
        <h3 id={itemLabel}>Line items</h3>
        {items.map((item, index) => <div className="line-inputs" key={item.id}>
          <label>Description <span className="sr-only">for item {index + 1}</span><input required value={item.description} maxLength={300} placeholder="Product or service"
            onChange={event => changeItem(item.id, 'description', event.target.value)} /></label>
          <label>Qty <span className="sr-only">for item {index + 1}</span><input type="number" min="1" max="9999" step="1" required value={item.quantity}
            onChange={event => changeItem(item.id, 'quantity', event.target.value)} /></label>
          <label>Unit price <span className="sr-only">for item {index + 1}</span><input inputMode="decimal" required value={item.price} placeholder="0.00" pattern="([0-9]{1,7}([.,][0-9]{1,2})?|[.,][0-9]{1,2})"
            onChange={event => changeItem(item.id, 'price', event.target.value)} /></label>
          <button className="icon-button" type="button" aria-label={`Remove item ${index + 1}`} disabled={items.length === 1}
            onClick={() => setItems(previous => previous.filter(other => other.id !== item.id))}><Trash2 size={17} /></button>
        </div>)}
        <button className="text-button" type="button" disabled={items.length >= 25} onClick={() => setItems(previous => [...previous, newItem()])}>
          <Plus size={17} /> Add line item</button>
      </div>
      <label>Notes<textarea name="notes" maxLength={1000} rows={2} placeholder="Payment terms or other details" /></label>
      <label className="check-label"><input type="checkbox" checked={vat} onChange={event => setVat(event.target.checked)} /> Apply VAT at 15.5%</label>
      <dl className="totals"><div><dt>Subtotal</dt><dd>{amountText(subtotal, currency)}</dd></div>
        {vat && <div><dt>VAT</dt><dd>{amountText(tax, currency)}</dd></div>}
        <div className="grand-total"><dt>Total</dt><dd>{amountText(subtotal + tax, currency)}</dd></div></dl>
      <p className="form-note">Issued documents keep their original billing details.</p>
      <ErrorMessage message={error} />
      <div className="dialog-actions"><button className="button secondary" type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="button primary" disabled={busy}>{busy ? 'Issuing…' : `Issue ${label}`}</button></div>
    </form>
  </Modal>
}

export function DocumentDetail({ workspace, initialBill, close, changed }: {
  workspace: string; initialBill: Bill; close: () => void; changed: () => void
}) {
  const [detail, setDetail] = useState<{ bill: Bill; payments: Payment[] } | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [paying, setPaying] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const requestId = useRef('')
  const bill = detail?.bill ?? initialBill
  const label = bill.kind === 'invoice' ? 'Invoice' : 'Quotation'
  const available = bill.total - bill.paid

  async function refresh() {
    setDetail(await api(`/documents/${bill.id}`, {}, workspace))
  }

  async function record(event: FormEvent<HTMLFormElement>) {
    const fields = asFields(event)
    setBusy(true)
    setError('')
    try {
      const amount = parseAmount(String(fields.amount))
      if (!Number.isInteger(amount) || amount <= 0 || amount > available) {
        cue('error')
        setError('Enter a payment amount within the outstanding balance.')
        return
      }
      await api(`/documents/${bill.id}/payments`, json({ ...fields, amount, requestId: requestId.current }), workspace)
      cue('success')
      setPaying(false)
      changed()
      await refresh().catch(()=>setError('Payment saved. Refresh the invoice to see the new balance.'))
    } catch (failure) { cue('error'); setError(errorText(failure)) }
    finally { setBusy(false) }
  }

  async function pdf() {
    setBusy(true)
    setError('')
    try { await downloadPdf(bill.id, `${documentNumber(bill)}.pdf`, workspace) }
    catch (failure) { setError(errorText(failure)) }
    finally { setBusy(false) }
  }

  return <DetailModal title={`${label} ${documentNumber(bill)}`} close={() => { if (!busy) close() }}
    load={async () => { try { await refresh() } catch (failure) { setError(errorText(failure)) } finally { setLoaded(true) } }}>
    <div className="stack document-detail">
      <div className="detail-summary">
        <div><small>Billed to</small><strong>{bill.customer_name}</strong>{bill.customer_email && <span>{bill.customer_email}</span>}</div>
        <div><small>Issued</small><strong>{dateText(bill.issue_date)}</strong></div>
        <div><small>{bill.kind === 'invoice' ? 'Due' : 'Valid until'}</small><strong>{dateText(bill.due_date)}</strong></div>
        <Status bill={bill} />
      </div>
      <div className="detail-lines">
        {bill.items.map((item, index) => <div key={index}><div><strong>{item.description}</strong>
          <small>{item.quantity} × {amountText(item.unitPrice, bill.currency)}</small></div>
          <strong>{amountText(item.quantity * item.unitPrice, bill.currency)}</strong></div>)}
      </div>
      <dl className="totals">
        <div><dt>Subtotal</dt><dd>{amountText(bill.subtotal, bill.currency)}</dd></div>
        {bill.vat ? <div><dt>VAT (15.5%)</dt><dd>{amountText(bill.tax, bill.currency)}</dd></div> : null}
        <div className="grand-total"><dt>Total</dt><dd>{amountText(bill.total, bill.currency)}</dd></div>
        {bill.kind === 'invoice' && <><div><dt>Received</dt><dd>{amountText(bill.paid, bill.currency)}</dd></div>
          <div><dt>Outstanding</dt><dd>{amountText(available, bill.currency)}</dd></div></>}
      </dl>
      {bill.notes && <p className="detail-note">{bill.notes}</p>}
      <p className="form-note">Internal non-fiscal business document</p>
      {bill.kind === 'invoice' && <section className="payments">
        <h3>Payments</h3>
        {!loaded ? <p>Loading payments…</p> : detail?.payments.length ? <ul>{detail.payments.map(payment =>
          <li key={payment.id}><div><strong>{dateText(payment.payment_date)}</strong><small>{payment.reference}</small></div>
            <strong>{amountText(payment.amount, bill.currency)}</strong></li>)}</ul> : <p>No payments recorded.</p>}
      </section>}
      {paying && <form className="stack payment-form" onSubmit={record}>
        <div className="form-grid">
          <label>Payment amount<input name="amount" inputMode="decimal" required pattern="([0-9]{1,8}([.,][0-9]{1,2})?|[.,][0-9]{1,2})" placeholder="0.00" /></label>
          <label>Payment date<input name="paymentDate" type="date" required min={bill.issue_date} max={todayInHarare()} defaultValue={todayInHarare()} /></label>
        </div>
        <label>Reference<input name="reference" maxLength={150} placeholder="Optional bank or receipt reference" /></label>
        <div className="dialog-actions"><button type="button" className="button secondary" disabled={busy} onClick={() => { setPaying(false); setError('') }}>Cancel payment</button>
          <button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</button></div>
      </form>}
      <ErrorMessage message={error} />
      {!paying && <div className="dialog-actions"><button type="button" className="button secondary" disabled={busy} onClick={pdf}><Download size={17} /> Download PDF</button>
        {bill.kind === 'invoice' && available > 0 && loaded && <button type="button" className="button primary" disabled={busy}
          onClick={() => { requestId.current = crypto.randomUUID(); setError(''); setPaying(true) }}><CirclePlus size={17} /> Record payment</button>}</div>}
    </div>
  </DetailModal>
}

function DetailModal({ title, close, load, children }: { title: string; close: () => void; load: () => Promise<void>; children: ReactNode }) {
  const initialLoad = useRef(load)
  useEffect(() => { void initialLoad.current() }, [])
  return <Modal title={title} close={close} wide>{children}</Modal>
}
