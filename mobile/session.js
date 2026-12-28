import {Capacitor,registerPlugin} from '@capacitor/core'
const plugin=registerPlugin('BillPayDevice')
let cached
export async function session(){
  if(cached===undefined)cached=Capacitor.isNativePlatform()?(await plugin.restore()).token:(localStorage.getItem('device-session')||sessionStorage.getItem('session')||'')
  return cached
}
export async function remember(token){
  if(Capacitor.isNativePlatform())await plugin.remember({token})
  else{
    sessionStorage.removeItem('session')
    if(token)localStorage.setItem('device-session',token)
    else localStorage.removeItem('device-session')
  }
  cached=token
}
export const cue=options=>plugin.cue(options)
