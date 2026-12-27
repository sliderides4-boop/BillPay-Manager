import {Fiscal} from './Fiscal'
import {useState} from 'react'
import {Cloud,ShieldCheck} from 'lucide-react'
import {amountText,documentNumber,todayInHarare,type Bill} from './domain'

export function Connections({workspace,bills,refresh}:{workspace:string;bills:Bill[];refresh:()=>void}){
  const [tab,switchTab]=useState('ZIMRA')
  const [endpoint,setEndpoint]=useState(()=>localStorage.getItem('origin:'+workspace)??'')
  const [secret,setSecret]=useState('')
  const [invoice,choose]=useState('')
  const [busy,setBusy]=useState(false)
  const [notice,tell]=useState('')
  const [failure,warn]=useState('')
  const [confirmed,confirm]=useState(false)
  const eligible=bills.filter(b=>b.kind==='invoice'&&b.paid===b.total&&b.issue_date===todayInHarare())
  const paired=/^[a-f0-9]{64}$/.test(secret)&&endpoint.startsWith('https://')
  async function request(command:string){
    if(!window.billpayDevice?.connect) return
    setBusy(true)
    warn('')
    tell('')
    try{
      const message=await window.billpayDevice.connect({workspace,endpoint,secret,command,invoice})
      if(command==='sync'){
        localStorage.setItem('origin:'+workspace,endpoint)
        choose('')
        refresh()
      }
      tell(message)
    }catch(error){warn(error instanceof Error?error.message:'Check your connection.')}
    finally{setBusy(false);confirm(false)}
  }
  return <div className="shop connections">
    <div className="scan-switch" role="group" aria-label="Connections">
      {['ZIMRA','Cloud sync'].map(t=><button key={t} aria-pressed={tab===t} disabled={busy} onClick={()=>{switchTab(t);setSecret('');confirm(false);warn('');tell('')}}>{t}</button>)}
    </div>
    {tab==='ZIMRA'?<Fiscal workspace={workspace}/>:<>
    <fieldset disabled={busy} className="stack">
      <h2><Cloud size={21}/> Workspace sync</h2>
      <p>Use your business’s trusted server. Sync before and after trading. A new phone needs an empty business with the same name.</p>
      <label>HTTPS server origin<input type="url" autoComplete="off" placeholder="https://sync.example.com" value={endpoint}
        onChange={e=>setEndpoint(e.target.value.trim().replace(/\/$/,''))}/></label>
      <label>Pairing key<input type="password" autoComplete="off" maxLength={64} value={secret} onChange={e=>setSecret(e.target.value.trim())}/></label>
      <p>Sync sends business and customer records to this server. The pairing key stays in memory while this screen is open.</p>
      <button className="button primary" disabled={!paired} onClick={()=>request('sync')}>Sync now</button>
    </fieldset>
    {busy && <p role="status">Contacting server…</p>}
    {notice && <strong role="status">{notice}</strong>}
    {failure && <strong role="alert">{failure}</strong>}
    <details><summary>Separate sandbox server</summary>
    <p>For an existing Node test server only. Cloudflare sync does not issue receipts. To connect directly from this phone, use the ZIMRA tab.</p>
    <fieldset disabled={busy||!paired} className="stack">
      <h2><ShieldCheck size={21}/> ZIMRA sandbox</h2>
      <p>Test device only. Sync first. All submissions here use sample records and have no production fiscal status.</p>
      <button className="button secondary" onClick={()=>request('status')}>Check device status</button>
      <div className="shop-row">{['open','close'].map(action=><button className="button secondary" key={action}
        onClick={()=>{if(window.confirm(action==='open'?'Open a sandbox day?':'Submit the sandbox day report?')) void request(action)}}>
        {action==='open'?'Open test day':'Close test day'}</button>)}</div>
      <label>Today’s fully paid invoice<select value={invoice} onChange={e=>{choose(e.target.value);confirm(false)}}>
        <option value="">Select a test invoice</option>
        {eligible.map(b=><option key={b.id} value={b.id}>{documentNumber(b)} · {amountText(b.total,b.currency)}</option>)}
      </select></label>
      <label className="check-label"><input type="checkbox" checked={confirmed} onChange={e=>confirm(e.target.checked)}/>This is a fictional cash sale. All items use the configured tax and HS code.</label>
      <button className="button primary" disabled={!invoice||!confirmed} onClick={()=>request('submit')}>Submit test invoice</button>
    </fieldset></details>
    </>}
  </div>
}
