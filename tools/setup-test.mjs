/** Synthetic emulator fixture only. Never replaces a supplied machine config. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const path = resolve(root, 'firebase-config.js');
if (!existsSync(path)) writeFileSync(path, "export const firebaseConfig={apiKey:'audit-synthetic-public-key',authDomain:'demo-ntk-studio.firebaseapp.com',projectId:'demo-ntk-studio',appId:'1:123:web:audit'};\n");
const config = readFileSync(path, 'utf8');
if (!/projectId:\s*['"]demo-ntk-studio['"]/.test(config)) throw new Error('Emulator validation requires demo-ntk-studio configuration; existing config was preserved.');
console.log('Synthetic demo-only configuration prepared for localhost validation.');
