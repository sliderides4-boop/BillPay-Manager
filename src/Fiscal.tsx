import {useEffect,useState} from 'react'
import {ExternalLink,ShieldCheck,Smartphone} from 'lucide-react'
import {amountText,type Currency,type LineItem} from './domain'

type Profile={device:string;serial:string;version:string;model:string;tin:string;name:string;branch:string}
type Tax={taxID:number;taxName:string;taxPercent:number}
type Sample={id:string;pos?:boolean;number:number;currency:Currency;total:number;items:LineItem[];tax:number;vat:number}
type State={registered:boolean;blocked:boolean;profile?:Profile;samples:Sample[]
  history:{kind:string;day:number;receipt?:number;operation?:string;invoice?:string}[]}
const empty={device:'',serial:'',model:'',version:'',activation:''}
const fields={device:'Test device ID',serial:'Serial number',model:'Device model name',version:'Model version',activation:'Test activation key'}
const links={
  create:'https://fdmsops.zimra.co.zw/fdms-public/add-device',
  details:'https://fdmsops.zimra.co.zw/fdms-public/activation-details',
  live:'https://mytaxselfservice.zimra.co.zw/',
  help:'https://www.zimra.co.zw/public-notices?download=4522%3Apublic-notice-37-of-2026-new-fdms-support-emails-per-region&start=20'
}
function Portal({to,label,primary=false}:{to:keyof typeof links;label:string;primary?:boolean}){
  return <a href={links[to]} rel="noreferrer noopener" className={'button '+(primary?'primary':'secondary')}>{label}<ExternalLink size={16} aria-hidden/></a>
}

