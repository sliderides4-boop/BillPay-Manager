import {cue} from './session'
import { Capacitor } from '@capacitor/core'
import { localRequest, connect, fiscal, reminderSettings } from './database'

window.billpayDevice={request:localRequest,connect,fiscal}
if(Capacitor.isNativePlatform()){
  window.billpayDevice.cue=cue
  window.billpayDevice.reminders=reminderSettings
  window.billpayDevice.share=async (response,filename)=>{
    const {Filesystem,Directory}=await import('@capacitor/filesystem')
    const {Share}=await import('@capacitor/share')
    const bytes=new Uint8Array(await response.arrayBuffer())
    let text=''
    for(let i=0;i<bytes.length;i+=8192) text+=String.fromCharCode(...bytes.subarray(i,i+8192))
    const {uri}=await Filesystem.writeFile({path:crypto.randomUUID()+'/'+filename,directory:Directory.Cache,data:btoa(text),recursive:true})
    await Share.share({title:filename,files:[uri]})
  }
}
if(!window.BarcodeDetector){
  window.BarcodeDetector=class {
    reader=import('@zxing/browser').then(({BrowserMultiFormatReader})=>new BrowserMultiFormatReader())
    async detect(video){
      if(video.readyState<2) return []
      const reader=await this.reader
      try{return [{rawValue:reader.decode(video).getText()}]}
      catch(error){
        if(['NotFoundException','ChecksumException','FormatException'].includes(error.getKind?.() ?? error.name)) return []
        throw error
      }
    }
  }
}
void import('../src/main')
