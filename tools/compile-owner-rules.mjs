/** Isolated emulator compiler for prospective owner rules. No production calls. */
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
const rules = readFileSync(process.argv[2], 'utf8');
const env = await initializeTestEnvironment({ projectId: 'demo-owner-rules', firestore: { host: '127.0.0.1', port: 8188, rules } });
console.log('Isolated exact Rules loaded.');
async function bootstrap(email, uid = 'compile-owner') {
  const db = env.authenticatedContext(uid, { email, email_verified: true, firebase: { sign_in_provider: 'google.com' } }).firestore();
  const root = ['workspaces', 'ntk-invoice-studio'];
  return runTransaction(db, async tx => {
    await tx.get(doc(db, ...root));
    tx.set(doc(db, ...root), { initialized: true, createdAt: serverTimestamp(), createdBy: uid });
    tx.set(doc(db, ...root, 'governance', 'registry'), { initialSuperAdminUid: uid, superAdminUids: [uid], superAdminCount: 1, lastGovernedUid: uid });
    tx.set(doc(db, ...root, 'members', uid), { uid, role: 'super_admin', status: 'active' });
  });
}
console.log('Checking first Google bootstrap.');
await env.clearFirestore();
await assertSucceeds(bootstrap('first-google@example.com'));
console.log('First Google bootstrap accepted.');
await assertFails(bootstrap('later-google@example.com', 'compile-later'));
await env.clearFirestore();
await assertSucceeds(bootstrap('another-first-google@example.com'));
await env.cleanup();
console.log('Personal Edition rules compiled; first Google user accepted, repeat ownership claim denied.');
