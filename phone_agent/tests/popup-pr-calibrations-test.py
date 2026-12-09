"""Keep imported PR samples exact and exclude the unaccepted dashboard."""
import hashlib
import json
import pathlib
import re

root = pathlib.Path(__file__).resolve().parents[1]
source = (root / 'popup-templates.h').read_text(encoding='utf-8')
groups = dict(re.findall(r'PopupSample (p\d+_\w+)\[\]=\{(.*?)\};', source, re.S))
expected = json.loads((root / 'tests/popup-pr-calibrations.json').read_text())
for prefix, record in expected.items():
    arrays = [groups[prefix+'_'+part] for part in ('frame', 'text', 'button')]
    assert [len(re.findall(r'\{\d+,\d+,\d+,\d+,\d+\}', a)) for a in arrays] == record['samples']
    digest = hashlib.sha256(''.join(re.sub(r'\s+', '', a) for a in arrays).encode()).hexdigest()
    assert digest == record['sha256'], prefix
    assert record['kind'] != 'dashboard'
    assert re.search(r'\{"'+record['kind']+'",'+str(record['width'])+','+str(record['height'])+ r',\d+,\d+,'+prefix+'_frame,', source)
assert {r['pr'] for r in expected.values()} == {234, 244, 245, 264}
assert len(expected) == 10
assert 'Libra 159.0 dashboard labels' not in source
print('10 imported notice variants preserve source samples; staged dashboard excluded')
