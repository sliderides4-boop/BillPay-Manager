import {methods,normal} from '../src/collections'
import { books, TradeError, type EventRow } from '../src/books'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { digest, equalHash, hashPassword, randomHex, sessionAge } from './auth'
import { date, choice, email, id, InputError, integer, maxBill, maxUnitPrice, object, singleLine, string } from './validation'
import { createPdf } from './pdf'
import { currencies, documentNumber, todayInHarare, vatFor } from '../src/domain'
import type { Bill, Customer, LineItem, Payment, Business } from '../src/domain'

type OwnerSession = { ownerId: string; name: string; email: string }
type Workspace = { businessId: string; businessName: string }
type Owner = { id: string; salt: string; password_hash: string }
type Environment = { Bindings: { DB: D1Database; ASSETS: Fetcher; device?: { token:string } }; Variables: { owner: OwnerSession; workspace: Workspace; tokenHash: string } }
type RequestContext = Context<Environment>
type BillRow = Omit<Bill, 'items'> & { items: string }

const app = new Hono<Environment>()
const api = new Hono<Environment>()
const protectedApi = new Hono<Environment>()
const sessionCookie = 'billpay_session'

function cookieOptions(c: RequestContext) {
  const url = new URL(c.req.url)
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  return { httpOnly: true, secure: !local || url.protocol === 'https:', sameSite: 'Lax' as const, path: '/' }
}

api.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method)) {
    const origin = c.req.header('Origin')
    if (origin && origin !== new URL(c.req.url).origin) {
      return c.json({ error: 'This request must come from BillPay Manager.' }, 403)
    }
    if (c.req.header('Content-Type')?.split(';')[0] !== 'application/json') {
      return c.json({ error: 'Send this request as JSON.' }, 415)
    }
  }
  await next()
})

app.onError((error, c) => {
  if (error instanceof InputError) return c.json({ error: error.message }, 400)
  console.error(error instanceof Error ? error.name : 'Request error')
  return c.json({ error: 'BillPay Manager could not complete the request.' }, 500)
})

async function body(c: RequestContext) {
  const raw = await c.req.text()
  if (raw.length > 45_000) throw new InputError('This form is too large.')
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new InputError('Enter valid form data.')
  }
  return object(value)
}

async function throttle(c: RequestContext, action: string, address: string) {
  const now = Math.floor(Date.now() / 1000)
  const expires = now + 600
  const client = c.req.header('CF-Connecting-IP') ?? 'local'
  const clientKey = action + ':ip:' + client
  const emailKey = action + ':email:' + await digest(address)
  const statement = (key: string) => c.env.DB.prepare(`
    INSERT INTO auth_attempts (key, attempts, expires) VALUES (?, 1, ?)
    ON CONFLICT (key) DO UPDATE SET
      attempts = CASE WHEN expires <= ? THEN 1 ELSE attempts + 1 END,
      expires = CASE WHEN expires <= ? THEN excluded.expires ELSE expires END
    RETURNING attempts
  `).bind(key, expires, now, now)
  const [ip, account] = await c.env.DB.batch<{ attempts: number }>([statement(clientKey), statement(emailKey)])
  return ip.results[0].attempts > 30 || account.results[0].attempts > 10
}

async function startSession(c: RequestContext, ownerId: string) {
  const token = randomHex(32)
  const now = Math.floor(Date.now() / 1000)
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sessions WHERE expires <= ?').bind(now),
    c.env.DB.prepare('DELETE FROM auth_attempts WHERE expires <= ?').bind(now),
    c.env.DB.prepare('INSERT INTO sessions (token_hash, owner_id, expires) VALUES (?, ?, ?)')
      .bind(await digest(token), ownerId, now + sessionAge),
  ])
  if (c.env.device) c.env.device.token = token
  else setCookie(c, sessionCookie, token, { ...cookieOptions(c), maxAge: sessionAge })
}

api.get('/health', c => c.json({ ok: true }))

