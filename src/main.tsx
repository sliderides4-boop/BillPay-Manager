import {cue,Preferences} from './Feedback'
import {OnlinePayments} from './OnlinePayments'
import {Settings2,CreditCard} from 'lucide-react'
import {Collections,CollectionShortcuts,type Section} from './CollectionPanel'
import type {Receipt} from './collections'
import {todayInHarare} from './domain'
import { Connections } from './Connections'
import { Shop } from './Shop'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Cloud, ShoppingBag, ScanLine, ContactRound, ArrowRight, BarChart3, Building2, ChevronDown, CircleDollarSign, ClipboardList, FileText,
  LayoutDashboard, LogOut, Menu, Plus, ReceiptText, Users, WalletCards, X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { api, ApiError, errorText, json } from './api'
import type { Report } from './api'
import { BillList, Brand, Empty, ErrorMessage, Success } from './components'
import { Auth, BusinessForm, CustomerForm, DocumentDetail, DocumentForm } from './forms'
import { amountText, currencies, currencyLabel, documentNumber } from './domain'
import type { Bill, Business, Currency, Customer, Kind, Profile } from './domain'
import './styles.css'
import './design.css'

type View = 'online' | 'preferences' | 'collections' | 'overview' | 'invoices' | 'quotations' | 'customers' | 'reports' | 'shop' | 'connections'
type ModalState = { type: 'customer'; customer?: Customer; next?: Kind } | { type: 'business' }
  | { type: 'document'; kind: Kind } | { type: 'detail'; bill: Bill }

const navigation: { view: View; name: string; icon: LucideIcon }[] = [
  { view: 'overview', name: 'Overview', icon: LayoutDashboard },
  { view: 'collections', name: 'Collections', icon: CircleDollarSign },
  { view: 'invoices', name: 'Invoices', icon: ReceiptText },
  { view: 'quotations', name: 'Quotations', icon: ClipboardList },
  { view: 'customers', name: 'Customers', icon: Users },
  { view: 'reports', name: 'Reports', icon: BarChart3 },
  { view: 'shop', name: 'POS & books', icon: WalletCards },
]

const viewCopy: Record<View, [string, string]> = {
  online: ['Linkwa', 'Collect USD by mobile money or card. Minimum US$1.'],
  preferences: ['Sounds & vibration','Choose the feedback you feel and hear.'],
  overview: ['Overview', 'See what you’ve billed, what’s been paid and what’s outstanding.'],
  collections: ['Collections','Track balances, match payments and follow up.'],
  invoices: ['Invoices', 'Issue invoices and keep track of payments.'],
  quotations: ['Quotations', 'Prepare pricing and validity dates for your customers.'],
  customers: ['Customers', 'Manage the billing details you use on your documents.'],
  reports: ['Reports', 'Review your all-time invoice totals by currency.'],
  connections: ['Cloud & ZIMRA', 'Set up a virtual fiscal device or sync your records.'],
  shop: ['POS & books', 'Internal records · Stock and books are separate for each currency.'],
}

function storageSelection() {
  try { return localStorage.getItem('billpay-workspace') ?? '' } catch { return '' }
}

function rememberWorkspace(id: string) {
  try { localStorage.setItem('billpay-workspace', id) } catch { /* Workspaces can still be switched in this tab. */ }
}

