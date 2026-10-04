import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('Personal Edition CSP allows Google OAuth and Firestore without attestation, wildcards or loopback', () => {
  const config = JSON.parse(readFileSync(new URL('../../firebase.json', import.meta.url)));
  const policy = config.hosting.headers.flatMap(entry => entry.headers).find(header => header.key === 'Content-Security-Policy').value;
  const directives = new Map(policy.split(';').map(part => part.trim().split(/\s+/)).filter(parts => parts[0]).map(([name, ...values]) => [name, values]));
  assert.deepEqual(directives.get('connect-src'), [
    "'self'", 'https://firestore.googleapis.com', 'https://identitytoolkit.googleapis.com',
    'https://securetoken.googleapis.com', 'https://accounts.google.com',
    'https://ntk-invoice-studio.firebaseapp.com', 'https://open.er-api.com'
  ]);
  assert.deepEqual(directives.get('script-src'), ["'self'", 'https://apis.google.com']);
  assert.deepEqual(directives.get('frame-src'), ['https://accounts.google.com','https://ntk-invoice-studio.firebaseapp.com']);
  assert.doesNotMatch(policy, /recaptcha|firebaseappcheck|\*/i);
  assert.doesNotMatch(policy, /https:\/\/\*\.googleapis\.com|https:\/\/\*\.google\.com|(?:^|\s)\*(?:\s|;|$)|localhost|127\.0\.0\.1|\[::1\]|(?:http|ws|wss):\/\//i);
  assert.deepEqual(directives.get('object-src'), ["'none'"]);
  assert.deepEqual(directives.get('frame-ancestors'), ["'none'"]);
  assert.deepEqual(directives.get('base-uri'), ["'self'"]);
  assert.deepEqual(directives.get('form-action'), ["'self'"]);
  assert.equal(config.hosting.public, 'hosting-output');
});
