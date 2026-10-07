import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import crypto from 'node:crypto';

const source = await readFile(new URL('../api/lib/_auth.js', import.meta.url), 'utf8');
async function fixture({ allowed = true, method = 'google', valid = true } = {}) {
  const queries = [];
  const context = vm.createContext({ process: { env: { OTP_SECRET: 'test-only' } }, Buffer });
  const query = async (strings, ...values) => {
    const sql = strings.join('?'); queries.push({ sql, values });
    if (sql.includes('FROM sessions s')) {
      assert.match(sql, /s.auth_method='google'/);
      assert.match(sql, /EXISTS/);
      assert.match(sql, /LOWER\(TRIM\(a.email\)\)=LOWER\(TRIM\(u.email\)\)/);
      return valid ? [{ id: 'user-1', email: 'member@vitapstudent.ac.in', role: allowed && method === 'google' ? 'admin' : 'student' }] : [];
    }
    if (sql.includes('SELECT email FROM admin_allowlist')) return allowed ? [{ email: 'member@vitapstudent.ac.in' }] : [];
    if (sql.includes('INSERT INTO users')) {
      assert.doesNotMatch(sql, /users.role='admin' OR/);
      return [{ id: 'user-1', role: allowed ? 'admin' : 'student' }];
    }
    return [];
  };
  const db = new vm.SyntheticModule(['ensureSchema', 'sql', 'id'], function () {
    this.setExport('ensureSchema', async () => {});
    this.setExport('sql', () => query);
    this.setExport('id', () => 'user-1');
  }, { context });
  const cryptoModule = new vm.SyntheticModule(['default'], function () { this.setExport('default', crypto); }, { context });
  const module = new vm.SourceTextModule(source, { context });
  await module.link(name => name === 'crypto' ? cryptoModule : db); await module.evaluate();
  const res = { status(code) { this.code = code; return this; }, json(body) { this.body = body; }, setHeader() {} };
  return { auth: module.namespace, queries, res, req: { headers: { cookie: 'slws_session=test' } } };
}

test('current allowlist controls Google admin sessions', async () => {
  const f = await fixture();
  assert.equal((await f.auth.requireUser(f.req, f.res, true)).role, 'admin');
});
test('removed grant denies privileged access', async () => {
  const f = await fixture({ allowed: false });
  assert.equal(await f.auth.requireUser(f.req, f.res, true), null);
  assert.equal(f.res.code, 403);
});
test('manual and legacy sessions never gain admin privileges', async () => {
  const f = await fixture({ method: 'manual' });
  assert.equal(await f.auth.requireUser(f.req, f.res, true), null);
  assert.equal(f.res.code, 403);
});
test('invalid session is rejected', async () => {
  const f = await fixture({ valid: false });
  assert.equal(await f.auth.requireUser(f.req, f.res), null);
  assert.equal(f.res.code, 401);
});
test('Google login normalizes email and does not retain revoked roles', async () => {
  const f = await fixture({ allowed: false });
  assert.equal((await f.auth.upsertGoogleUser({ email: ' Member@vitapstudent.ac.in ' })).role, 'student');
  assert.equal(f.queries[0].values[0], 'member@vitapstudent.ac.in');
});
test('session creation records verified sign-in method', async () => {
  const f = await fixture();
  await f.auth.createSession(f.res, { id: 'user-1' }, 'google');
  assert.equal(f.queries[0].values[3], 'google');
  await f.auth.createSession(f.res, { id: 'user-1' });
  assert.equal(f.queries[1].values[3], 'manual');
});
