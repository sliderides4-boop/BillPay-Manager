import { preview } from 'vite'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { localWorker } from './local-worker.mjs'

test('Linkwa Basic links, sandbox isolation and single verified receipt', {skip:!process.env.BILLPAY_DEVICE, timeout: 80_000 }, async t => {
  let url
  if(process.env.BILLPAY_DEVICE){
    const server=await preview({configFile:'mobile/vite.config.js',preview:{host:'127.0.0.1',port:4173}})
    t.after(()=>server.close())
    url=server.resolvedUrls.local[0]
  }else url=await localWorker(t)
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  t.after(() => browser.close())
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2 })
  const page=await context.newPage()
  page.setDefaultTimeout(10_000)
  const problems = []
  page.on('pageerror', error => problems.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('401')) problems.push(message.text())
  })
  const button = name => page.getByRole('button', { name, exact: true })
  async function navigate(name) {
    await button('Open navigation').click()
    await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true }).click()
    await page.getByRole('heading', { name, exact: true }).waitFor()
  }

  await page.goto(url)
  await button('Create an account').click()
  await page.getByLabel('Full name').fill('Mudiwa Test')
  await page.getByLabel('Business name').fill('Harare Test Studio')
  await page.getByLabel('Email address').fill('mudiwa@example.test')
  await page.getByLabel('Password', { exact: false }).fill('synthetic-browser-password')
  await button('Create account').click()
  await page.getByRole('heading', { name: 'Overview', exact: true }).waitFor()
  await page.getByRole('heading', { name: 'No documents yet' }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)

  await button('Add a customer').click()
  await page.getByLabel('Customer name').fill('Demo Client')
  await page.getByLabel('Billing address').fill('123 Test Street')
  await button('Save customer').click()
  await page.getByText('Demo Client saved.', { exact: true }).waitFor()
  await button('New invoice').click()
  await page.getByLabel('Customer', { exact: true }).selectOption({ label: 'Demo Client' })
  await page.getByLabel('Currency', { exact: true }).selectOption('USD')
  await page.getByLabel('Description for item 1').fill('Design consultation')
  await page.getByLabel('Qty for item 1').fill('2')
  await page.getByLabel('Unit price for item 1').fill('50.25')
  assert.equal(await page.getByLabel('Apply VAT at 15.5%').isChecked(), false)
  await button('Issue invoice').click()
  await page.getByRole('heading', { name: 'Invoice INV-0001' }).waitFor()

  await button('Record payment').click()
  await page.getByLabel('Payment amount').fill('40.25')
  await page.getByLabel('Reference').fill('Manual payment test')
  await button('Save payment').click()
  await page.getByText('Manual payment test', { exact: true }).waitFor()
  await page.getByRole('dialog').getByText('US$60.25', { exact: true }).waitFor()
  await button('Close dialog').click()

  let order,mode='test',checks=0,posted=0
  await page.evaluate(()=>{
    window.cues=[]
    window.billpayDevice.cue=async ({type})=>{window.cues.push(type)}
  })
  await page.route('https://billpay-sync.sliderides4.workers.dev/billpay/v1/**',async route=>{
    const req=route.request()
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'POST'}})
    const op=req.postDataJSON()
    if(op.operation)assert.equal(op.provider,'linkwa')
    const result={ok:true}
    if(req.url().endsWith('/head'))result.version=null
    if(req.url().endsWith('/push')){
      const {createHash}=await import('node:crypto')
      result.version=createHash('sha256').update(JSON.stringify(op.records)).digest('hex')
    }
    if(op.operation==='list')Object.assign(result,{channels:[{mode,currency:'USD'}],orders:[]})
    if(op.operation==='create'){
      posted++
      order={invoice:op.invoice,ref:'abc',number:1,currency:'USD',mode,amount:6025,paid:4025,remote:'78ac6c7b-5671-4b6f-abf9-92c13c012345',status:'Created',link:'https://'+(mode==='test'?'sandbox.':'')+'linkwa.co.zw/pay/12345'}
      result.order=order
    }
    if(op.operation==='check'){
      checks++
      result.order={...order,status:mode==='test'?'Test complete':'Paid',link:null}
    }
    return route.fulfill({status:200,json:result,headers:{'Access-Control-Allow-Origin':'*'}})
  })
  page.on('dialog',dialog=>dialog.accept())
  await navigate('Linkwa')
  await button('Basic links').click()
  await page.getByLabel('USD invoice').selectOption({index:1})
  await page.getByLabel('Paste your payment link').fill('https://linkwa.co.zw.invalid/pay/demo')
  await page.getByText('Check the Linkwa checkout address.').waitFor()
  await page.getByLabel('Paste your payment link').fill('https://linkwa.co.zw/pay/demo')
  await button('Copy payment message').waitFor()
  await button('Reconcile manually').click()
  await page.getByLabel('Payment method').selectOption('Linkwa')
  await navigate('Linkwa')
  await page.getByLabel('Phone pairing key').fill('1'.repeat(64))
  await button('Sync & load').click()
  for(const scenario of ['test','live']){
    mode=scenario
    if(mode==='live')await button('Load requests').click()
    await page.getByText('USD · '+mode.toUpperCase(),{exact:true}).waitFor()
    await page.getByLabel('Unpaid invoice').selectOption({index:1})
    await button('Create '+mode+' checkout').click()
    await page.getByText('Open Linkwa').waitFor()
    for(const width of [320,390,768,390]){
      await page.setViewportSize({width,height:844})
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
    }
    await button('Check status').click()
    if(mode==='test'){
      await page.getByText('Test completed. No payment recorded.').waitFor()
      assert.equal(await button('Record verified payment').count(),0)
    }else{
      await button('Record verified payment').click()
      await page.getByText('Payment recorded. Sync to update the cloud copy.').waitFor()
      await page.getByText('Invoice settled or changed. Check the payment history.').waitFor()
      assert.equal(await button('Record verified payment').count(),0)
      assert.equal(await page.evaluate(()=>window.cues.filter(c=>c==='success').length),1)
    }
  }
  assert.deepEqual({posted,checks},{posted:2,checks:3})
  await button('Home').click()
  await page.locator('.balance h2').getByText('US$0.00').waitFor()
  assert.deepEqual(problems,[])
})
