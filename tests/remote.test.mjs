import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../remote.js',import.meta.url),'utf8');
function fixture(fetch){
  let timeout,cleared=false;
  const context=vm.createContext({window:{},AbortController,fetch,setTimeout:fn=>{timeout=fn;return 1;},clearTimeout:()=>cleared=true});
  vm.runInContext(source,context);
  return{api:context.window.SLWSApi,timeout:()=>timeout(),cleared:()=>cleared};
}
test('stalled API request times out with a retryable error',async()=>{
  const f=fixture((url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Object.assign(Error('Aborted'),{name:'AbortError'})))));
  const task=f.api.hardwareSync({});f.timeout();
  await assert.rejects(task,/timed out/);assert.equal(f.cleared(),true);
});
test('caller cancellation reaches fetch and clears timeout',async()=>{
  const f=fixture((url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Object.assign(Error('Aborted'),{name:'AbortError'})))));
  const controller=new AbortController();const task=f.api.hardwareSync({},{signal:controller.signal});controller.abort();
  await assert.rejects(task,{name:'AbortError'});assert.equal(f.cleared(),true);
});
test('server authorization errors retain their status',async()=>{
  const f=fixture(async()=>({ok:false,status:403,json:async()=>({error:'Admin required'})}));
  await assert.rejects(f.api.hardwareSync({}),{status:403,message:'Admin required'});assert.equal(f.cleared(),true);
});
