import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import crypto from 'node:crypto';

const source = await readFile(new URL('../api/lib/_db.js', import.meta.url), 'utf8');
async function load() {
  const logs = [];
  const context = vm.createContext({ process: { env: {} }, console: { info: (...args) => logs.push(args) } });
  const cryptoModule = new vm.SyntheticModule(['default'], function () { this.setExport('default', crypto); }, { context });
  const neonModule = new vm.SyntheticModule(['neon'], function () { this.setExport('neon', () => { throw Error('No live database in tests'); }); }, { context });
  const module = new vm.SourceTextModule(source, { context });
  await module.link(name => name === 'crypto' ? cryptoModule : neonModule);
  await module.evaluate();
  return { api: module.namespace, logs };
}
test('fresh installations include the explicitly requested university email', async () => {
  const { api } = await load();
  assert.ok(api.adminEmails().includes('nagarakshitha25bce7673@vitapstudent.ac.in'));
  assert.equal(api.adminEmails().length, 3);
});
test('repair sends one atomic, email-scoped and replay-guarded statement', async () => {
  const { api, logs } = await load();
  let calls = 0;
  await api.applyRequestedAdminGrant(async (strings, ...values) => {
    calls++;
    const sql = strings.join('?');
    assert.match(sql, /ON CONFLICT\(id\) DO NOTHING RETURNING id/);
    assert.match(sql, /SELECT \? FROM migration/);
    assert.match(sql, /WHERE LOWER\(TRIM\(email\)\)=\? AND EXISTS \(SELECT 1 FROM migration\)/);
    assert.equal(values[0], 'migration:2026-09-07:requested-admin-grant');
    assert.equal(values[2], 'nagarakshitha25bce7673@vitapstudent.ac.in');
    assert.equal(values[3], values[2]);
    return [{ applied: 1, grants_added: 0, users_updated: 1 }];
  });
  assert.equal(calls, 1);
  assert.equal(logs.length, 1);
});
test('completed migration is a no-op on subsequent starts', async () => {
  const { api, logs } = await load();
  const result = await api.applyRequestedAdminGrant(async () => [{ applied: 0, grants_added: 0, users_updated: 0 }]);
  assert.equal(result.applied, 0);
  assert.equal(logs.length, 0);
});
