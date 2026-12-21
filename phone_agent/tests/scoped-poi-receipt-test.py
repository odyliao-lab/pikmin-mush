"""Offline forward/reverse and fail-closed source/awk parity checks."""
import importlib.util
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("port", ROOT / "tools/scoped-poi-receipt.py")
port = importlib.util.module_from_spec(spec)
spec.loader.exec_module(port)
REF = (ROOT / "agent.sh").read_text("utf8")
ORIGINAL = REF
for old, new in reversed(port.rules(REF)):
    ORIGINAL = ORIGINAL.replace(new, old)
ORIGINAL = ORIGINAL.encode()
AWK = shutil.which("awk") or "C:/Program Files/Git/usr/bin/awk.exe"


class ScopedReceiptTest(unittest.TestCase):
    def test_patch(self):
        self.assertEqual(port.prepare(ORIGINAL, REF), REF.encode())
        # Scoped differences must survive unchanged, including task auth wrapper.
        customized = ORIGINAL.replace(b"auth_curl ", b"device_auth ").replace(
            b"upload_new() {", b"upload_new() {\n  # local uploader") + b"# guard: keep\n"
        self.assertEqual(port.prepare(customized, REF),
                         REF.encode().replace(b"auth_curl ", b"device_auth ").replace(
                             b"upload_new() {", b"upload_new() {\n  # local uploader") + b"# guard: keep\n")

    def test_reject(self):
        for fixture in (REF.encode(), ORIGINAL.replace(b"execute_scan_task() {", b""),
                        ORIGINAL + b'  TASK_CITY="$4"\n', ORIGINAL.replace(
                            b"game_process_identity() {", b"other() {"), ORIGINAL.rstrip()):
            with self.assertRaises(ValueError):
                port.prepare(fixture, REF)

    def test_awk(self):
        with tempfile.TemporaryDirectory() as tmp:
            script = Path(tmp) / "patch.awk"
            script.write_bytes(port.awk_script(REF).encode("ascii"))

            def awk(source, reverse=0, valid=True):
                proc = subprocess.run([AWK, "-v", "reverse=" + str(reverse), "-f", str(script)],
                                      input=source, stdout=subprocess.PIPE, check=False)
                self.assertEqual(proc.returncode == 0, valid)
                return proc.stdout

            source = ORIGINAL.replace(b"auth_curl ", b"device_auth ") + b"# local guard\n"
            candidate = awk(source)
            self.assertEqual(candidate, port.prepare(source, REF))
            self.assertEqual(awk(candidate, reverse=1), source)
            awk(candidate, valid=False)
            awk(candidate.replace(b"poi_receipt_query() {", b"other() {"), reverse=1, valid=False)
            awk(source + b'  TASK_CITY="$4"\n', valid=False)
            awk(source.replace(b"game_process_identity() {", b"other() {"), valid=False)


if __name__ == "__main__":
    unittest.main()
