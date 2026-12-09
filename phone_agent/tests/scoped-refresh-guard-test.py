"""Exercise the on-device shell condition and the offline port's refusal paths."""
import hashlib
import importlib.util
from pathlib import Path
import shutil
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('port', ROOT / 'tools/scoped-refresh-guard.py')
port = importlib.util.module_from_spec(spec)
spec.loader.exec_module(port)
REFERENCE = (ROOT / 'agent.sh').read_bytes().replace(b'\r\n', b'\n')
SOURCE = port.VERSION + b'\nLOCAL_POLICY=preserve\n' + port.START + port.OLD + port.END + b'  fi\n'
SHA = hashlib.sha256(SOURCE).hexdigest()


class ScopedRefreshGuard(unittest.TestCase):
    def test_only_guard_changes(self):
        got = port.prepare(SOURCE, SHA, REFERENCE)
        self.assertEqual(got, SOURCE.replace(port.OLD, port.NEW))

    def test_refuses_drift_or_reapplication(self):
        for source in (SOURCE * 2, SOURCE.replace(port.OLD, port.NEW),
                       SOURCE.replace(b'2.2.18', b'2.2.17'), SOURCE.replace(b'\n', b'\r\n'),
                       SOURCE.replace(b'-ge 3', b'-ge 5')):
            with self.subTest(source=source), self.assertRaises(ValueError):
                port.prepare(source, hashlib.sha256(source).hexdigest(), REFERENCE)
        with self.assertRaises(ValueError):
            port.prepare(SOURCE, '0'*64, REFERENCE)
        with self.assertRaises(ValueError):
            port.prepare(SOURCE, SHA, REFERENCE.replace(port.NEW, port.OLD))

    def test_timeout_truth_table(self):
        sh = shutil.which('sh') or str(Path('C:/Program Files/Git/bin/sh.exe'))
        candidate = port.prepare(SOURCE, SHA, REFERENCE)
        guard = candidate[candidate.index(port.START):candidate.index(port.END)]
        program = ('MAP_REFRESH_EXPERIMENT=$1; REFRESH_OK=$2; NEW_ROWS=$3; '
                   'REFRESH_FAILURE_STREAK=$4; VISUAL_RECOVERY_ENABLED=$5\n'
                   + guard.decode() + 'exit 0\nfi\nexit 1\n')
        for visual in ('0', '1'):
            for inputs, expected in [(('1','0','0','1'),1), (('1','0','0','2'),1),
                                     (('1','0','0','3'),0), (('1','0','1','3'),1),
                                     (('1','1','0','3'),1), (('0','0','0','3'),1)]:
                with self.subTest(inputs=inputs,visual=visual):
                    self.assertEqual(subprocess.run([sh,'-c',program,'test',*inputs,visual]).returncode, expected)


if __name__ == '__main__':
    unittest.main()
