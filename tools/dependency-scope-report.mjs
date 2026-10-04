#!/usr/bin/env node
/** Classify each final npm audit node from the exact review lockfile. */
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const audit = JSON.parse(readFileSync(new URL('../evidence/tkt-studio-004a/dependency-audit-final.json', import.meta.url)));
const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url)));
const findings = Object.values(audit.vulnerabilities).map(finding => ({
  name: finding.name,
  severity: finding.severity,
  nodes: finding.nodes.map(path => {
    const entry = lock.packages[path];
    assert.ok(entry, `Audit node missing in lockfile: ${path}`);
    assert.equal(entry.dev, true, `Finding is not exclusively development-only: ${path}`);
    return { path, version: entry.version, developmentOnly: entry.dev === true };
  }),
  advisories: finding.via.filter(v => typeof v === 'object').map(v => ({ title: v.title, url: v.url, range: v.range }))
}));
const report = { generatedAt: new Date().toISOString(), source: 'exact package-lock.json and dependency-audit-final.json', metadata: audit.metadata.vulnerabilities, findings };
writeFileSync(new URL('../evidence/tkt-studio-004a/dependency-scope.json', import.meta.url), JSON.stringify(report, null, 2) + '\n');
console.log(`${findings.length} affected package nodes; every affected lock node is development-only.`);
