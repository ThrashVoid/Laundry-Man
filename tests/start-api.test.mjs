import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../api/nfc/verify.js',import.meta.url),'utf8');
async function fixture({signedIn=true,exists=true,validReceipt=true}={}) {
  const queries=[],calls=[],context=vm.createContext({});
  const row={id:'BK1',user_id:'U1',machine_id:'M01'};
  const values={
    'node:crypto':{default:crypto},
    '../lib/_db.js':{cancelExpiredNfcBookings:async()=>{},sql:()=>async(strings,...params)=>{queries.push({text:strings.join('?'),params});return exists?[row]:[];}},
    '../lib/_auth.js':{requireUser:async(req,res)=>{if(signedIn)return{id:'U1'};res.status(401).json({error:'Sign in'});return null;}},
    '../lib/_http.js':{body:req=>req.body,method:(req,res,allowed)=>{if(allowed.includes(req.method))return true;res.status(405).json({});return false;},fail:(res,e)=>res.status(e.status||500).json({error:e.message})},
    '../lib/_cycle-sessions.js':{
      sessionView:s=>s,findSession:async()=>({state:'authorized',start_approval:{signature:'stored'}}),
      beginSession:async()=>{calls.push('begin');return{sessionID:'S1'};},cancelSession:async()=>{calls.push('cancel');return{state:'cancelled'};},
      verifySession:async()=>{calls.push('verify');return{signature:'approved'};},recoverIdle:async()=>{calls.push('recover');return{state:'failed'};},
      confirmSession:async()=>{calls.push('confirm');if(!validReceipt)throw Object.assign(new Error('Invalid receipt'),{status:403});return{state:'running'};}
    }
  };
  const module=new vm.SourceTextModule(source,{context});
  await module.link(name=>new vm.SyntheticModule(Object.keys(values[name]),function(){for(const[key,value]of Object.entries(values[name]))this.setExport(key,value);},{context}));await module.evaluate();
  const res={setHeader(){},status(code){this.code=code;return this;},json(data){this.data=data;}};
  return{res,queries,calls,call:body=>module.namespace.default({method:'POST',body},res)};
}
test('endpoint scopes every session action to authenticated booking owner',async()=>{
  for(const action of ['begin','cancel','verify','recover','confirm','status']) {
    const f=await fixture();await f.call({action,bookingID:'BK1'});assert.equal(f.res.code,200);
    assert.match(f.queries[0].text,/b.user_id=/);assert.ok(f.queries[0].params.includes('U1'));
  }
});
test('authorization alone does not report a cycle running; confirm requires receipt',async()=>{
  const f=await fixture();await f.call({action:'verify',bookingID:'BK1',scan:{}});assert.equal(f.res.data.authorization.signature,'approved');assert.equal(f.res.data.status,undefined);
  const bad=await fixture({validReceipt:false});await bad.call({action:'confirm',bookingID:'BK1',receipt:{}});assert.equal(bad.res.code,403);
});
test('signed-out, missing booking and unknown actions cannot reach start helpers',async()=>{
  const f=await fixture({signedIn:false});await f.call({action:'begin',bookingID:'BK1'});assert.equal(f.res.code,401);assert.equal(f.calls.length,0);
  const g=await fixture({exists:false});await g.call({action:'begin',bookingID:'BK1'});assert.equal(g.res.code,404);assert.equal(g.calls.length,0);
  const h=await fixture();await h.call({action:'start',bookingID:'BK1',uid:'AABBCCDD'});assert.equal(h.res.code,400);assert.equal(h.calls.length,0);
});