api.post('/register', async c => {
  const form = await body(c)
  const name = singleLine(form.name, 'your name', 90)
  const businessName = singleLine(form.businessName, 'the business name', 120)
  const address = email(form.email)
  const password = string(form.password, 'a password', 128, true, false)
  if (password.length < 12) throw new InputError('Use at least 12 characters for your password.')
  if (await throttle(c, 'register', address)) return c.json({ error: 'Too many attempts. Try again in 10 minutes.' }, 429)
  const ownerId = crypto.randomUUID()
  const businessId = crypto.randomUUID()
  const salt = randomHex(16)
  const passwordHash = await hashPassword(password, salt)
  try {
    await c.env.DB.batch([
      c.env.DB.prepare('INSERT INTO owners (id, name, email, salt, password_hash) VALUES (?, ?, ?, ?, ?)')
        .bind(ownerId, name, address, salt, passwordHash),
      c.env.DB.prepare('INSERT INTO businesses (id, owner_id, name) VALUES (?, ?, ?)')
        .bind(businessId, ownerId, businessName),
    ])
  } catch (error) {
    if (await c.env.DB.prepare('SELECT id FROM owners WHERE email = ?').bind(address).first()) {
      return c.json({ error: 'An account already uses this email address.' }, 409)
    }
    throw error
  }
  await startSession(c, ownerId)
  return c.json({ name, email: address, businesses: [{ id: businessId, name: businessName }] }, 201)
})

api.post('/login', async c => {
  const form = await body(c)
  const address = email(form.email)
  const password = string(form.password, 'your password', 128, true, false)
  if (await throttle(c, 'login', address)) return c.json({ error: 'Too many attempts. Try again in 10 minutes.' }, 429)
  const owner = await c.env.DB.prepare('SELECT id, salt, password_hash FROM owners WHERE email = ?')
    .bind(address).first<Owner>()
  const candidate = await hashPassword(password, owner?.salt ?? 'cf63a847e7aa208b131c1e80988f5d62')
  if (!owner || !equalHash(candidate, owner.password_hash)) {
    return c.json({ error: 'The email or password is incorrect.' }, 401)
  }
  await startSession(c, owner.id)
  return c.json({ ok: true })
})

protectedApi.use('*', async (c, next) => {
  const token = c.env.device?.token ?? getCookie(c, sessionCookie)
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return c.json({ error: 'Sign in to continue.' }, 401)
  const tokenHash = await digest(token)
  const owner = await c.env.DB.prepare(`
    SELECT o.id AS ownerId, o.name, o.email FROM sessions s JOIN owners o ON s.owner_id = o.id
    WHERE s.token_hash = ? AND s.expires > ?
  `).bind(tokenHash, Math.floor(Date.now() / 1000)).first<OwnerSession>()
  if (!owner) return c.json({ error: 'Sign in to continue.' }, 401)
  c.set('owner', owner)
  c.set('tokenHash', tokenHash)
  if (!['/api/session', '/api/logout', '/api/businesses'].includes(c.req.path)) {
    const selected = c.req.header('X-Workspace')
    if (!selected) throw new InputError('Select a business workspace.')
    const workspace = await c.env.DB.prepare('SELECT id AS businessId, name AS businessName FROM businesses WHERE id = ? AND owner_id = ?')
      .bind(id(selected), owner.ownerId).first<Workspace>()
    if (!workspace) return c.json({ error: 'Business workspace not found.' }, 404)
    c.set('workspace', workspace)
  }
  await next()
})

protectedApi.get('/session', async c => {
  const { ownerId, name, email } = c.get('owner')
  const { results } = await c.env.DB.prepare('SELECT id, name FROM businesses WHERE owner_id = ? ORDER BY rowid')
    .bind(ownerId).all<Business>()
  return c.json({ name, email, businesses: results })
})

protectedApi.post('/businesses', async c => {
  const form = await body(c)
  const name = singleLine(form.name, 'the business name', 120)
  const businessId = crypto.randomUUID()
  const result = await c.env.DB.prepare('INSERT INTO businesses (id, owner_id, name) VALUES (?, ?, ?) ON CONFLICT DO NOTHING')
    .bind(businessId, c.get('owner').ownerId, name).run()
  if (!result.meta.changes) return c.json({ error: 'This account already has a business with that name.' }, 409)
  return c.json({ id: businessId, name }, 201)
})

