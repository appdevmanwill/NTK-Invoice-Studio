"""Independent stdlib ZIP verifier. Never executes archive content.
Usage: python tools/verify-review.py ARCHIVE [NEW_EMPTY_EXTRACTION_DIRECTORY]
"""
import hashlib, json, pathlib, re, sys, zipfile
archive = pathlib.Path(sys.argv[1]).resolve()
with zipfile.ZipFile(archive) as z:
    names = z.namelist()
    assert len(names) == len(set(names)), 'Duplicate archive entries'
    assert len(names) == len({n.casefold() for n in names}), 'Case collision'
    for name in names:
        p = pathlib.PurePosixPath(name)
        assert not p.is_absolute() and '..' not in p.parts and '\\' not in name and ':' not in name, name
        assert not re.search(r'(^|/)(node_modules|\.git|hosting-output|\.env[^/]*|firebase-config\.js|firebase-app-check\.js|gate-test-[^/]*|owner-compile-[^/]*|personal-compile-[^/]*|\.fix-[^/]*)(/|$)', name), name
    assert z.testzip() is None, 'ZIP CRC failure'
    lines = z.read('REVIEW_MANIFEST.sha256').decode('utf-8').splitlines()
    manifest = {}
    for line in lines:
        sha, name = line.split('  ./', 1)
        assert name not in manifest and re.fullmatch('[0-9a-f]{64}', sha)
        manifest[name] = sha
    assert set(manifest) == set(names) - {'REVIEW_MANIFEST.sha256'}, 'Manifest coverage mismatch'
    for name, sha in manifest.items():
        assert hashlib.sha256(z.read(name)).hexdigest() == sha, name
    if len(sys.argv) > 2:
        target = pathlib.Path(sys.argv[2]).resolve()
        assert not target.exists(), 'Refusing to merge extraction with existing directory'
        target.mkdir(parents=True)
        z.extractall(target)
        for name, sha in manifest.items():
            assert hashlib.sha256((target/name).read_bytes()).hexdigest() == sha, name
    report = dict(archive=archive.name, bytes=archive.stat().st_size, entries=len(names), manifestEntries=len(manifest),
                  sha256=hashlib.sha256(archive.read_bytes()).hexdigest(), crc='PASS', paths='PASS', exclusions='PASS', exhaustiveManifest='PASS', hashes='PASS')
    print(json.dumps(report, indent=2))
