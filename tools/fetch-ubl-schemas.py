"""Download the official UBL 2.1 XSD dependency closure for offline test validation."""
from pathlib import Path
from urllib.request import urlopen
from urllib.parse import urljoin, urlparse
from lxml import etree

BASE = 'https://docs.oasis-open.org/ubl/os-UBL-2.1/xsd/'
DEST = Path(__file__).resolve().parent.parent / 'tests/fixtures/ubl-schema/xsd'
seen = set()

def fetch(url):
    if url in seen:
        return
    if not url.startswith(BASE):
        raise ValueError('Unexpected schema host: ' + url)
    seen.add(url)
    path = DEST / url[len(BASE):]
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        path.write_bytes(urlopen(url, timeout=60).read())
    doc = etree.parse(str(path), etree.XMLParser(resolve_entities=False, no_network=True))
    for location in doc.xpath('//@schemaLocation'):
        fetch(urljoin(url, location))

for root in ['Invoice', 'CreditNote', 'DebitNote', 'Quotation', 'Order', 'DespatchAdvice', 'ApplicationResponse']:
    fetch(BASE + 'maindoc/UBL-' + root + '-2.1.xsd')
print('Official schemas downloaded:', len(seen))
