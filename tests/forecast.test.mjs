import {test} from 'node:test'
import assert from 'node:assert/strict'
import {books} from '../src/books.ts'
import {forecast} from '../src/forecast.ts'

const today='2026-12-27'
const event=(age,t)=>({posted:new Date(Date.parse(today)-age*86400000).toISOString().slice(0,10),payload:JSON.stringify(t)})
const buy=(age,qty,cost=100,price=200,code='A')=>event(age,{kind:'purchase',name:'Tea',code,qty,cost,price})
const sell=(age,qty=1,code='A')=>event(age,{kind:'sale',lines:[{qty,code}]})
function plan(events,horizon=7){
  const book=books({events,invoices:[],payments:[]})
  const before=structuredClone(book.stock)
  const result=forecast(events,book.stock,today,horizon)
  assert.deepEqual(book.stock,before)
  return result
}
test('a partial day changes stock and rank but cannot inflate the estimate',()=>{
  const rows=[buy(10,28),...Array.from({length:10},(_,i)=>sell(10-i,2)),sell(0,5)]
  const [item]=plan(rows)
  assert.equal(item.sold28,25)
  assert.equal(item.expected,14)
  assert.equal(item.order,11)
  assert.equal(item.reason,'restock')
  assert.equal(plan(rows,14)[0].expected,28)
  assert.equal(plan(rows,30)[0].expected,60)
})
test('recent ranking uses product codes and excludes old sales even with identical names',()=>{
  const items=plan([buy(60,10),sell(28,9),buy(27,2,30,40,'B'),sell(27,2,'B')])
  assert.deepEqual(items.map(i=>[i.code,i.sold28]),[['B',2],['A',0]])
  assert.equal(items[1].reason,'idle')
})
test('no forecast from a new product, sparse bulk sale or yesterday only',()=>{
  for(const events of [[buy(0,6)],[buy(11,99),sell(2,80)],[buy(2,12),sell(1,3)]]){
    const [item]=plan(events)
    assert.equal(item.expected,null)
    assert.equal(item.avoid,false)
    assert.equal(item.order,0)
  }
  assert.deepEqual(plan([]),[])
})
test('days out of stock do not lower demand or produce an idle warning',()=>{
  const [item]=plan([buy(25,4),sell(25),sell(24),sell(23),sell(22),buy(3,3),sell(3),sell(2),sell(1)])
  assert.equal(item.available,7)
  assert.equal(item.reason,'restock')
  assert.equal(item.expected,7)
  assert.equal(item.order,7)
  assert.equal(plan([buy(60,2),sell(59,2)])[0].avoid,false)
})
test('no movement, excess stock and poor pricing give distinct reasons',()=>{
  assert.equal(plan([buy(120,1)])[0].reason,'idle')
  assert.equal(plan([buy(13,1)])[0].reason,'learning')
  assert.equal(plan([buy(14,1)])[0].reason,'idle')
  assert.equal(plan([buy(21,80),sell(6),sell(4),sell(3)])[0].reason,'excess')
  for(const events of [[buy(9,3,250,200),sell(9),sell(5),sell(2)],[buy(0,5,100,100)],[buy(15,10,500),buy(2,1,50)]]){
    const [p]=plan(events)
    assert.equal(p.reason,'price')
    assert.ok(p.avoid)
    assert.equal(p.order,0)
  }
})
test('weekday model learns recurring sales and forecasts the next matching day',()=>{
  const rows=[buy(84,200)]
  for(let age=84;age>0;age-=7) rows.push(sell(age,7))
  const [item]=plan(rows,30)
  assert.ok(item.weekdayWeight>0.7)
  assert.ok(item.expected>30&&item.expected<=35)
  assert.equal(plan(rows,7)[0].expected,7)
})
test('inconsistent dates suspend orders',()=>{
  assert.equal(plan([buy(2,3),sell(-1)])[0].reason,'dates')
  assert.equal(plan([buy(2,3),sell(3)])[0].reason,'dates')
})
