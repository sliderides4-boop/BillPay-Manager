import { preview } from 'vite'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { localWorker } from './local-worker.mjs'

test('owner can bill a customer and record a payment on mobile', { timeout: 80_000 }, async t => {
  let url
  if(process.env.BILLPAY_DEVICE){
    const server=await preview({configFile:'mobile/vite.config.js',preview:{host:'127.0.0.1',port:4173}})
    t.after(()=>server.close())
    url=server.resolvedUrls.local[0]
  }else url=await localWorker(t)
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2 })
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

  if(process.env.BILLPAY_DEVICE) await page.addInitScript(()=>{delete window.BarcodeDetector})
  await page.goto(url)
  if(process.env.BILLPAY_DEVICE){
    await button('Create an account').waitFor()
    // Exercise the bundled Android fallback on an empty frame, then UPC-A 123456789012.
    const scan=await page.evaluate(async()=>{
 const v=document.createElement('video'), canvas=document.createElement('canvas')
 canvas.width=480;canvas.height=240
 const ctx=canvas.getContext('2d')
 const reader=new window.BarcodeDetector()
 v.srcObject=canvas.captureStream(25)
 v.muted=true
 ctx.fillStyle='white';ctx.fillRect(0,0,480,240)
 await v.play()
 async function detect(){
   await new Promise(resolve=>setTimeout(resolve,220))
   try{return await reader.detect(v)}catch(e){return [e.name,e.constructor.kind,e.message]}
 }
 const blank=await detect()
 const L=['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011']
 const R=L.map(s=>s.replace(/[01]/g,c=>1-c))
 const bits='101'+[1,2,3,4,5,6].map(n=>L[n]).join('')+'01010'+[7,8,9,0,1,2].map(n=>R[n]).join('')+'101'
 ctx.fillStyle='black'
 for(let i=0;i<bits.length;i++)if(bits[i]==='1') ctx.fillRect(50+i*4,20,4,200)
 const code=await detect()
 v.srcObject.getTracks().forEach(track=>track.stop())
 return {blank,code}
})
    assert.deepEqual(scan,{blank:[],code:[{rawValue:'123456789012'}]})
  }
  await button('Create an account').click()
  await page.getByLabel('Full name').fill('Mudiwa Test')
  await page.getByLabel('Business name').fill('Harare Test Studio')
  await page.getByLabel('Email address').fill('mudiwa@example.test')
  await page.getByLabel('Password', { exact: false }).fill('synthetic-browser-password')
  await button('Create account').click()
  await page.getByRole('heading', { name: 'Overview', exact: true }).waitFor()
  await page.getByRole('heading', { name: 'No documents yet' }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)

  for (const width of [320,360,412,1280,390]){
    await page.setViewportSize({width,height:844})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
  }
  await button('Add a customer').click()
  await page.getByLabel('Customer name').fill('Demo Client')
  await page.getByLabel('Billing address').fill('123 Test Street')
  await button('Save customer').click()
  await page.getByText('Demo Client saved.', { exact: true }).waitFor()
  await button('New invoice').click()
  await page.getByLabel('Customer', { exact: true }).selectOption({ label: 'Demo Client' })
  await page.getByLabel('Currency', { exact: true }).selectOption('ZWG')
  await page.getByLabel('Description for item 1').fill('Design consultation')
  await page.getByLabel('Qty for item 1').fill('2')
  await page.getByLabel('Unit price for item 1').fill('50.25')
  assert.equal(await page.getByLabel('Apply VAT at 15.5%').isChecked(), false)
  await button('Issue invoice').click()
  await page.getByRole('heading', { name: 'Invoice INV-0001' }).waitFor()

  const download = page.waitForEvent('download')
  await button('Download PDF').click()
  const pdf = await download
  assert.equal(pdf.suggestedFilename(), 'INV-0001.pdf')
  assert.equal(await pdf.failure(), null)
  await button('Record payment').click()
  await page.getByLabel('Payment amount').fill('40.25')
  await page.getByLabel('Reference').fill('Manual payment test')
  await button('Save payment').click()
  await page.getByText('Manual payment test', { exact: true }).waitFor()
  await page.getByRole('dialog').getByText('ZiG 60.25', { exact: true }).waitFor()
  await button('Close dialog').click()
  await navigate('POS & books')
  await button('Buy stock').click()
  await page.getByLabel('Barcode or SKU').fill('001')
  await page.getByLabel('Product name').fill('Tea')
  await page.getByLabel('Units purchased').fill('2')
  await page.getByLabel('Cost per unit').fill('1.10')
  await page.getByLabel('Selling price per unit').fill('2.50')
  await button('Record paid purchase').click()
  await page.getByText('Saved entry #1.').waitFor()
  await button('Checkout').click()
  // Fake camera frames exercise duplicate suppression on CI without a physical camera.
  await page.evaluate(() => {
    const canvas=document.createElement('canvas')
    const stream=canvas.captureStream()
    Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>stream}})
    HTMLMediaElement.prototype.play=async()=>{}
    window.BarcodeDetector=class { async detect(){return [{rawValue:'001'}]} }
    window.testStream=stream
  })
  await button('Scan with camera').click()
  await page.getByText('Added Tea').waitFor()
  await page.waitForTimeout(550)
  await button('Stop camera').click()
  await page.waitForFunction(()=>window.testStream.getTracks().every(t=>t.readyState==='ended'))
  await button('Record sale · US$2.50').click()
  await page.getByText('Saved entry #2.').waitFor()
  await button('Books').click()
  await page.getByText(/Tea · 1 unit · .*1.40 gross profit/).waitFor()
  await navigate('Reports')
  await page.getByText('ZiG 60.25', { exact: true }).waitFor()

  await button('Open navigation').click()
  await button('Add business').click()
  await page.getByLabel('Business name').fill('Bulawayo Test Services')
  await button('Create business').click()
  await page.getByRole('heading', { name: 'No documents yet' }).waitFor()
  await page.reload()
  await page.getByRole('heading', { name: 'No documents yet' }).waitFor()
  await button('Open navigation').click()
  await page.getByRole('combobox', { name: 'Business workspace' }).selectOption({ label: 'Harare Test Studio' })
  await page.getByRole('button', { name: /INV-0001 Demo Client/ }).waitFor()
  await button('Open navigation').click()
  await button('Sign out').click()
  await page.getByRole('heading', { name: 'Welcome back' }).waitFor()
  assert.deepEqual(problems, [])
})
