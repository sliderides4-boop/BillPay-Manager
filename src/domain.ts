export type Currency = 'USD' | 'ZWG'
export type Kind = 'invoice' | 'quote'

export interface Business {
  id: string
  name: string
}

export interface Profile {
  name: string
  email: string
  businesses: Business[]
}

export interface Customer {
  id: string
  name: string
  email: string
  phone: string
  address: string
}

export interface LineItem {
  description: string
  quantity: number
  unitPrice: number
}

export interface Bill {
  id: string
  customer_id: string
  kind: Kind
  number: number
  currency: Currency
  issue_date: string
  due_date: string
  business_name: string
  customer_name: string
  customer_email: string
  customer_address: string
  items: LineItem[]
  notes: string
  subtotal: number
  tax: number
  vat: number
  total: number
  paid: number
}

export interface Payment {
  id: string
  amount: number
  payment_date: string
  reference: string
}

export const currencies: Currency[] = ['USD', 'ZWG']
export const currencyLabel = (currency: Currency) => currency === 'ZWG' ? 'ZiG (ZWG)' : 'USD'
export const vatFor = (subtotal: number) => Math.floor((subtotal * 155 + 500) / 1000)
export const documentNumber = (bill: Pick<Bill, 'kind' | 'number'>) =>
  `${bill.kind === 'invoice' ? 'INV' : 'QUO'}-${String(bill.number).padStart(4, '0')}`

export function amountText(value: number, currency: Currency) {
  const amount = (value / 100).toLocaleString('en-ZW', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  return `${currency === 'ZWG' ? 'ZiG ' : 'US$'}${amount}`
}

export function parseAmount(value: string) {
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(value.trim().replace(',', '.').replace(/^\./, '0.'))
  return match ? Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0')) : NaN
}

export function dateText(value: string) {
  return new Intl.DateTimeFormat('en-ZW', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(value + 'T00:00:00Z'))
}

export function todayInHarare(offset = 0) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Harare', year: 'numeric', month: '2-digit', day: '2-digit',
  })
  return formatter.format(new Date(Date.now() + offset * 86_400_000))
}
