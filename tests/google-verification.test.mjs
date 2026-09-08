import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyGoogleIdentity} from '../api/auth.js';
const claims=()=>({aud:'client.apps.googleusercontent.com',sub:'google-user',expires_in:3600});
const profile=()=>({sub:'google-user',email:'member@vitapstudent.ac.in',email_verified:true,name:'Member'});
function fixture(t,responses){
  const previous={fetch:globalThis.fetch,key:process.env.GOOGLE_CLIENT_ID,warn:console.warn};const calls=[],warnings=[];
  process.env.GOOGLE_CLIENT_ID='client.apps.googleusercontent.com';console.warn=(...args)=>warnings.push(args);
  globalThis.fetch=async(url,options)=>{calls.push({url,options});const response=responses.shift();if(response instanceof Error)throw response;
    return{ok:(response.status||200)<400,status:response.status||200,json:async()=>response.data};};
  t.after(()=>{globalThis.fetch=previous.fetch;console.warn=previous.warn;if(previous.key===undefined)delete process.env.GOOGLE_CLIENT_ID;else process.env.GOOGLE_CLIENT_ID=previous.key;});
  return{calls,warnings};
}
test('Google access-token verification uses POST bearer and verified userinfo',async t=>{
  const f=fixture(t,[{data:claims()},{data:profile()}]);const result=await verifyGoogleIdentity({accessToken:'test-token'});
  assert.equal(result.email,profile().email);assert.equal(f.calls[0].url,'https://oauth2.googleapis.com/tokeninfo');
  assert.equal(f.calls[0].options.method,'POST');assert.equal(f.calls[0].options.headers.Authorization,'Bearer test-token');
  assert.equal(f.calls[1].url,'https://openidconnect.googleapis.com/v1/userinfo');
});
test('missing token is rejected before contacting Google',async t=>{
  const f=fixture(t,[]);await assert.rejects(verifyGoogleIdentity({}),{code:'GOOGLE_TOKEN_MISSING'});assert.equal(f.calls.length,0);
});
test('rejected token explains retry and diagnostics never expose credentials',async t=>{
  const f=fixture(t,[{status:400,data:{error:'invalid_token',error_description:'secret-token member@vitapstudent.ac.in'}}]);
  await assert.rejects(verifyGoogleIdentity({accessToken:'secret-token'}),{status:401,code:'GOOGLE_TOKEN_REJECTED'});
  assert.doesNotMatch(JSON.stringify(f.warnings),/secret-token|vitapstudent/);assert.equal(f.calls.length,1);
});
test('token for another client cannot create a session',async t=>{
  const f=fixture(t,[{data:{...claims(),aud:'other-client'}}]);
  await assert.rejects(verifyGoogleIdentity({accessToken:'test-token'}),{code:'GOOGLE_CLIENT_MISMATCH'});assert.equal(f.calls.length,1);
});
test('transient Google failure is retried, not treated as invalid identity',async t=>{
  const f=fixture(t,[{status:503,data:{}},{data:claims()},{data:profile()}]);
  await verifyGoogleIdentity({accessToken:'test-token'});assert.equal(f.calls.length,3);
});
test('persistent network failure is reported as temporarily unavailable',async t=>{
  const f=fixture(t,[Error('sensitive URL'),Error('sensitive URL')]);
  await assert.rejects(verifyGoogleIdentity({accessToken:'test-token'}),{status:503,code:'GOOGLE_UNREACHABLE'});assert.equal(f.calls.length,2);
});
test('unverified email and mismatched subjects are rejected',async t=>{
  fixture(t,[{data:claims()},{data:{...profile(),email_verified:false}},{data:claims()},{data:{...profile(),sub:'different'}}]);
  await assert.rejects(verifyGoogleIdentity({accessToken:'test-token'}),{code:'GOOGLE_UNIVERSITY_REQUIRED'});
  await assert.rejects(verifyGoogleIdentity({accessToken:'test-token'}),{code:'GOOGLE_ACCOUNT_MISMATCH'});
});
test('expired tokens are rejected before loading userinfo',async t=>{
  const f=fixture(t,[{data:{...claims(),expires_in:0}}]);
  await assert.rejects(verifyGoogleIdentity({accessToken:'test-token'}),{code:'GOOGLE_TOKEN_EXPIRED'});assert.equal(f.calls.length,1);
});
