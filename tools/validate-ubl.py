"""Validate generated export evidence against the included official UBL XSDs.
Requires lxml (available in the Codex bundled Python runtime).
"""
import json
from pathlib import Path
from lxml import etree
root = Path(__file__).resolve().parent.parent
results = []
for path in sorted((root / 'evidence/tkt-studio-004/ubl').glob('*.xml')):
    document = etree.parse(str(path), etree.XMLParser(resolve_entities=False, no_network=True))
    kind = etree.QName(document.getroot()).localname
    schema = etree.XMLSchema(etree.parse(str(root / f'tests/fixtures/ubl-schema/xsd/maindoc/UBL-{kind}-2.1.xsd')))
    passed = schema.validate(document)
    results.append({'file': path.name, 'schema': kind, 'passed': passed, 'errors': str(schema.error_log)})
report = {'tests': len(results), 'passed': sum(r['passed'] for r in results), 'results': results}
(root / 'evidence/tkt-studio-004/ubl-schema-validation.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
print(json.dumps(report, indent=2))
if report['tests'] != 9 or report['passed'] != 9:
    raise SystemExit(1)