export function Fiscal({workspace}:{workspace:string}){
  const [state,update]=useState<State>()
  const [busy,wait]=useState(false)
  const [error,warn]=useState('')
  const [message,tell]=useState('')
  const [form,edit]=useState(empty)
  const [verified,review]=useState<Profile>()
  const [confirmed,confirm]=useState(false)
  const [invoice,pick]=useState('')
  const [hs,code]=useState('')
  const [taxId,rate]=useState('')
  const [taxes,setTaxes]=useState<Tax[]>([])
  const sample=state?.samples.find(d=>d.id===invoice)
  const profile=state?.profile
  const ready=/^[1-9]\d{0,9}$/.test(form.device)&&Number(form.device)<=2147483647&&/^[a-zA-Z0-9._:-]{1,20}$/.test(form.serial)&&
    form.model.trim()&&form.version.trim()&&/^[a-zA-Z0-9]{8}$/.test(form.activation)
  async function request(action:string,params:Record<string,string>={}){
    const run=window.billpayDevice?.fiscal
    if(!run||busy) return
    wait(true);warn('');tell('')
    try{
      if(action==='verify'||action==='register'){
        const result=await run({workspace,action,...form,...params})
        if(action==='verify'){review(result as Profile);return}
        edit(empty);review(undefined);tell((result as {message:string}).message)
      }else if(action!=='read'){
        const result=await run({workspace,action,...params}) as {message:string;taxes:Tax[]}
        tell(result.message);setTaxes(result.taxes)
        if(action==='submit'){pick('');rate('');code('')}
      }
    }catch(e){warn(e instanceof Error?e.message:'Could not confirm the operation. Check device status.')}
    finally{
      try{
        const next=await run({workspace,action:'read'}) as State
        update(next)
        if(next.profile){edit(empty);review(undefined)}
      }catch{warn('Unable to load the test history. Reopen this screen.')}
      wait(false);confirm(false)
    }
  }
  useEffect(()=>{void request('read')},[workspace])
  function day(action:'open'|'close'){
    if(window.confirm(action==='open'?'Open a day on ZIMRA’s test service?':'Send the signed test day totals to ZIMRA?')) void request(action)
  }
  return <div className="shop fiscal">
    <section className="vfd-intro">
      <div className="shop-tools"><ShieldCheck size={26}/><span>TEST ONLY</span></div>
      <h2>Virtual fiscal device</h2>
      <p>{profile?'Device '+profile.device+' · '+profile.branch:'Connect this phone directly to ZIMRA’s test service. No sync key needed.'}</p>
      <small>Live fiscalisation is off. No legal tax receipts are issued.</small>
    </section>
    {!profile&&<section>
      <h3>1 · Create a test device</h3>
      <p>Open ZIMRA’s form in your browser. Use authorised test details only. Keep your serial number and test TIN to retrieve the device ID and activation key.</p>
      <Portal to="create" label="Create test device" primary/>
      <Portal to="details" label="Find activation details"/>
    </section>}
    <details>
      <summary>FDMS submission checklist</summary>
      <p>{profile?'Test device linked.':'Link a test device first.'} Record the device model, software version, taxpayer and branch details. Keep the activation key private.</p>
      <p>Collect validated test invoices, credit and debit notes, QR verification, signatures and an error-free day closure. This build supports test invoices. Practice adjustments stay offline.</p>
      <p>Production approval is outstanding. Keep merchant credentials and customer records out of submission materials.</p>
    </details>
    <details>
      <summary>Live registration through TaRMS</summary>
      <p>Sign in and open the FDMS taxpayer portal. Check your branch and ask your ZIMRA office for approval to connect a virtual device.</p>
      <p>Have no registered trade name? Ask ZIMRA on 585 which taxpayer and branch details to use. Your BillPay workspace name is only a local label.</p>
      <div className="stack"><Portal to="live" label="Open TaRMS"/><Portal to="help" label="FDMS support contacts"/></div>
    </details>
    {state&&!profile&&<fieldset className="stack" disabled={busy}>
      <h3>2 · Link this phone</h3>
      <p>Use a new test device dedicated to this business. Enter its exact model and version. Never enter live credentials.</p>
      {(Object.keys(fields) as (keyof typeof empty)[]).map(key=><label key={key}>{fields[key]}
        <input type={key==='activation'?'password':'text'} autoComplete="off" autoCapitalize="none" spellCheck={false}
          maxLength={{device:10,serial:20,version:40,model:80,activation:8}[key]} inputMode={key==='device'?'numeric':'text'}
          value={form[key]} onChange={e=>{edit({...form,[key]:e.target.value});review(undefined);confirm(false);warn('')}}/>
      </label>)}
      <small>Enter a numeric ID, a serial without spaces and the 8-character activation key.</small>
      {!verified?<button className="button primary" disabled={!ready} onClick={()=>request('verify')}>Verify taxpayer</button>:<>
        <div className="lookup-note"><Smartphone/><div><strong>{verified.name}</strong><br/>TIN {verified.tin}<br/>{verified.branch}</div></div>
        <p>Registration links this test ID to a key on this phone. Uninstalling the app removes the key. Cloud sync cannot restore it.</p>
        <label className="check-label"><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>I recognise this test taxpayer and branch.</label>
        <button className="button primary" disabled={!confirmed} onClick={()=>request('register',{...verified,confirmed:'yes'})}>Register test device</button>
      </>}
    </fieldset>}
    {state?.registered&&profile&&<fieldset className="stack" disabled={busy}>
      <h3>{profile.name}</h3><small>TIN {profile.tin} · Serial {profile.serial}</small>
      <button className="button primary" onClick={()=>request('status')}>Refresh test status</button>
      <div className="shop-row"><button className="button secondary" disabled={state.blocked} onClick={()=>day('open')}>Open day</button>
        <button className="button secondary" disabled={state.blocked} onClick={()=>day('close')}>Close day</button></div>
    </fieldset>}
    <div className="shop-feedback" aria-live="polite">
      {busy&&<p role="status">Checking test device…</p>}
      {error&&<p role="alert">{error}</p>}
      {message&&<p role="status">{message}</p>}
      {state&&(state.blocked||profile&&!state.registered)&&<p role="alert">Unconfirmed {state.registered?'operation':'registration'}. Further changes are locked. Keep this installation and contact FDMS support before retrying.</p>}
    </div>
    {state?.registered&&!state.blocked&&<fieldset className="stack" disabled={busy}>
      <h3>Test a cash sale</h3>
      <p>Choose a fictional, fully paid invoice or checkout from today. Refresh status to load tax rates. Checkout samples require 0% because no VAT was recorded.</p>
      <label>Sample sale<select value={invoice} onChange={e=>{pick(e.target.value);confirm(false);rate('');code('')}}>
        <option value="">{state.samples.length?'Select a sale':'No new paid sales today'}</option>
        {state.samples.map(s=><option key={s.id} value={s.id}>{s.pos?'POS':'Invoice'} #{s.number} · {amountText(s.total,s.currency)}</option>)}
      </select></label>
      {sample&&<>
        {sample.items.map((l,i)=><div key={i} className="shop-tools"><span>{l.description} × {l.quantity}</span><strong>{amountText(l.quantity*l.unitPrice,sample.currency)}</strong></div>)}
        <strong>Tax {amountText(sample.tax,sample.currency)} · Total {amountText(sample.total,sample.currency)}</strong>
        <label>FDMS test tax<select value={taxId} onChange={e=>{rate(e.target.value);confirm(false)}}>
          <option value="">Select a matching rate</option>
          {taxes.filter(t=>Boolean(sample.vat)===(t.taxPercent>0)).map(t=><option key={t.taxID} value={t.taxID}>{t.taxName} · {t.taxPercent}%</option>)}
        </select></label>
        <label>8-digit HS code for all items<input inputMode="numeric" maxLength={8} value={hs} onChange={e=>{code(e.target.value);confirm(false)}}/></label>
        <label className="check-label"><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>This fictional cash sale uses one tax rate and one HS code. Send the listed items and totals to ZIMRA’s test service.</label>
        <button className="button primary" disabled={!confirmed||!taxId||!/^\d{8}$/.test(hs)} onClick={()=>request('submit',{invoice,taxId,hs,confirmed:'yes'})}>Send test receipt</button>
      </>}
    </fieldset>}
    {!!state?.history.length&&<section><h3>Recent test activity</h3>{state.history.map((r,i)=><article key={i}>
      <strong>Day {r.day} · {r.invoice??(r.kind==='OpenDay'?'Open requested':'Closure requested')}</strong>
      {r.receipt&&<div>Test receipt #{r.receipt}</div>}
      <small>{r.operation?'Operation '+r.operation:'Unconfirmed · Review with ZIMRA'}</small>
    </article>)}</section>}
  </div>
}
