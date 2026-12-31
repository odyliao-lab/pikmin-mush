"""Keep the 159.5 Libra Retry variant narrow; private captures stay outside Git."""
import pathlib
import hashlib
import json
import re
import struct

root = pathlib.Path(__file__).resolve().parents[1]
source = (root / 'popup-templates.h').read_text(encoding='utf-8')
groups = {
    name: [tuple(map(int, point)) for point in re.findall(
        r'\{(\d+),(\d+),(\d+),(\d+),(\d+)\}', body)]
    for name, body in re.findall(r'PopupSample (p\d+_\w+)\[\]=\{(.*?)\};', source, re.S)
}
assert '{"network",1440,3120,720,1813,p53_frame,p53_text,p53_button,64,192,128}' in source
assert 't->text == p53_text' in (root / 'popup-probe.c').read_text()
assert '{"driving",1440,3120,720,1716,p54_frame,p54_text,p54_button,48,160,128}' in source
assert 't->text == p54_text' in (root / 'popup-probe.c').read_text()
assert [len(groups['p54_' + part]) for part in ('frame', 'text', 'button')] == [48, 160, 128]
for part, count, changed in [('frame', 64, 0), ('text', 192, 5), ('button', 128, 2)]:
    old, new = groups['p23_' + part], groups['p53_' + part]
    assert len(old) == len(new) == count
    assert [p[:2] for p in old] == [p[:2] for p in new]
    assert sum(a != b for a, b in zip(old, new)) == changed
for filename, machine in [('popup-probe', 183), ('popup-probe-x86_64', 62)]:
    binary = (root / 'bin' / filename).read_bytes()
    assert binary[:6] == b'\x7fELF\x02\x01'
    assert struct.unpack_from('<H', binary, 18)[0] == machine
    for prefix in ('p53', 'p54'):
        for part in ('frame', 'text', 'button'):
            assert b''.join(struct.pack('<5i', *p) for p in groups[prefix + '_' + part]) in binary
print('Libra network: seven calibrated glyph pixels; full groups and both ABI artifacts verified')
manifest = json.loads((root / 'scoped-libra-popup.json').read_text())
assert manifest['added_templates'] == ['p53', 'p54']
assert manifest['preserved_base_groups'] == 111
for filename, expected_sha in manifest['artifacts'].items():
    binary = (root / 'bin' / filename).read_bytes()
    assert hashlib.sha256(binary).hexdigest() == expected_sha
    expected_machine = 62 if filename.endswith('x86_64') else 183
    assert struct.unpack_from('<H', binary, 18)[0] == expected_machine
    for prefix in ('p53', 'p54'):
        for part in ('frame', 'text', 'button'):
            assert b''.join(struct.pack('<5i', *p) for p in groups[prefix + '_' + part]) in binary
print('Pinned scoped Libra artifacts match manifest and both new calibrations')
