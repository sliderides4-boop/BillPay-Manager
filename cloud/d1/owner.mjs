export function ownerPage(){
  const nonce=crypto.randomUUID().replaceAll('-','')
  const html=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>BillPay · Owner console</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;background:#f2f6f7;color:#112f40;font:16px/1.5 system-ui,sans-serif}header{background:#0d2f42;color:white}
main,.bar{max-width:1030px;margin:auto;padding:22px}.bar,.row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
.bar b{font-size:19px;letter-spacing:-.6px}.mark{display:inline-grid;place-items:center;background:#a0f2d3;color:#0b393d;width:36px;height:36px;border-radius:12px;margin-right:10px}
small,.tag{font-size:12px;font-weight:750;letter-spacing:1.3px;text-transform:uppercase;color:#007561}header small{color:#abead5}
h1{font-size:clamp(26px,4vw,34px);letter-spacing:-1.1px;margin:8px 0}h2{font-size:19px;letter-spacing:-.4px;margin:0 0 10px}p,li{font-size:14px;color:#496377;margin:8px 0 18px}section,details{background:white;padding:clamp(18px,3vw,30px);border:1px solid #dfe8ec;border-radius:20px;margin:15px 0;box-shadow:0 7px 28px #112f4006}
#callback{overflow-wrap:anywhere}#login{margin:8vh auto 0;max-width:455px}label{font-size:14px;font-weight:650;display:block;margin:14px 0}input,select,button{font:inherit;padding:12px;border:1px solid #c8d8dd;border-radius:10px;color:inherit;background:white}input,select{display:block;width:100%;margin-top:5px;font-weight:450;font-size:16px}input[type=checkbox]{display:inline;width:auto;margin-right:10px;accent-color:#007565}
button,summary{cursor:pointer;font-weight:650}button{font-size:14px;color:#0d3942}button:disabled{opacity:.6}button.primary{background:#007360;color:white;border:1px solid transparent;width:100%}button:hover{filter:brightness(.94)}a{color:#006a59;font-weight:600}#notice{color:#8d3e11;background:#fff3d9;border-radius:12px;padding:12px}#notice:empty{display:none}
.grid{display:grid;grid-template-columns:5fr 4fr;gap:20px}.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}.pair label{margin-bottom:0}.info{background:#edf7f6;padding:15px;border-radius:12px}.line{padding:13px 0;border-top:1px solid #e5eced;overflow-wrap:anywhere}.line p{margin:5px 0}.scroll{overflow:auto}table{width:100%;text-align:left;font-size:14px;border-collapse:collapse}td,th{white-space:nowrap;padding:11px;border-bottom:1px solid #edf2f3}th{font-size:12px;color:#546c78}
@media(max-width:720px){.grid{display:block}main,.bar{padding:14px}.bar small{font-size:10px}}
</style>
<header><div class="bar"><b><span class="mark">B</span>BillPay Manager</b><small>Owner console</small></div></header>
<main>
<div id="notice" role="status"></div>
<section id="login"><small>Restricted access</small><h1>Welcome back</h1><p>Manage checkout and review payments. Use your private owner file. Phone pairing keys cannot sign in here.</p>
<form id="access" autocomplete="off"><label>Owner access key<input type="password" id="token" required maxlength="80" autocomplete="off"></label><button class="primary">Unlock console</button></form>
<p>Locks after 15 minutes of inactivity.</p></section>
<div hidden id="panel"><div class="row"><div><small>Payment settings</small><h1 id="business"></h1></div><button id="logout">Lock console</button></div>
<div class="grid"><section><small>01 &nbsp; / &nbsp; Direct wallet checkout</small><h2>SmileCash · ZB Smile&amp;Pay</h2>
<p>Collect invoice payments directly via ZB's gateway. <a href="https://zbnet.zb.co.zw/wallet_sandbox_merchant/login" target="_blank" rel="noreferrer">Open sandbox merchant portal ↗</a> · <a href="https://zbnet.zb.co.zw/merchant_gateway/" target="_blank" rel="noreferrer">Merchant onboarding ↗</a></p>
<form id="config" autocomplete="off">
<div class="pair"><label>Currency<select id="currency"><option>USD</option><option value="ZWG">ZiG · ZWG</option></select></label><label>Environment<select id="mode"><option value="test">Sandbox</option><option value="live" id="liveMode" disabled>Live (locked)</option></select></label></div>
<label>Merchant API key<input id="key" autocomplete="new-password" type="password" required minlength="8" maxlength="512"></label>
<label>Merchant API secret<input id="secret" autocomplete="new-password" type="password" required minlength="8" maxlength="512"></label>
<p>Configure credentials from the same ZB merchant environment. BillPay uses server-to-server authentication; the payer approves on ZB's secure page. <a href="https://smileandpay.zb.co.zw/documentation" target="_blank" rel="noreferrer">Official API documentation ↗</a></p>
<p class="info">Sandbox never posts a real payment. Live remains locked until the actual ZB sandbox status response and checkout have been verified.</p>
<label><input id="verify" type="checkbox" required>I checked the environment and settlement destination. Live is for the approved merchant's own invoices only, not other shops.</label>
<button class="primary" id="save">Save sandbox key</button></form></section>
<div><section><small>02 &nbsp; / &nbsp; Active integrations</small><h2>Payment channels</h2><div id="channels"></div><p>Saving replaces the selected currency's setup. Existing requests keep their original credentials for status checks. Keys are never displayed.</p></section>
<details><summary>Previous provider history</summary><p>New older-provider checkouts are disabled. Existing links may still accept payments. Resolve them in the original merchant dashboard before requesting a new live payment for the same invoice.</p><div id="legacy"></div></details>
<details><summary>ZIMRA · Test preparation</summary><p>FDMS approval is separate from SmileCash.</p><ol><li>Register a test device and confirm the taxpayer and branch details.</li><li>Use Cloud &amp; ZIMRA on Android to test opening a day, receipts and closure.</li><li>Before submission, complete credit and debit notes, QR and signature checks. Collect validation results and proof of error-free closure. These steps are still outstanding.</li></ol><a href="https://fdmsops.zimra.co.zw/fdms-public/add-device" rel="noreferrer" target="_blank">ZIMRA test device ↗</a></details></div></div>
<section><div class="row"><h2>Recent requests</h2><button id="refresh">Refresh activity</button></div><p>Last 60 requests. Check status and record verified payments in BillPay on Android.</p><div id="orders" class="scroll"></div></section></div></main>
<script nonce="${nonce}">
const el=id=>document.getElementById(id)
let token='',timer,expires=0
function lock(){token='';el('panel').hidden=true;location.reload()}
function reset(){
 if(!token)return
 if(expires&&Date.now()>=expires)return lock()
 expires=Date.now()+900000
 clearTimeout(timer)
 timer=setTimeout(lock,900000)
}
for(const event of ['pointerdown','keydown','focus'])window.addEventListener(event,reset)
window.addEventListener('pageshow',e=>{if(e.persisted)lock()})
el('logout').onclick=lock
function add(parent,tag,text){
 const node=document.createElement(tag)
 node.textContent=text
 parent.append(node)
 return node
}
function render(data){
 el('login').hidden=true
 el('panel').hidden=false
 el('business').textContent=data.business
 el('liveMode').disabled=!data.liveAllowed
 el('liveMode').textContent=data.liveAllowed?'Live':'Live (locked)'
 const legacy=el('legacy');legacy.replaceChildren()
 for(const order of data.legacyOrders??[])add(legacy,'p','Invoice '+order.number+' · '+order.currency+' · '+order.status+' · '+(order.remote??'Unconfirmed'))
 const list=el('channels')
 list.replaceChildren()
 if(!data.channels.length)add(list,'p','API checkout is off. Use a sandbox key to test.')
 for(const item of data.channels){
  const card=add(list,'div','')
  card.className='line'
  add(card,'strong',item.currency+' · '+item.mode.toUpperCase()+' · SmileCash')
  add(card,'p','Authenticated transaction status checks')
  add(card,'button','Disable '+item.currency).onclick=()=>{if(confirm('Stop new '+item.currency+' requests?'))call({action:'disable',currency:item.currency})}
 }
 const box=el('orders')
 box.replaceChildren()
 if(!data.orders.length){add(box,'p','No payment requests yet.');return}
 const table=add(box,'table','')
 const header=add(table,'tr','')
 for(const label of ['Created','Invoice','Amount','Mode','Status','ZB transaction reference'])add(header,'th',label)
 for(const o of data.orders){
  const row=add(table,'tr','')
  for(const value of [new Date(o.created).toLocaleString(),o.number,o.currency+' '+(o.amount/100).toFixed(2),o.mode,o.status,o.remote||'—'])add(row,'td',value)
 }
}
async function call(input){
 const controls=document.querySelectorAll('button:not(#logout)')
 controls.forEach(b=>b.disabled=true)
 el('notice').textContent=''
 try{
  const res=await fetch('/owner/api',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(input)})
  const data=await res.json()
  if(!res.ok||!data.ok)throw Error(data.error||'Could not load settings.')
  reset()
  render(data)
  if(input.action!=='view'){
   el('config').reset()
   el('mode').onchange()
   el('notice').textContent=input.action==='save'?'Saved. Test a new request on your phone.':'New requests disabled.'
   window.scrollTo(0,0)
  }
 }catch(error){
  if(el('panel').hidden)token=''
  el('notice').textContent=error.message
  window.scrollTo(0,0)
 }finally{controls.forEach(b=>b.disabled=false)}
}
el('access').onsubmit=e=>{e.preventDefault();token=el('token').value.trim();el('token').value='';call({action:'view'})}
el('refresh').onclick=()=>call({action:'view'})
el('mode').onchange=()=>{el('verify').checked=false;const live=el('mode').value==='live';el('save').textContent=live?'Enable live checkout':'Save sandbox key'}
el('currency').onchange=el('mode').onchange
el('config').onsubmit=e=>{
 e.preventDefault()
 const live=el('mode').value==='live'
 if(live&&!confirm('Enable LIVE payment requests for '+el('currency').value+'?'))return
 const data={action:'save',liveConfirmed:live}
 for(const field of ['key','secret','currency','mode'])data[field]=el(field).value.trim()
 el('key').value='';el('secret').value=''
 call(data)
}
</script></html>`
  return new Response(html,{headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer',
    'Content-Security-Policy':"default-src 'none'; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff'}})
}
