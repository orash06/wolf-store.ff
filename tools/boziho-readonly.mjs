// WOLF Store – BOZIHO supplier preflight (server-only), Node 20+.
// Public docs: https://boziho.tj/developers
// Live requests are GET /balance and GET /catalog only. Nothing here spends funds,
// creates orders or sends player IDs. Store BOZIHO_API_KEY in server secrets only.
// Prices are integer dirams (100 = 1 TJS). Customer payment is a separate integration.
import assert from 'node:assert/strict';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const BASE = 'https://boziho.tj/api/v1';
const INT = (v, min=0) => Number.isSafeInteger(v) && v >= min;
const REF = /^[A-Za-z0-9_.:-]{1,64}$/;
const FIELD = /^[A-Za-z0-9_]{1,64}$/;
export function createReadonlyClient({apiKey, fetchImpl=globalThis.fetch}={}) {
  if(typeof apiKey !== 'string' || !/^bz_live_[A-Za-z0-9_-]{40}$/.test(apiKey))
    throw new Error('Set the approved BOZIHO API key in the private server environment.');
  async function get(route){
    if(route !== '/balance' && route !== '/catalog') throw new Error('Read-only endpoint refused.');
    const res=await fetchImpl(BASE+route,{method:'GET',headers:{Authorization:'Bearer '+apiKey,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!res.ok)throw new Error('BOZIHO read failed: HTTP '+res.status);
    return res.json();
  }
  return Object.freeze({
    balance: async()=>{const b=await get('/balance');if(b.currency!=='TJS'||!INT(b.balance))throw new Error('Invalid balance format.');return b;},
    catalog: async()=>{const c=await get('/catalog');return normalizeCatalog(c);}
  });
}

export function normalizeCatalog(data){
  if(!Array.isArray(data?.categories))throw new Error('Invalid catalog.');
  const ids=new Set();
  return data.categories.map(c=>{
    if(!INT(c.id,1)||typeof c.slug!=='string'||!Array.isArray(c.fields)||!Array.isArray(c.products))throw new Error('Invalid category.');
    const fields=c.fields.map(f=>{
      if(!FIELD.test(f.key)||typeof f.required!=='boolean'||(f.type!==undefined&&!['text','select'].includes(f.type)))throw new Error('Invalid catalog field.');
      if(f.type==='select'&&(!Array.isArray(f.options)||f.options.some(o=>typeof o.value!=='string'||o.value.length>128)))throw new Error('Invalid select options.');
      return {key:f.key,label:String(f.label??f.key),required:f.required,type:f.type??'text',options:f.options??[]};
    });
    if(new Set(fields.map(f=>f.key)).size!==fields.length)throw new Error('Duplicate field.');
    return {id:c.id,slug:c.slug,title:String(c.title??c.slug),can_check_id:c.can_check_id===true,fields,products:c.products.map(p=>{
      if(!INT(p.id,1)||ids.has(p.id)||!INT(p.price,1)||!INT(p.retail_price,1)||p.price>p.retail_price)throw new Error('Invalid or duplicate product.');
      ids.add(p.id);
      return {id:p.id,title:String(p.title??p.id),price:p.price,retail_price:p.retail_price};
    })};
  });
}

// Builds a quote/request object ONLY. This function does not perform network calls.
// The final production order must separately be tied to a verified payment, available
// balance, margin checks, exact regional product match, and a unique persisted reference.
export function previewOrder(category, {productId, quantity=1, fields={}, reference, priceCeiling}={}){
  if(!category||!REF.test(reference??'')||!INT(quantity,1)||quantity>20||!INT(priceCeiling,1))throw new Error('Invalid order preview.');
  if(String(category.slug).includes('telegram')&&quantity!==1)throw new Error('Telegram quantity must be 1.');
  const product=category.products.find(p=>p.id===productId);
  if(!product||!INT(product.price,1))throw new Error('Unknown product.');
  if(product.price>priceCeiling)throw new Error('Supplier price exceeds approved ceiling.');
  const input=Object.create(null), known=new Set(category.fields.map(f=>f.key));
  if(!fields||typeof fields!=='object'||Array.isArray(fields)||Object.keys(fields).some(k=>!known.has(k)))throw new Error('Unknown field.');
  for(const f of category.fields){
    const v=fields[f.key];
    if(v===undefined||v===''){if(f.required)throw new Error('Required field missing.');continue;}
    if(typeof v!=='string'||v.length>128||v.trim()!==v)throw new Error('Invalid field.');
    if(f.type==='select'&&!f.options.some(o=>o.value===v))throw new Error('Invalid selection.');
    input[f.key]=v;
  }
  const total=product.price*quantity;
  if(!INT(total,1))throw new Error('Invalid total.');
  return {request:{product_id:product.id,quantity,fields:input,reference},supplier_total_dirams:total,live_submission:false};
}

// Signature verification ONLY; no order-state or payment mutation occurs.
// The raw bytes must be supplied before JSON parsing, per the official docs.
// Replay protection requires persisted delivery IDs plus order reference/status checks.
// A verified supplier refund is to the supplier wallet, not automatically the customer.
export function verifySignature({secret,timestamp,signature,rawBody}={}){
  if(typeof secret!=='string'||!secret||typeof timestamp!=='string'||!timestamp||!/^sha256=[a-f0-9]{64}$/.test(signature??'')||!Buffer.isBuffer(rawBody))return false;
  const expected=Buffer.from('sha256='+createHmac('sha256',secret).update(timestamp+'.').update(rawBody).digest('hex'));
  const received=Buffer.from(signature);
  return expected.length===received.length&&timingSafeEqual(expected,received);
}

async function selfTest(){
  const fake={categories:[{id:1,slug:'freefire',title:'Free Fire',can_check_id:true,fields:[{key:'player_id',label:'Player ID',required:true}],products:[{id:9,title:'test package',price:700,retail_price:800}]}]};
  const seen=[];
  const c=createReadonlyClient({apiKey:'bz_live_'+'a'.repeat(40),fetchImpl:async(url,opt)=>{
    seen.push({url,method:opt.method,redirect:opt.redirect});
    return {ok:true,json:async()=>url.endsWith('balance')?{currency:'TJS',balance:0}:fake};
  }});
  assert.equal((await c.balance()).balance,0);
  const [cat]=await c.catalog();
  assert.equal(cat.products[0].price,700);
  assert.equal(seen.length,2);
  assert.ok(seen.every(u=>u.method==='GET'&&u.redirect==='error'));
  assert.equal(c.order,undefined);
  assert.equal(c.checkId,undefined);
  assert.equal(previewOrder(cat,{productId:9,fields:{player_id:'123'},reference:'test-01',priceCeiling:700}).supplier_total_dirams,700);
  assert.throws(()=>previewOrder(cat,{productId:9,fields:{player_id:'123'},reference:'test-01',priceCeiling:699}),/ceiling/);
  assert.throws(()=>previewOrder(cat,{productId:9,fields:{},reference:'test',priceCeiling:700}),/Required/);
  assert.throws(()=>previewOrder(cat,{productId:9,fields:{player_id:'123'},reference:'bad/path',priceCeiling:700}),/Invalid/);
  assert.throws(()=>normalizeCatalog({categories:[{...fake.categories[0],products:[{id:9,title:'bad',price:800,retail_price:700}]}]}),/Invalid/);
  assert.throws(()=>createReadonlyClient({apiKey:'xyz'}));
  const body=Buffer.from(JSON.stringify({event:'webhook.test',order:null})),timestamp='1800000000',secret='fixture-only';
  const signature='sha256='+createHmac('sha256',secret).update(timestamp+'.').update(body).digest('hex');
  assert.ok(verifySignature({secret,timestamp,signature,rawBody:body}));
  assert.ok(!verifySignature({secret,timestamp,signature,rawBody:Buffer.concat([body,Buffer.from(' ')])}));
  console.log('PASS: 2 read-only routes, order preview validation, price ceiling, HMAC signature, no live spending.');
}
async function cli(){
  const action=process.argv[2];
  if(action==='--self-test')return selfTest();
  const c=createReadonlyClient({apiKey:process.env.BOZIHO_API_KEY});
  if(action==='balance'){await c.balance();console.log('BOZIHO authentication and TJS balance format verified. Balance not printed.');return;}
  if(action==='catalog'){console.log(JSON.stringify(await c.catalog(),null,2));return;}
  throw new Error('Use --self-test, balance or catalog. No live orders are supported.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)cli().catch(e=>{console.error(e.message);process.exitCode=1;});