function App() {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [startupError, setStartupError] = useState('')
  const [selected, setSelected] = useState(storageSelection)
  const active = profile?.businesses.find(business => business.id === selected) ?? profile?.businesses[0]

  useEffect(() => { void session() }, [])
  useEffect(()=>{
    function tap(event:MouseEvent){
      if(event.target instanceof Element&&event.target.closest('.nav-link,.dock button,.tabs button,.collect-bar button,.scan-switch button,.menu-toggle,.online-link,.currency-toggle button'))cue('tap')
    }
    document.addEventListener('click',tap,true)
    return ()=>document.removeEventListener('click',tap,true)
  },[])

  async function session() {
    setLoading(true)
    setStartupError('')
    try { setProfile(await api('/session')) }
    catch (failure) {
      if (!(failure instanceof ApiError && failure.status === 401)) setStartupError(errorText(failure))
    } finally { setLoading(false) }
  }

  function switchWorkspace(id: string) {
    setSelected(id)
    rememberWorkspace(id)
  }

  function addBusiness(business: Business) {
    setProfile(previous => previous && { ...previous, businesses: [...previous.businesses, business] })
    switchWorkspace(business.id)
  }

  if (loading) return <main className="startup"><Brand /><p role="status">Opening your workspace…</p></main>
  if (startupError) return <main className="startup"><Brand /><ErrorMessage message={startupError} />
    <button className="button primary" onClick={session}>Try again</button></main>
  if (!profile || !active) return <Auth onAuth={setProfile} />
  return <Workspace key={active.id} profile={profile} business={active} switchWorkspace={switchWorkspace}
    addBusiness={addBusiness} signedOut={() => setProfile(null)} />
}

