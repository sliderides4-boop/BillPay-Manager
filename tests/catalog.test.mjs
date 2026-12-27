import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {catalog,retailCode} from '../cloud/d1/catalog.mjs'

function cache(){
  const db=new DatabaseSync(':memory:')
  db.exec(readFileSync('cloud/d1/migrations/0002_catalog.sql','utf8'))
  return {
    db,
    prepare(sql){
      const stmt=db.prepare(sql)
      return {bind(...args){
        const input=sql.includes('?1')?[Object.fromEntries(args.map((v,i)=>['?'+(i+1),v]))]:args
        return {first:()=>stmt.get(...input),run:()=>stmt.run(...input)}
      }}
    },batch:items=>items.map(i=>i.run())
  }
}
const code='3017620422003'
test('barcode validation excludes private SKUs, bad checksums and malformed values',async()=>{
  for(const c of ['SKU-11','3017620422004','00000000','12/34','']){
    assert.equal((await catalog(c,null)).status,400)
  }
  for(const c of [code,'123456789012','96385074','03017620422003'])assert.ok(retailCode(c))
})
test('catalog binds exact code, formats name, keeps only public data and caches hits',async()=>{
  const store=cache()
  let calls=0
  const lookup=async url=>{
    calls++
    assert.ok(url.startsWith('https://world.openfoodfacts.org/api/v2/product/'+code+'.json?product_type=all'))
    return Response.json({status:1,product:{code,product_name_en:'  Green  tea ',brands:'Market',quantity:'250 g'}})
  }
  for(let i=0;i<2;i++)assert.deepEqual(await (await catalog(code,store,lookup)).json(),{code,name:'Market Green tea 250 g'})
  assert.equal(calls,1)
  store.db.exec('UPDATE public_products SET expires=0')
  assert.equal((await catalog(code,store,async()=>Response.json({status:1,product:{code:'111',product_name:'wrong'}}))).status,503)
  assert.equal((await catalog(code,store,async()=>new Response(null,{status:404}))).status,200)
  store.db.exec('UPDATE catalog_limits SET daily=3000')
  assert.equal((await catalog(code,store,lookup)).status,429)
  assert.equal(calls,1)
})
