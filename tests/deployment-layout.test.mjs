import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';

const apiRoot = new URL('../api/', import.meta.url);
const expectedRoutes = [
  'admin/state.js', 'auth.js', 'bookings.js', 'cron/nfc-deadlines.js',
  'hardware/sync.js', 'nfc/link.js', 'nfc/verify.js', 'state.js', 'support.js'
];

test('deployment fits the Hobby function limit and preserves every API route', async () => {
  const files = (await readdir(apiRoot, { recursive: true }))
    .map(path => path.replaceAll('\\', '/'));
  const routes = files.filter(path => path.endsWith('.js') &&
    !path.split('/').some(part => part.startsWith('_') || part.startsWith('.'))).sort();
  assert.ok(routes.length <= 12, `Found ${routes.length} deployed functions; Hobby allows 12`);
  assert.deepEqual(routes, expectedRoutes);
  for (const route of routes) {
    const module = await import(new URL(route, apiRoot));
    assert.equal(typeof module.default, 'function', `${route} must export a handler`);
  }
});

test('shared API helpers are excluded from function discovery', async () => {
  const helpers = await readdir(new URL('lib/', apiRoot));
  assert.ok(helpers.length > 0);
  assert.ok(helpers.every(name => name.startsWith('_')), 'Prefix utility files with _');
});

