// WOLF Store: read-only supplier connectivity check. Node.js 20+ (server only).
// Docs: https://reseller.yupay.uz/docs/reference
// This tool never creates orders, changes a balance, or sends player IDs.
// Set YUPAY_API_KEY privately in the server environment. Never put it in HTML/Git.
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const origin = 'https://api.yupay.uz';
const root = '/merchant/v2';
const routes = new Set(['me', 'topups', 'vouchers', 'rates']);
const slugPattern = /^[a-z0-9][a-z0-9-]{0,79}$/;

export function makeClient({apiKey, fetchImpl = globalThis.fetch} = {}) {
  if (typeof apiKey !== 'string' || !/^ypk_[A-Za-z0-9_-]+$/.test(apiKey))
    throw new Error('A current YuPay API key is required in the private server environment.');
  async function request(section, brand) {
    if (!routes.has(section) || (brand !== undefined &&
        (!['topups','vouchers'].includes(section) || !slugPattern.test(brand))))
      throw new Error('Only catalog/profile/rate reads are permitted.');
    const path = root + '/' + section + (brand ? '/' + brand : '');
    const response = await fetchImpl(origin + path, {
      method:'GET', headers:{Authorization:'Bearer ' + apiKey, Accept:'application/json'},
      redirect:'error', signal:AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error('YuPay read failed: HTTP ' + response.status);
    return await response.json();
  }
  return Object.freeze({
    profile: () => request('me'),
    games: () => request('topups'),
    vouchers: () => request('vouchers'),
    game: brand => request('topups', brand),
    voucher: brand => request('vouchers', brand),
    rates: () => request('rates')
  });
}

async function selfTest() {
  const seen = [];
  const client = makeClient({apiKey:'ypk_mock_test_key',fetchImpl:async (url,opts)=>{
    seen.push({url,method:opts.method,auth:opts.headers.Authorization,redirect:opts.redirect});
    return {ok:true,json:async()=>({ok:true})};
  }});
  for (const run of [()=>client.profile(),()=>client.games(),()=>client.game('pubg-mobile'),()=>client.vouchers(),()=>client.voucher('free-fire'),()=>client.rates()])
    assert.deepEqual(await run(),{ok:true});
  assert.equal(seen.length,6);
  assert.ok(seen.every(x=>x.method==='GET'&&x.url.startsWith(origin+root+'/')&&x.auth==='Bearer ypk_mock_test_key'&&x.redirect==='error'));
  for(const bad of ['../orders','https://bad.example','orders?x=1','a/b','%2e%2e',''])
    await assert.rejects(client.game(bad));
  assert.equal(seen.length,6);
  assert.equal(client.order,undefined);
  assert.throws(()=>makeClient({apiKey:''}));
  const failing=makeClient({apiKey:'ypk_mock_test_key',fetchImpl:async()=>({ok:false,status:401})});
  await assert.rejects(failing.profile(),/HTTP 401/);
  console.log('PASS: six read-only endpoints, invalid path rejection, missing key and HTTP error handling.');
}

async function cli() {
  const [action,brand] = process.argv.slice(2);
  if(action==='--self-test') return selfTest();
  const client=makeClient({apiKey:process.env.YUPAY_API_KEY});
  if(action==='profile') {await client.profile(); console.log('YuPay authentication succeeded; profile and balance not printed.');return;}
  const allowed = new Set(['games','vouchers','game','voucher','rates']);
  if(!allowed.has(action)) throw new Error('Use --self-test, profile, games, vouchers, game BRAND, voucher BRAND, or rates.');
  // Supplier catalog/rates only. Do not paste confidential data into public logs.
  console.log(JSON.stringify(await client[action](brand),null,2));
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  cli().catch(e=>{console.error(e.message);process.exitCode=1;});