protectedApi.post('/logout', async c => {
  await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(c.get('tokenHash')).run()
  if (c.env.device) c.env.device.token = ''
  else setCookie(c, sessionCookie, '', { ...cookieOptions(c), maxAge: 0 })
  return c.json({ ok: true })
})

protectedApi.get('/customers', async c => {
  const { results } = await c.env.DB.prepare(`
    SELECT id, name, email, phone, address FROM customers WHERE business_id = ? ORDER BY name COLLATE NOCASE, id
  `).bind(c.get('workspace').businessId).all<Customer>()
  return c.json(results)
})

function customerFields(form: Record<string, unknown>) {
  return {
    name: singleLine(form.name, 'the customer name', 150),
    email: email(form.email, false),
    phone: singleLine(form.phone, 'a phone number', 40, false),
    address: string(form.address, 'an address', 500, false),
  }
}

protectedApi.post('/customers', async c => {
  const customer = { id: crypto.randomUUID(), ...customerFields(await body(c)) }
  await c.env.DB.prepare('INSERT INTO customers (id, business_id, name, email, phone, address) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(customer.id, c.get('workspace').businessId, customer.name, customer.email, customer.phone, customer.address).run()
  return c.json(customer, 201)
})

protectedApi.put('/customers/:id', async c => {
  const customer = { id: id(c.req.param('id')), ...customerFields(await body(c)) }
  const result = await c.env.DB.prepare(`
    UPDATE customers SET name = ?, email = ?, phone = ?, address = ? WHERE business_id = ? AND id = ?
  `).bind(customer.name, customer.email, customer.phone, customer.address, c.get('workspace').businessId, customer.id).run()
  if (!result.meta.changes) return c.json({ error: 'Customer not found.' }, 404)
  return c.json(customer)
})

const billFields = `id, customer_id, kind, number, currency, issue_date, due_date, business_name, customer_name,
  customer_email, customer_address, items, notes, subtotal, tax, vat, total, paid`
function billFromRow(row: BillRow): Bill {
  return { ...row, items: JSON.parse(row.items) as LineItem[] }
}

async function getBill(c: RequestContext) {
  const row = await c.env.DB.prepare(`SELECT ${billFields} FROM documents WHERE business_id = ? AND id = ?`)
    .bind(c.get('workspace').businessId, id(c.req.param('id'))).first<BillRow>()
  return row && billFromRow(row)
}

protectedApi.get('/documents', async c => {
  const result = await c.env.DB.prepare(`
    SELECT ${billFields} FROM documents WHERE business_id = ? ORDER BY issue_date DESC, kind, number DESC
  `).bind(c.get('workspace').businessId).all<BillRow>()
  return c.json(result.results.map(billFromRow))
})

protectedApi.post('/documents', async c => {
  const form = await body(c)
  const { businessId, businessName } = c.get('workspace')
  const customerId = id(form.customerId)
  const requestId = id(form.requestId)
  const kind = choice(form.kind, 'document type', ['invoice', 'quote'])
  const currency = choice(form.currency, 'currency', currencies)
  const issue = date(form.issueDate, 'issue date')
  const due = date(form.dueDate, kind === 'invoice' ? 'due date' : 'valid-until date')
  if (due < issue) throw new InputError('The end date must be on or after the issue date.')
  if (typeof form.vat !== 'boolean') throw new InputError('Select whether to include VAT.')
  if (!Array.isArray(form.items) || form.items.length === 0 || form.items.length > 25) {
    throw new InputError('Add between 1 and 25 line items.')
  }
  const items = form.items.map(raw => {
    const item = object(raw)
    return {
      description: singleLine(item.description, 'an item description', 300),
      quantity: integer(item.quantity, 'whole-number quantity between 1 and 9,999', 1, 9999),
      unitPrice: integer(item.unitPrice, 'unit price', 0, maxUnitPrice),
    }
  })
  const notes = string(form.notes, 'notes', 1000, false)
  const subtotal = items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0)
  const tax = form.vat ? vatFor(subtotal) : 0
  const total = subtotal + tax
  if (subtotal < 1 || total > maxBill) throw new InputError('Enter a document total between 0.01 and 99,999,999.99.')
  const requestHash = await digest(JSON.stringify({ customerId, kind, currency, issue, due, vat: form.vat, items, notes }))
  const customer = await c.env.DB.prepare('SELECT id FROM customers WHERE id = ? AND business_id = ?')
    .bind(customerId, businessId).first()
  if (!customer) return c.json({ error: 'Customer not found.' }, 404)
  const documentId = crypto.randomUUID()
  const counter = kind === 'invoice' ? 'next_invoice' : 'next_quote'
  try {
    const [, result] = await c.env.DB.batch<BillRow>([
      c.env.DB.prepare(`UPDATE businesses SET ${counter} = ${counter} + 1 WHERE id = ?`).bind(businessId),
      c.env.DB.prepare(`
        INSERT INTO documents (
          id, business_id, customer_id, kind, number, currency, issue_date, due_date, business_name,
          customer_name, customer_email, customer_address, items, notes, subtotal, tax, vat, total, request_id, request_hash
        )
        SELECT ?, b.id, c.id, ?, b.${counter} - 1, ?, ?, ?, ?, c.name, c.email, c.address, ?, ?, ?, ?, ?, ?, ?, ?
        FROM businesses b JOIN customers c ON c.business_id = b.id WHERE b.id = ? AND c.id = ?
        RETURNING ${billFields}
      `).bind(documentId, kind, currency, issue, due, businessName, JSON.stringify(items), notes, subtotal, tax,
        Number(form.vat), total, requestId, requestHash, businessId, customerId),
    ])
    return c.json(billFromRow(result.results[0]), 201)
  } catch (error) {
    const existing = await c.env.DB.prepare(`SELECT ${billFields}, request_hash FROM documents WHERE business_id = ? AND request_id = ?`)
      .bind(businessId, requestId).first<BillRow & { request_hash: string }>()
    if (!existing) throw error
    const { request_hash, ...row } = existing
    if (request_hash !== requestHash) return c.json({ error: 'This submission already issued a different document.' }, 409)
    return c.json(billFromRow(row))
  }
})

