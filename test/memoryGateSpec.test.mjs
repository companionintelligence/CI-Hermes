// spec/memory/index.md, "Blocking gate renders only for unconfigured state with a safe launcher"

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {
  safeHttpUrl,
  selectLauncher,
  shouldPromptForState,
  launcherWithNext,
  requestAbsoluteUrl,
} = require('../memory-gate.cjs');

test('memory-gate rejects unsafe URLs and stands down when no safe launcher exists', () => {
  assert.equal(safeHttpUrl('javascript:alert(1)'), null);
  assert.equal(safeHttpUrl('http://trusted.com@evil.com/path'), null);
  assert.equal(safeHttpUrl('https://hub.example.com/connect'), 'https://hub.example.com/connect');

  assert.equal(selectLauncher({ connectUrl: 'javascript:bad', connectUrlLocal: 'http://192.168.1.10/c' }), 'http://192.168.1.10/c');
  assert.equal(selectLauncher({ connectUrl: 'data:text/html,hi' }), null);

  assert.equal(shouldPromptForState('unconfigured'), true);
  assert.equal(shouldPromptForState('connected'), false);
  assert.equal(shouldPromptForState('skipped'), false);

  assert.equal(
    launcherWithNext('https://hub.example.com/c#frag', requestAbsoluteUrl({ headers: { host: 'hermes.local', 'x-forwarded-proto': 'https' }, url: '/chat' })),
    'https://hub.example.com/c?next=https%3A%2F%2Fhermes.local%2Fchat#frag',
  );
});

test('requestAbsoluteUrl strips dashboard auth query params while preserving non-auth params and clean URLs', () => {
  assert.equal(
    requestAbsoluteUrl({
      headers: { host: 'hermes.local', 'x-forwarded-proto': 'https' },
      url: '/?token=secret&ci_auth=tag&view=chat',
    }),
    'https://hermes.local/?view=chat',
  );
  assert.equal(
    requestAbsoluteUrl({
      headers: { host: 'hermes.local', 'x-forwarded-proto': 'https' },
      url: '/chat?q=a%20b',
    }),
    'https://hermes.local/chat?q=a%20b',
  );
});
