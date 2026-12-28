import './collections.test.mjs'
import './counter.test.mjs'
import './forecast.test.mjs'
import './books.test.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { PDFDocument } from 'pdf-lib'
import { localWorker } from './local-worker.mjs'

const password = 'synthetic-test-password'
const customerForm = { name: 'Mavambo Studio', email: 'client@example.test', phone: '', address: 'Test Avenue' }
const requestId = () => randomUUID()

test('local Worker enforces session, workspace and financial invariants', { timeout: 60_000 }, async t => {
  const url = await localWorker(t)
  async function call(path, { body, method = body ? 'POST' : 'GET', cookie, workspace, origin } = {}) {
    const headers = new Headers()
    if (body) headers.set('Content-Type', 'application/json')
    if (cookie) headers.set('Cookie', cookie)
    if (workspace) headers.set('X-Workspace', workspace)
    if (origin) headers.set('Origin', origin)
    const response = await fetch(url + '/api' + path, { method, headers, body: body && JSON.stringify(body) })
    return {
      status: response.status,
      raw: response,
      data: response.headers.get('Content-Type')?.includes('application/json') ? await response.json() : undefined,
      cookie: response.headers.get('Set-Cookie')?.split(';')[0],
    }
  }
  const register = (name, email) => call('/register', { body: { name, email, password, businessName: name + ' Books' } })
  const first = await register('Grace', 'grace@example.test')
  assert.equal(first.status, 201)
  assert.match(first.raw.headers.get('Set-Cookie'), /HttpOnly/i)
  assert.match(first.raw.headers.get('Set-Cookie'), /SameSite=Lax/i)
  assert.match(first.raw.headers.get("Set-Cookie"), /Max-Age=2592000/i)
  const owner = { cookie: first.cookie, workspace: first.data.businesses[0].id }
  assert.equal((await call('/session', owner)).data.name, 'Grace')
  assert.equal((await call('/session')).status, 401)
  assert.equal((await call('/customers', { cookie: owner.cookie })).status, 400)

  const second = await register('Tendai', 'tendai@example.test')
  assert.equal(second.status, 201)
  const outsider = { cookie: second.cookie, workspace: second.data.businesses[0].id }
  assert.equal((await call('/customers', { ...outsider, workspace: owner.workspace })).status, 404)
  assert.equal((await call('/customers', { ...owner, origin: 'https://another.example', body: customerForm })).status, 403)
  assert.equal((await call('/login', { body: { email: first.data.email, password: 'incorrect' } })).status, 401)

  const purchase = {requestId:requestId(),revision:1,trade:{kind:'purchase',code:'011',name:'Tea',qty:1,cost:100,price:250}}
  const post = body => call('/books/USD',{...owner,body})
  assert.equal((await post(purchase)).status,201)
  assert.equal((await post(purchase)).status,200)
  assert.equal((await post({...purchase,revision:2})).status,409)
  const sell = () => post({requestId:requestId(),revision:2,trade:{kind:'sale',lines:[{code:'011',qty:1}]}})
  assert.deepEqual((await Promise.all([sell(),sell()])).map(r=>r.status).sort(),[201,409])
  assert.equal((await call('/books/USD',owner)).data.events.length,2)
  assert.equal((await call('/books/USD',outsider)).data.events.length,0)
  assert.equal((await call('/books/ZWG',owner)).data.events.length,0)

  const another = await call('/businesses', { ...owner, body: { name: 'Grace Design' } })
  assert.equal(another.status, 201)
  assert.equal((await call('/session', owner)).data.businesses.length, 2)
  assert.equal((await call('/businesses', { ...owner, body: { name: 'grace design' } })).status, 409)
  const studio = { ...owner, workspace: another.data.id }
  assert.deepEqual((await call('/customers', studio)).data, [])

  const customer = await call('/customers', { ...owner, body: customerForm })
  assert.equal(customer.status, 201)
  const customerPath = `/customers/${customer.data.id}`
  assert.equal((await call(customerPath, { ...outsider, method: 'PUT', body: customerForm })).status, 404)
  assert.equal((await call(customerPath, { ...studio, method: 'PUT', body: customerForm })).status, 404)

  const invoice = {
    kind: 'invoice', customerId: customer.data.id, currency: 'USD', vat: true, issueDate: '2025-01-01',
    dueDate: '2025-01-31', notes: '', requestId: requestId(),
    items: [{ description: 'Onboarding and support', quantity: 3, unitPrice: 1000 }],
  }
  assert.equal((await call('/documents', { ...studio, body: invoice })).status, 404)
  const invalidLine = { ...invoice, items: [{ description: 'Invalid', quantity: 1.1, unitPrice: 500 }] }
  assert.equal((await call('/documents', { ...owner, body: invalidLine })).status, 400)
  const issued = await Promise.all(Array.from({ length: 4 }, () => call('/documents', { ...owner, body: invoice })))
  assert.deepEqual(issued.map(result => result.status).sort(), [200, 200, 200, 201])
  const bill = issued[0].data
  assert.equal(bill.number, 1)
  assert.equal(bill.total, 3465)
  assert.equal(bill.tax, 465)
  assert.equal(new Set(issued.map(result => result.data.id)).size, 1)
  assert.equal((await call('/documents', { ...owner, body: { ...invoice, vat: false } })).status, 409)

  const update = await call(customerPath, { ...owner, method: 'PUT', body: { ...customerForm, name: 'Renamed customer' } })
  assert.equal(update.status, 200)
  const billPath = `/documents/${bill.id}`
  assert.equal((await call(billPath, owner)).data.bill.customer_name, customerForm.name)
  assert.equal((await call(billPath, studio)).status, 404)
  assert.equal((await call(billPath + '/pdf', outsider)).status, 404)
  const pdf = await call(billPath + '/pdf', owner)
  assert.equal(pdf.status, 200)
  assert.equal(pdf.raw.headers.get('Content-Type'), 'application/pdf')
  assert.match(pdf.raw.headers.get('Content-Disposition'), /INV-0001\.pdf/)
  assert.equal((await PDFDocument.load(await pdf.raw.arrayBuffer())).getPageCount(), 1)

  const fresh = await call('/documents', { ...owner, body: { ...invoice, requestId: requestId(), vat: false, currency: 'ZWG' } })
  assert.equal(fresh.status, 201)
  assert.equal(fresh.data.number, 2)
  assert.equal(fresh.data.tax, 0)
  const quote = await call('/documents', { ...owner, body: {
    ...invoice, requestId: requestId(), kind: 'quote', items: Array.from({ length: 25 }, (_, index) =>
      ({ description: `Line ${index + 1}: ${'detailed service description '.repeat(7)}`, quantity: 1, unitPrice: 425 })),
  } })
  assert.equal(quote.status, 201)
  assert.equal(quote.data.number, 1)
  const quotePdf = await call(`/documents/${quote.data.id}/pdf`, owner)
  assert.ok((await PDFDocument.load(await quotePdf.raw.arrayBuffer())).getPageCount() > 1)
  const localCustomer = await call('/customers', { ...studio, body: customerForm })
  const studioBill = await call('/documents', { ...studio, body: {
    ...invoice, requestId: requestId(), customerId: localCustomer.data.id,
  } })
  assert.equal(studioBill.data.number, 1)

  const payment = { requestId: requestId(), amount: 1000, paymentDate: '2025-01-10', reference: 'Test transfer' }
  assert.equal((await call(`/documents/${quote.data.id}/payments`, { ...owner, body: payment })).status, 400)
  assert.equal((await call(billPath + '/payments', { ...outsider, body: payment })).status, 404)
  assert.equal((await call(billPath + '/payments', { ...owner, body: { ...payment, paymentDate: '2024-12-31' } })).status, 400)
  const paid = await call(billPath + '/payments', { ...owner, body: payment })
  assert.equal(paid.status, 201)
  const repeated = await call(billPath + '/payments', { ...owner, body: payment })
  assert.equal(repeated.status, 200)
  assert.equal(repeated.data.id, paid.data.id)
  assert.equal((await call(billPath + '/payments', { ...owner, body: { ...payment, amount: 1500 } })).status, 409)
  const settlements = await Promise.all([1, 2].map(() => call(billPath + '/payments', {
    ...owner, body: { ...payment, requestId: requestId(), amount: 2465 },
  })))
  assert.deepEqual(settlements.map(result => result.status).sort(), [201, 409])
  const settled = await call(billPath, owner)
  assert.equal(settled.data.bill.paid, 3465)
  assert.equal(settled.data.payments.length, 2)
  assert.deepEqual((await call('/reports', owner)).data, [
    { currency: 'USD', billed: 3465, received: 3465, outstanding: 0, invoices: 1 },
    { currency: 'ZWG', billed: 3000, received: 0, outstanding: 3000, invoices: 1 },
  ])
  assert.equal((await call('/reports', studio)).data[0].outstanding, 3465)
  assert.deepEqual((await call('/reports', outsider)).data, [])
  const creditBill=async()=> (await call('/documents',{...owner,body:{...invoice,requestId:requestId(),vat:false}})).data
  const [a,b]=[await creditBill(),await creditBill()]
  const credit={customer:customer.data.id,currency:'USD',paymentDate:'2025-02-03',amount:3500,method:'EcoCash',reference:'ABC-992',
    parts:[{id:a.id,amount:3000,paid:0},{id:b.id,amount:500,paid:0}]}
  const apply=(body,who=owner)=>call('/reconcile',{...who,body})
  assert.equal((await apply(credit,studio)).status,409)
  assert.equal((await apply(credit,outsider)).status,409)
  for(const change of [{currency:'ZWG'},{paymentDate:'2024-12-01'},{reference:'Test transfer'},{parts:[credit.parts[0],{...credit.parts[1],id:quote.data.id}]},
    {parts:[credit.parts[0],{...credit.parts[1],id:fresh.data.id}]},{parts:[credit.parts[0],{...credit.parts[1],paid:1}]}])
    assert.equal((await apply({...credit,...change})).status,409)
  assert.equal((await call('/documents/'+a.id,owner)).data.bill.paid,0)
  assert.equal((await apply({...credit,amount:2000})).status,400)
  assert.equal((await apply(credit)).status,201)
  assert.equal((await apply(credit)).status,200)
  assert.equal((await apply({...credit,reference:'abc-992',amount:500,parts:[{id:b.id,paid:500,amount:500}]})).status,409)
  assert.equal((await call('/documents/'+b.id+'/payments',{...owner,body:{...payment,reference:'abc-992',requestId:requestId()}})).status,409)
  assert.equal((await call('/documents/'+b.id,owner)).data.bill.paid,500)
  const history=(await call('/receipts',owner)).data.filter(r=>r.matched)
  assert.equal(history.length,2)
  assert.equal(history.reduce((n,r)=>n+r.amount,0),3500)
  assert.deepEqual((await call('/receipts',outsider)).data,[])
  assert.equal((await call('/books/USD',owner)).data.payments.reduce((n,p)=>n+p.amount,0),6965)
  assert.equal((await call('/logout', { cookie: owner.cookie, body: {} })).status, 200)
  assert.equal((await call('/session', owner)).status, 401)
  const login = await call('/login', { body: { email: first.data.email.toUpperCase(), password } })
  assert.equal(login.status, 200)
  assert.equal((await call('/session', { cookie: login.cookie })).data.businesses.length, 2)
})