protectedApi.get('/documents/:id', async c => {
  const bill = await getBill(c)
  if (!bill) return c.json({ error: 'Document not found.' }, 404)
  const { results } = await c.env.DB.prepare(`
    SELECT id, amount, payment_date, reference FROM payments WHERE business_id = ? AND document_id = ?
    ORDER BY payment_date DESC, rowid DESC
  `).bind(c.get('workspace').businessId, bill.id).all<Payment>()
  return c.json({ bill, payments: results })
})

protectedApi.post('/documents/:id/payments', async c => {
  const bill = await getBill(c)
  if (!bill) return c.json({ error: 'Document not found.' }, 404)
  if (bill.kind !== 'invoice') throw new InputError('Record payments against invoices.')
  const businessId = c.get('workspace').businessId
  const form = await body(c)
  const requestId = id(form.requestId)
  const amount = integer(form.amount, 'payment amount', 1, maxBill)
  const paymentDate = date(form.paymentDate, 'payment date')
  if (paymentDate < bill.issue_date || paymentDate > todayInHarare()) {
    throw new InputError('Enter a payment date from the invoice issue date through today.')
  }
  const reference = singleLine(form.reference, 'a payment reference', 150, false)
  const requestHash = await digest(JSON.stringify({ documentId: bill.id, amount, paymentDate, reference }))
  if(reference){
    const match=await c.env.DB.prepare('SELECT id FROM payments WHERE business_id=? AND request_id=?')
      .bind(businessId,'match:'+await digest(normal(reference))+':0').first()
    if(match) return c.json({error:'This transaction was already reconciled.'},409)
  }
  const payment = { id: crypto.randomUUID(), amount, payment_date: paymentDate, reference }
  try {
    await c.env.DB.prepare(`
      INSERT INTO payments (id, business_id, document_id, amount, payment_date, reference, request_id, request_hash)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(payment.id, businessId, bill.id, amount, paymentDate, reference, requestId, requestHash).run()
    return c.json(payment, 201)
  } catch (error) {
    const existing = await c.env.DB.prepare(`
      SELECT id, amount, payment_date, reference, request_hash FROM payments WHERE business_id = ? AND request_id = ?
    `).bind(businessId, requestId).first<Payment & { request_hash: string }>()
    if (existing) {
      const { request_hash, ...result } = existing
      if (request_hash !== requestHash) return c.json({ error: 'This submission already recorded a different payment.' }, 409)
      return c.json(result)
    }
    const current = await getBill(c)
    if (current && amount > current.total - current.paid) {
      return c.json({ error: 'The payment exceeds the outstanding balance.' }, 409)
    }
    throw error
  }
})

protectedApi.get('/documents/:id/pdf', async c => {
  const bill = await getBill(c)
  if (!bill) return c.json({ error: 'Document not found.' }, 404)
  const bytes = await createPdf(bill)
  c.header('Content-Type', 'application/pdf')
  c.header('Content-Disposition', `attachment; filename="${documentNumber(bill)}.pdf"`)
  return c.body(new Uint8Array(bytes))
})

protectedApi.get('/receipts',async c=>{
  const {results}=await c.env.DB.prepare(`SELECT p.id,p.document_id,p.amount,p.payment_date,p.reference,
    (p.request_id LIKE 'match:%') AS matched,d.number,d.currency,d.customer_id
    FROM payments p JOIN documents d ON d.id=p.document_id AND d.business_id=p.business_id
    WHERE p.business_id=? ORDER BY p.payment_date DESC,p.rowid DESC`).bind(c.get('workspace').businessId).all()
  return c.json(results)
})

// A statement credit is one indivisible transaction, even when split over several invoices.
// Its stable first request ID is the uniqueness guard across retries, devices and D1 batches.
protectedApi.post('/reconcile',async c=>{
  const form=await body(c)
  const business=c.get('workspace').businessId
  const currency=choice(form.currency,'currency',currencies)
  const customer=id(form.customer)
  const method=choice(form.method,'payment method',methods)
  if(method==='Linkwa'&&currency!=='USD')throw new InputError('Use USD for Linkwa payments.')
  const ref=singleLine(form.reference,'a unique transaction reference',100)
  const paymentDate=date(form.paymentDate,'payment date')
  const amount=integer(form.amount,'payment amount',1,maxBill)
  if(paymentDate>todayInHarare()) throw new InputError('Use a payment date through today.')
  if(!Array.isArray(form.parts)||!form.parts.length||form.parts.length>30) throw new InputError('Select 1–30 invoices.')
  const parts=form.parts.map(raw=>{
    const p=object(raw)
    return {id:id(p.id),amount:integer(p.amount,'allocated amount',1,maxBill),paid:integer(p.paid,'previous balance',0,maxBill)}
  })
  if(new Set(parts.map(p=>p.id)).size!==parts.length||parts.reduce((n,p)=>n+p.amount,0)!==amount)
    throw new InputError('Allocate the entire payment once.')
  const prefix='match:'+await digest(normal(ref))+':'
  const hash=await digest(JSON.stringify({customer,currency,method,ref,paymentDate,amount,parts}))
  const previous=()=>c.env.DB.prepare('SELECT request_hash FROM payments WHERE business_id=? AND request_id=?').bind(business,prefix+'0').first<{request_hash:string}>()
  const duplicate=(h:string)=>h===hash?c.json({saved:true,replay:true}):c.json({error:'That reference is already recorded. Review payment history.'},409)
  const prior=await previous()
  if(prior) return duplicate(prior.request_hash)
  const {results}=await c.env.DB.prepare(`SELECT id,paid,total,issue_date FROM documents WHERE business_id=? AND customer_id=? AND currency=? AND kind='invoice'`)
    .bind(business,customer,currency).all<Pick<Bill,'id'|'paid'|'total'|'issue_date'>>()
  for(const p of parts){
    const bill=results.find(b=>b.id===p.id)
    if(!bill||bill.issue_date>paymentDate||bill.paid!==p.paid||p.amount>bill.total-bill.paid)
      return c.json({error:'Check the customer, currency, invoice dates and current balances.'},409)
  }
  const {results:old}=await c.env.DB.prepare('SELECT reference,request_id FROM payments WHERE business_id=?').bind(business).all<{reference:string;request_id:string}>()
  if(old.some(p=>normal(p.request_id.startsWith('match:')?p.reference.slice(p.reference.indexOf(' · ')+3):p.reference)===normal(ref)))
    return c.json({error:'This reference is already in payment history.'},409)
  try{
    // A stale balance produces zero, violating payments.amount and rolling back the entire batch.
    await c.env.DB.batch(parts.map((p,i)=>c.env.DB.prepare(`
      INSERT INTO payments(id,business_id,document_id,amount,payment_date,reference,request_id,request_hash)
      VALUES(?,?,?,CASE WHEN (SELECT paid FROM documents WHERE business_id=? AND id=?)=? THEN ? ELSE 0 END,?,?,?,?)
    `).bind(crypto.randomUUID(),business,p.id,business,p.id,p.paid,p.amount,paymentDate,method+' · '+ref,prefix+i,hash)))
    return c.json({saved:true},201)
  }catch(error){
    const found=await previous()
    if(found)return duplicate(found.request_hash)
    if(/constraint/i.test(String(error))) return c.json({error:'Balances changed. Reload before matching.'},409)
    throw error
  }
})

protectedApi.get('/reports', async c => {
  const { results } = await c.env.DB.prepare(`
    SELECT currency, SUM(total) AS billed, SUM(paid) AS received, SUM(total - paid) AS outstanding, COUNT(*) AS invoices
    FROM documents WHERE business_id = ? AND kind = 'invoice' GROUP BY currency
  `).bind(c.get('workspace').businessId).all()
  return c.json(results)
})

protectedApi.get('/books/:currency', async c => {
  const business = c.get('workspace').businessId
  const currency = choice(c.req.param('currency'), 'currency', currencies)
  const query = (sql:string) => c.env.DB.prepare(sql).bind(business,currency)
  const [events,invoices,payments] = await c.env.DB.batch([
    query('SELECT posted,payload FROM trade_events WHERE business_id=? AND currency=? ORDER BY revision'),
    query("SELECT number,issue_date,subtotal,tax FROM documents WHERE business_id=? AND currency=? AND kind='invoice'"),
    query(`SELECT d.number,p.payment_date,p.amount FROM payments p JOIN documents d
      ON d.id=p.document_id AND d.business_id=p.business_id WHERE d.business_id=? AND d.currency=?`),
  ])
  return c.json({events:events.results,invoices:invoices.results,payments:payments.results})
})

protectedApi.post('/books/:currency', async c => {
  const business = c.get('workspace').businessId
  const currency = choice(c.req.param('currency'), 'currency', currencies)
  const form = await body(c)
  const request = id(form.requestId)
  const revision = integer(form.revision,'revision',1,Number.MAX_SAFE_INTEGER)
  const payload = JSON.stringify(object(form.trade))
  const db = c.env.DB
  const conflict = () => c.json({error:'Records changed. Refresh and review your cart.'},409)
  async function replay() {
    const prior = await db.prepare('SELECT currency,payload,revision FROM trade_events WHERE business_id=? AND request_id=?')
      .bind(business,request).first<{currency:string;payload:string;revision:number}>()
    return prior?.currency===currency && prior.payload===payload && prior.revision===revision ? c.json({ok:true}) : conflict()
  }
  const {results} = await db.prepare('SELECT posted,payload FROM trade_events WHERE business_id=? AND currency=? ORDER BY revision')
    .bind(business,currency).all<EventRow>()
  if(revision!==results.length+1) return replay()
  const posted = todayInHarare()
  try {
    books({events:[...results,{posted,payload}],invoices:[],payments:[]})
  } catch(error) {
    if(error instanceof TradeError) throw new InputError(error.message)
    throw error
  }
  // A competing checkout using the same stock snapshot cannot also claim this revision.
  const result = await db.prepare('INSERT INTO trade_events VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING')
    .bind(business,currency,revision,request,posted,payload).run()
  return result.meta.changes ? c.json({ok:true},201) : replay()
})

api.route('/', protectedApi)
app.route('/api', api)
app.all('*', c => c.env.ASSETS.fetch(c.req.raw))

export default app