function Workspace({ profile, business, switchWorkspace, addBusiness, signedOut }: {
  profile: Profile; business: Business; switchWorkspace: (id: string) => void;
  addBusiness: (business: Business) => void; signedOut: () => void
}) {
  const workspace = business.id
  const [view, setView] = useState<View>('overview')
  const [receipts,setReceipts]=useState<Receipt[]>([])
  const [section,select]=useState<Section>('Debts')
  const [today,setDay]=useState(()=>todayInHarare())
  useEffect(()=>{
    const clock=setInterval(()=>setDay(todayInHarare()),60000)
    return ()=>clearInterval(clock)
  },[])
  const [bills, setBills] = useState<Bill[]>([])
  const [customers, setCustomers] = useState<Customer[]>([])
  const [reports, setReports] = useState<Report[]>([])
  const [currency, setCurrency] = useState<Currency>('USD')
  const [modal, setModal] = useState<ModalState | null>(null)
  const [menu, setMenu] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal)
    return () => controller.abort()
  }, [workspace])

  async function refresh(signal?: AbortSignal) {
    setBusy(true)
    setError('')
    try {
      const [nextBills, nextCustomers, nextReports, nextReceipts] = await Promise.all([
        api<Bill[]>('/documents', { signal }, workspace),
        api<Customer[]>('/customers', { signal }, workspace),
        api<Report[]>('/reports', { signal }, workspace),
        api<Receipt[]>('/receipts', {signal},workspace),
      ])
      if (signal?.aborted) return
      setBills(nextBills)
      setCustomers(nextCustomers)
      setReports(nextReports)
      setReceipts(nextReceipts)
    } catch (failure) {
      if (signal?.aborted) return
      if (failure instanceof ApiError && failure.status === 401) signedOut()
      else setError(errorText(failure))
    } finally { if (!signal?.aborted) setBusy(false) }
  }

  async function logout() {
    setError('')
    try { await api('/logout', json({})); signedOut() }
    catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) signedOut()
      else setError(errorText(failure))
    }
  }

  function go(next: View) {
    setView(next)
    setMenu(false)
    setSuccess('')
    window.scrollTo(0, 0)
  }

  function issue(kind: Kind) {
    setSuccess('')
    if (customers.length) setModal({ type: 'document', kind })
    else setModal({ type: 'customer', next: kind })
  }

  function open(bill: Bill) {
    setModal({ type: 'detail', bill })
  }

  function customerSaved(customer: Customer, next?: Kind) {
    setCustomers(previous => [...previous.filter(item => item.id !== customer.id), customer]
      .sort((left, right) => left.name.localeCompare(right.name)))
    setSuccess(`${customer.name} saved.`)
    setModal(next ? { type: 'document', kind: next } : null)
  }

  function documentSaved(bill: Bill) {
    setSuccess(`${documentNumber(bill)} issued.`)
    open(bill)
    void refresh()
  }

  const groups:[string,View[]][]=[
    ['Collect',['overview','collections',...(window.billpayDevice?.connect?['online' as const]:[])]],
    ['Billing',['invoices','quotations','customers']],
    ['Business',['shop','reports']],
  ]
  if(window.billpayDevice?.connect)groups.push(['Settings',['connections','preferences']])
  const [title, description] = viewCopy[view]
  const overviewReport = reports.find(report => report.currency === currency)
  const billed = overviewReport?.billed ?? 0
  const collected = billed ? Math.round(100 * (overviewReport?.received ?? 0) / billed) : 0
  const shortName = profile.name.trim().split(/\s+/)[0]
  const initial = business.name.trim()[0]?.toUpperCase()

  return <div className="shell">
    <aside className={menu ? 'sidebar open' : 'sidebar'} aria-label="Workspace navigation">
      <Brand />
      <div className="workspace-picker">
        <span className="workspace-initial">{initial}</span>
        <div><label htmlFor="workspace">WORKSPACE</label>
          <select id="workspace" aria-label="Business workspace" value={workspace} onChange={event => switchWorkspace(event.target.value)}>
            {profile.businesses.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></div><ChevronDown size={15} className="select-caret" />
      </div>
      <button className="small-sidebar-button" onClick={() => { setMenu(false); setModal({ type: 'business' }) }}><Plus size={15} /> Add business</button>
      <nav aria-label="Main navigation">
        {groups.map(([label,items])=><div key={label} className="nav-section">
          <span className="nav-group">{label}</span>
          {items.map(name=>{
            const Icon=navigation.find(n=>n.view===name)?.icon??(name==='preferences'?Settings2:name==='online'?CreditCard:Cloud)
            return <button key={name} type="button" onClick={()=>go(name)} className={view===name?'nav-link active':'nav-link'}
              aria-current={view===name?'page':undefined}><Icon size={19}/>{viewCopy[name][0]}</button>
          })}
        </div>)}
      </nav>
      <div className="sidebar-profile">
        <span className="profile-avatar">{profile.name.charAt(0).toUpperCase()}</span>
        <div><strong>{profile.name}</strong><small>Workspace owner</small></div>
        <button className="icon-button" type="button" aria-label="Sign out" title="Sign out" onClick={logout}><LogOut size={19} /></button>
      </div>
    </aside>
    {menu && <button aria-label="Close navigation" className="menu-backdrop" onClick={() => setMenu(false)} />}
    <div className="main-panel">
      <header className="topbar">
        <div className="breadcrumb"><button className="icon-button menu-toggle" type="button" aria-expanded={menu}
          aria-label={menu ? 'Close navigation' : 'Open navigation'} onClick={() => setMenu(!menu)}>{menu ? <X size={22} /> : <Menu size={22} />}</button>
          <Building2 size={17} /><span>{business.name}</span><span className="breadcrumb-slash">/</span><strong>{title}</strong></div>
        <span className="topbar-label"><i /> {import.meta.env.MODE==="android"?"Local first":"Internal billing"}</span>
      </header>
      <main className="content">
        <div className="page-heading">
          <div><h1>{title}</h1><p>{view==='overview' ? 'Welcome back, '+shortName+'.' : description}</p></div>
          {(view==='overview'||view==='collections') && <div className="currency-toggle" role="group" aria-label="Snapshot currency">
            {currencies.map(code=><button key={code} aria-pressed={currency===code} onClick={()=>setCurrency(code)}>{code==='USD'?'USD':'ZiG'}</button>)}
          </div>}
          {view === 'customers' && <button className="button primary" onClick={() => setModal({ type: 'customer' })}><Plus size={18} /> Add customer</button>}
          {view === 'invoices' && <button className="button primary" disabled={busy} onClick={() => issue('invoice')}><Plus size={18} /> New invoice</button>}
          {view === 'quotations' && <button className="button primary" disabled={busy} onClick={() => issue('quote')}><Plus size={18} /> New quotation</button>}
        </div>
        <ErrorMessage message={error} />
        <Success message={success} />
        {error && <button type="button" className="text-button" onClick={() => refresh()}>Retry loading workspace</button>}
        {view==='online'&&<OnlinePayments {...{workspace,bills,refresh}} reconcile={()=>{setCurrency('USD');select('Reconcile');go('collections')}}/>}
        {view==='preferences'&&<Preferences/>}
        {view === 'connections' && <Connections key={workspace} workspace={workspace} bills={bills} refresh={()=>void refresh()}/>}
        {view==='collections'&&<Collections key={currency} {...{currency,bills,receipts,customers,workspace,today,open,section,refresh}}
          select={s=>{select(s);window.scrollTo(0,0)}}/>}
        {view === 'shop' && <Shop key={workspace} workspace={workspace} />}
        {view === 'overview' && <>
          <section className="balance" aria-label="All-time invoice activity">
            <svg className="waves" viewBox="0 0 600 220" preserveAspectRatio="none" aria-hidden="true">
              {Array.from({length:18},(_,i)=><path key={i} d={`M 0 ${135+i*7} C 250 ${300+i*4} 360 ${-60+i*6} 625 ${50+i*9}`} />)}
            </svg>
            <div className="balance-top">
              <div><p>Outstanding invoices</p>
                <h2>{busy?'…':amountText(overviewReport?.outstanding??0,currency)}</h2>
                <small>All time · {overviewReport?.invoices??0} {overviewReport?.invoices===1?'invoice':'invoices'}</small></div>
              <div className="collection">
                <svg viewBox="0 0 100 100" aria-hidden="true">
                  <circle cx="50" cy="50" r="45" />
                  <circle cx="50" cy="50" r="45" pathLength="100" strokeDasharray={collected+' 100'} transform="rotate(-90 50 50)" />
                </svg>
                <strong>{billed?collected+'%':'—'}</strong><span>Collected</span>
              </div>
            </div>
            <div className="balance-foot">
              <div>Invoiced<strong>{busy?'…':amountText(billed,currency)}</strong></div>
              <div>Received<strong>{busy?'…':amountText(overviewReport?.received??0,currency)}</strong></div>
            </div>
          </section>
          <CollectionShortcuts switchTo={setCurrency} {...{bills,customers,currency,today}} select={s=>{select(s);go('collections')}}/>
          {window.billpayDevice?.connect&&<button className="online-link" onClick={()=>go('online')}><CreditCard size={22}/><span><strong>Request a payment</strong><small>Linkwa · Mobile money and cards</small></span><ArrowRight size={18}/></button>}
          <div className="actions" aria-label="Quick actions">
            <button disabled={busy} onClick={()=>issue('invoice')}><span><ReceiptText/></span>New invoice</button>
            <button onClick={()=>go('shop')}><span><ScanLine/></span>New sale</button>
            <button disabled={busy} onClick={()=>issue('quote')}><span><ClipboardList/></span>New quotation</button>
            <button onClick={()=>setModal({type:'customer'})}><span><ContactRound/></span>Add customer</button>
          </div>
          <section className="surface">
            <div className="section-heading inset"><div><h2>Recent documents</h2><p>Latest invoices and quotations</p></div>
              <button className="text-button" onClick={() => go('invoices')}>View invoices <ArrowRight size={16} /></button></div>
            {busy && !bills.length ? <p className="loading-note" role="status">Loading documents…</p> : bills.length ? <BillList bills={bills.slice(0, 6)} open={open} />
              : <Empty title="No documents yet" detail={customers.length ? 'Issue your first invoice to start tracking what you’re owed.' : 'Add a customer to create your first invoice or quotation.'}
                action={<button className="button secondary" onClick={() => customers.length ? issue('invoice') : setModal({ type: 'customer' })}>
                  <Plus size={17} /> {customers.length ? 'Create first invoice' : 'Add a customer'}</button>} />}
          </section>
        </>}
        {(view === 'invoices' || view === 'quotations') && <section className="surface">
          {busy && !bills.length ? <p className="loading-note" role="status">Loading documents…</p> : (() => {
            const kind = view === 'invoices' ? 'invoice' : 'quote'
            const filtered = bills.filter(bill => bill.kind === kind)
            return filtered.length ? <BillList bills={filtered} open={open} /> :
              <Empty title={view === 'invoices' ? 'No invoices yet' : 'No quotations yet'}
                detail={customers.length ? 'Create a document using your saved customer details.' : 'Add a customer to start issuing billing documents.'}
                action={<button className="button secondary" onClick={() => issue(kind)}><Plus size={17} /> {view === 'invoices' ? 'New invoice' : 'New quotation'}</button>} />
          })()}
        </section>}
        {view === 'customers' && <section className="surface">
          {busy && !customers.length ? <p className="loading-note" role="status">Loading customers…</p> : customers.length ?
            <ul className="customer-list">
              {customers.map(customer => <li key={customer.id} className="customer-row">
                <span className="row-icon"><Users size={19} /></span><div><strong>{customer.name}</strong>
                  {customer.email && <small>{customer.email}</small>}{customer.phone && <small>{customer.phone}</small>}</div>
                <button className="button secondary" onClick={() => setModal({ type: 'customer', customer })}>Edit<span className="sr-only"> {customer.name}</span></button>
              </li>)}
            </ul> : <Empty icon={<Users size={24} />} title="No customers yet" detail="Save customer details to reuse on invoices and quotations." />}
        </section>}
        {view === 'reports' && <div className="report-sections">
          {currencies.map(code => <section key={code} className="surface report">
            <div className="section-heading inset"><h2>{currencyLabel(code)}</h2><span>{busy ? 'Loading…' : `${reports.find(report => report.currency === code)?.invoices ?? 0} invoices`}</span></div>
            <Metrics currency={code} data={reports.find(report => report.currency === code)} busy={busy} />
          </section>)}
        </div>}
        <footer className="content-footer"><span>BillPay Manager</span><span>Internal billing records · Non-fiscal documents</span></footer>
      </main>
    </div>
    <nav className="dock" aria-label="Quick navigation">
      {([{id:'overview',label:'Home',Icon:LayoutDashboard},{id:'shop',label:'POS',Icon:ShoppingBag},
         {id:'invoices',label:'Invoices',Icon:ReceiptText},{id:'customers',label:'Customers',Icon:Users},
         {id:'collections',label:'Collect',Icon:CircleDollarSign}] as const).map(({id,label,Icon})=>
        <button key={id} aria-current={view===id?'page':undefined} onClick={()=>go(id)}><Icon size={21}/>{label}</button>)}
    </nav>
    {modal?.type === 'business' && <BusinessForm close={() => setModal(null)} saved={addBusiness} />}
    {modal?.type === 'customer' && <CustomerForm workspace={workspace} customer={modal.customer}
      close={() => setModal(null)} saved={customer => customerSaved(customer, modal.next)} />}
    {modal?.type === 'document' && <DocumentForm workspace={workspace} customers={customers} kind={modal.kind}
      close={() => setModal(null)} saved={documentSaved} />}
    {modal?.type === 'detail' && <DocumentDetail workspace={workspace} initialBill={modal.bill}
      close={() => setModal(null)} changed={() => { setSuccess('Payment recorded.'); void refresh() }} />}
  </div>
}

function Metrics({ currency, data, busy }: { currency: Currency; data?: Report; busy: boolean }) {
  const metrics = [
    { title: 'Invoiced', amount: data?.billed, icon: FileText, color: 'sage' },
    { title: 'Received', amount: data?.received, icon: WalletCards, color: 'mint' },
    { title: 'Outstanding', amount: data?.outstanding, icon: CircleDollarSign, color: 'sand' },
  ]
  return <div className="metrics">
    {metrics.map(({ title, amount, icon: Icon, color }) => <div className="metric" key={title}>
      <span className={`metric-icon ${color}`}><Icon size={19} /></span><div><span>{title}</span>
        <strong>{busy && amount === undefined ? '…' : amountText(amount ?? 0, currency)}</strong></div>
      <small>{currency === 'ZWG' ? 'ZWG' : 'USD'}</small>
    </div>)}
  </div>
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
