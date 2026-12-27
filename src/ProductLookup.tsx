import { useEffect, useState } from 'react'
import { BadgeCheck, CircleHelp, LoaderCircle, PencilLine, RefreshCw } from 'lucide-react'

const endpoint='https://billpay-sync.sliderides4.workers.dev/billpay/v1/catalog/'
const suggestions=new Map<string,{name:string;until:number}>()

export function isRetail(code:string){
  return /^(?:\d{8}|\d{12,14})$/.test(code)&&!/^0+$/.test(code)&&
    [...code].reverse().reduce((s,d,i)=>s+Number(d)*(i%2?3:1),0)%10===0
}

type Result={state:'loading'|'empty'|'failed'|'matched';name:string}

// Mounted with the barcode as key. Never reuse a draft for another product.
export function ProductLookup({code,buying,online}:{code:string;buying:boolean;online:boolean}){
  const [edit,setEdit]=useState<string>()
  const [attempt,retry]=useState(0)
  const [result,show]=useState<Result>({state:'loading',name:''})
  const retail=isRetail(code)
  const enabled=retail&&online
  useEffect(()=>{
    if(!enabled)return
    const cached=suggestions.get(code)
    if(cached&&cached.until>Date.now()){
      show({state:'matched',name:cached.name})
      return
    }
    const controller=new AbortController()
    let active=true
    show({state:'loading',name:''})
    const timeout=window.setTimeout(()=>controller.abort(),8500)
    const timer=window.setTimeout(async()=>{
      try{
        const res=await fetch(endpoint+code,{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:controller.signal})
        if(!res.ok)throw Error()
        const item=await res.json<{code?:unknown;name?:unknown}>()
        if(item.code!==code||typeof item.name!=='string'||item.name.length>100)throw Error()
        if(!active)return
        const name=item.name.trim().replace(/(\d\s*(?:ml|kg|g|l))\s+[e℮]$/i,'$1')
        if(name){
          if(suggestions.size>=200)suggestions.clear()
          suggestions.set(code,{name,until:Date.now()+3600000})
        }
        show({state:name?'matched':'empty',name})
      }catch{if(active)show({state:'failed',name:''})}
      finally{window.clearTimeout(timeout)}
    },350)
    return ()=>{active=false;controller.abort();window.clearTimeout(timeout);window.clearTimeout(timer)}
  },[code,enabled,attempt])
  const found=enabled&&result.state==='matched'
  const Icon=found?BadgeCheck:result.state==='loading'?LoaderCircle:CircleHelp
  const entered=edit!==undefined
  return <>
    {enabled&&<div className={'lookup-note '+result.state} aria-live="polite">
      <Icon size={21}/>
      <div><strong>{found?(entered?'Catalogue suggestion':buying?'Name filled in':result.name):
        result.state==='loading'?'Finding your product…':result.state==='failed'?'Catalogue unavailable':'No catalogue match'}</strong>
        <small>{found?(entered?result.name:buying?'Check the name and pack size against the label.':'Register this item to set your selling price.'):
          result.state==='loading'?'Checking the barcode online.':buying?'Enter the name once to save it in this shop.':'Add the product in Buy stock.'}</small>
        {found&&<small>Open Food Facts · ODbL</small>}
        {found&&entered&&<button type="button" className="text-button" onClick={()=>setEdit(undefined)}>Use suggestion</button>}
        {result.state==='failed'&&<button type="button" className="text-button" onClick={()=>retry(n=>n+1)}><RefreshCw size={14}/>Try again</button>}
      </div>
    </div>}
    {buying&&<>
      <label>Product name
        <span className="name-entry"><input aria-label="Product name" name="name" required maxLength={100}
          placeholder="Enter product name" value={edit??(found?result.name:'')} onChange={e=>setEdit(e.target.value)}/>
          <PencilLine size={16} aria-hidden="true"/></span>
      </label>
      {!enabled&&<small>{!code?'Leave the code blank to create one or match by name.':!online?'Online lookup is off. Enter the name here.':'Enter the name for this code. Online lookup needs a valid retail barcode.'}</small>}
    </>}
  </>
}
