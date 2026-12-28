import {useState} from 'react'
import {Volume2,Vibrate,ShieldCheck} from 'lucide-react'

function enabled(name:string){
  try{return localStorage.getItem('feedback:'+name)!=='off'}catch{return true}
}
export function cue(type:'tap'|'success'|'error'){
  const haptic=enabled('haptic'),sound=type!=='tap'&&enabled('sound')
  if(!haptic&&!sound)return
  void window.billpayDevice?.cue?.({type,haptic,sound}).catch(()=>{})
}

function Setting({name,title,description}:{name:string;title:string;description:string}){
  const [on,set]=useState(()=>enabled(name))
  const Icon=name==='sound'?Volume2:Vibrate
  return <button className="preference" role="switch" aria-checked={on} onClick={()=>{
    try{localStorage.setItem('feedback:'+name,on?'off':'on')}catch{return}
    set(!on)
    if(!on)cue(name==='sound'?'success':'tap')
  }}><Icon size={21}/><span><strong>{title}</strong><small>{description}</small></span><i/></button>
}
export function Preferences(){
  return <section className="surface prefs">
    <h2>On this device</h2>
    <Setting name="haptic" title="Vibration" description="Light taps on navigation and distinct feedback for payments."/>
    <Setting name="sound" title="Payment sounds" description="Play a short tone on success or failure. Silent mode stays quiet."/>
    <div className="shop-row"><button className="button secondary" onClick={()=>cue('success')}>Preview success</button>
      <button className="button secondary" onClick={()=>cue('error')}>Preview failure</button></div>
    <p><ShieldCheck size={17}/> Signed in for up to 30 days. Use Sign out in the menu before sharing this phone.</p>
  </section>
}
