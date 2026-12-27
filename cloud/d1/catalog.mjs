// Only validated retail codes go to the public directory. The client cannot
// supply names, prices, business IDs, destinations or authentication headers.
export function retailCode(code){
  return /^(?:\d{8}|\d{12,14})$/.test(code) && !/^0+$/.test(code) &&
    [...code].reverse().reduce((s,n,i)=>s+Number(n)*(i%2?3:1),0)%10===0
}

export async function catalog(code,db,lookup=fetch){
  const respond=(status,name='')=>Response.json({code,name},{
    status,headers:{'Access-Control-Allow-Origin':'*','Cache-Control':'no-store'}
  })
  if(!retailCode(code))return respond(400)
  try{
    const now=Math.floor(Date.now()/1000)
    const hit=await db.prepare('SELECT name FROM public_products WHERE code=? AND expires>?').bind(code,now).first()
    if(hit)return respond(200,hit.name)
    // Bound upstream calls even when many unknown codes arrive concurrently.
    const slot=await db.prepare('UPDATE catalog_limits SET requests=CASE WHEN minute=?1 THEN requests+1 ELSE 1 END,minute=?1,daily=CASE WHEN day=?2 THEN daily+1 ELSE 1 END,day=?2 WHERE id=1 AND (minute<>?1 OR requests<45) AND (day<>?2 OR daily<3000) RETURNING id')
      .bind(Math.floor(now/60),Math.floor(now/86400)).first()
    if(!slot)return respond(429)
    const url='https://world.openfoodfacts.org/api/v2/product/'+code+'.json?product_type=all&fields=code,product_name_en,product_name,brands,quantity'
    const controller=new AbortController()
    const timer=setTimeout(()=>controller.abort(),5000)
    try{
      const res=await lookup(url,{headers:{'User-Agent':'BillPayManager/0.2.5 (https://github.com/sliderides4-boop/BillPay-Manager)'},signal:controller.signal,redirect:'error'})
      if(res.status===404)return respond(200)
      if(!res.ok)return respond(503)
      const data=await res.json()
      if(data.status===0)return respond(200)
      const p=data.product
      if(!p||String(p.code??data.code).padStart(14,'0')!==code.padStart(14,'0'))return respond(503)
      const clean=value=>typeof value==='string'?value.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim():''
      let name=clean(p.product_name_en)||clean(p.product_name)
      if(!name)return respond(200)
      const brand=clean(p.brands).split(',')[0].trim(),size=clean(p.quantity)
      if(brand&&!name.toLowerCase().includes(brand.toLowerCase())&&brand.length+name.length<100)name=brand+' '+name
      if(size&&!name.toLowerCase().replace(/ /g,'').includes(size.toLowerCase().replace(/ /g,''))&&size.length+name.length<100)name+=' '+size
      name=name.slice(0,100).trim()
      await db.batch([
        db.prepare('DELETE FROM public_products WHERE code IN (SELECT code FROM public_products WHERE expires<=? LIMIT 8)').bind(now),
        db.prepare('INSERT OR REPLACE INTO public_products(code,name,expires) VALUES(?,?,?)').bind(code,name,now+604800)
      ])
      return respond(200,name)
    }finally{clearTimeout(timer)}
  }catch{return respond(503)}
}
