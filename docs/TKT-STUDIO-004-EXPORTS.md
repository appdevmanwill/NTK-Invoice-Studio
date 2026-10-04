> HISTORICAL REFERENCE — retained for provenance. Current release authority is docs/DEPLOYMENT.md and the 004A handoff. Do not execute older owner-bootstrap, attestation, billing or deployment commands from this document.

# Local export adapters and dependency provenance

All adapters use `canonicalDocument`: issued content/customer/business/totals are frozen, live balance is separately derived, and local artwork is attached on the device. CSV formula prefixes are neutralized; XML/HTML/Markdown data is escaped. File names are bounded and sanitized. Download All records document identity/version/time and hashes every representation.

| Format | Implementation | Verification |
|---|---|---|
| PDF | pdf-lib + local HTML canvas, paginated raster | PDF parser/page count, visible PNG source inspection |
| PNG/JPG | html-to-image/browser canvas | file signatures plus non-blank pixel assertion |
| DOCX | native document/table via docx | ZIP/word XML inspection and actual guest download |
| XLSX | ExcelJS workbook | parsed workbook, exact decimal string cells |
| ODS/ODT | native ODF ZIP, uncompressed first mimetype, content + manifest | ZIP/mimetype/content XML checks |
| CSV/MD/TXT | escaped canonical tabular/content representation | text content checks |
| HTML | standalone escaped document markup | template rendering checks |
| JSON | canonical model | parse/identity checks |
| XML | generic CommercialDocument | escaped text checks |
| UBL | document-specific UBL 2.1 | nine official XSD validations, retained schemas |
| ZIP | JSZip, selected representations and SHA-256 manifest | exhaustive per-file hash and distinct bulk paths |

These are practical document representations, with simpler office styling. There is no claim of pixel-identical layout across office applications or tax-profile certification. PDF text is rasterized rather than selectable.

| Pinned dependency | License | Purpose / upstream |
|---|---|---|
| pdf-lib 1.17.1 | MIT | PDF generation, https://pdf-lib.js.org/ |
| docx 9.5.1 | MIT | Word documents, https://docx.js.org/ |
| exceljs 4.4.0 | MIT | XLSX, https://github.com/exceljs/exceljs |
| jszip 3.10.1 | MIT OR GPL-3.0-or-later (MIT chosen) | ZIP, https://stuk.github.io/jszip/ |
| html-to-image 1.11.13 | MIT | browser canvas raster, https://github.com/bubkoo/html-to-image |
| qrcode 1.5.4 | MIT | local QR, https://github.com/soldair/node-qrcode |
| esbuild 0.25.10 | MIT | development bundling only, https://esbuild.github.io/ |

Exact lockfile versions and upstream license texts are included. `vendor/exports/NOTICE.txt` identifies bundle provenance; no new runtime package installer or server dependency is required. UBL test fixtures preserve OASIS copyright/license headers from https://docs.oasis-open.org/ubl/os-UBL-2.1/xsd/.

The lockfile also pins security overrides for tar 7.5.21, uuid 11.1.1 and @grpc/grpc-js 1.13.6. These respectively repair development archive handling, bundled UUID support, and Node Firestore test transport. Export bundles were rebuilt after the UUID change. See the security review for remaining development CLI advisories.
