import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
const source=await readFile(new URL('../api/nfc/verify.js',import.meta.url),'utf8');
async function fixture({ signedIn=true, validReceipt=true }={}) {
  const queries=[];const context=vm.createContext({});
  const row={id:'BK1',user_id:'U1',machine_id:'M01',booking_date:'2026-10-07',start_time:'12:00:00'};
  const values={
    '../lib/_db.js':{cancelExpiredNfcBookings:async()=>{},sql:()=>async(strings,...params)=>{queries.push({text:strings.join('?'),params});return strings.join('').includes('SELECT')?[row]:[{id:'BK1'}];}},
    '../lib/_auth.js':{requireUser:async(req,res)=>{if(signedIn)return{id:'U1'};res.status(401).json({error:'Sign in'});return null;}},
    '../lib/_http.js':{body:req=>req.body,method:(req,res,allowed)=>{if(allowed.includes(req.method))return true;res.status(405).json({});return false;},fail:(res,e)=>res.status(e.status||500).json({error:e.message})},
    '../lib/_start-authorization.js':{authorizeStart:()=>({signature:'approved'}),verifyStartReceipt:()=>{if(!validReceipt)throw Object.assign(new Error('Invalid receipt'),{status:403});return'2026-10-07T06:30:01Z';}}
  };
  const module=new vm.SourceTextModule(source,{context});
  await module.link(name=>new vm.SyntheticModule(Object.keys(values[name]),function(){for(const [key,value]of Object.entries(values[name]))this.setExport(key,value);},{context}));await module.evaluate();
  const res={setHeader(){},status(code){this.code=code;return this;},json(data){this.data=data;}};
  const call=body=>module.namespace.default({method:'POST',body},res);
  return{call,res,queries};
}
test('authorization response never updates the booking before relay confirmation',async()=>{
  const f=await fixture();await f.call({action:'verify',bookingID:'BK1',scan:{}});
  assert.equal(f.res.code,200);assert.equal(f.res.data.authorization.signature,'approved');assert.equal(f.queries.length,1);
  assert.match(f.queries[0].text,/b.user_id=/);assert.ok(f.queries[0].params.includes('U1'));
});
test('invalid receipt cannot change booking status',async()=>{
  const f=await fixture({validReceipt:false});await f.call({action:'confirm',bookingID:'BK1',receipt:{}});assert.equal(f.res.code,403);assert.equal(f.queries.length,1);
});
test('signed receipt updates only current user booking and preserves advanced statuses',async()=>{
  const f=await fixture();await f.call({action:'confirm',bookingID:'BK1',receipt:{machineID:'M01'}});assert.equal(f.res.code,200);
  assert.match(f.queries[1].text,/status IN \('Confirmed','Active'\)/);assert.match(f.queries[1].text,/user_id=/);assert.match(f.queries[1].text,/booking_date=/);
});
test('signed-out requests cannot read bookings or authorize starts',async()=>{
  const f=await fixture({signedIn:false});await f.call({action:'verify',bookingID:'BK1'});assert.equal(f.res.code,401);assert.equal(f.queries.length,0);
});
