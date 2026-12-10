import importlib.util
import pathlib
import unittest
from unittest.mock import patch
import io
import os

spec = importlib.util.spec_from_file_location('drain', pathlib.Path(__file__).with_name('expired-backup-drain.py'))
drain = importlib.util.module_from_spec(spec)
spec.loader.exec_module(drain)


class Tests(unittest.TestCase):
    def runner(self, responses, cap=150):
        clock = [1800000000.0]
        calls, output = [], []
        def fetch(method):
            calls.append(method)
            if method == 'GET':
                return 200, {}
            response = responses.pop(0)
            if isinstance(response, Exception):
                raise response
            if response[0] == 200:
                response[1].setdefault('runAt', int(clock[0] * 1000))
            clock[0] += 0.1
            return response
        def sleep(seconds):
            clock[0] += seconds
        result = drain.run(fetch, cap, lambda: clock[0], sleep, output.append)
        return result, calls, output

    def receipt(self, n=3000, more=True, **extra):
        return 200, dict(active=True, busy=False, deleted=n, hasMore=more, maxRows=3000, **extra)

    def test_serial_success_and_exact_total(self):
        result, calls, _ = self.runner([self.receipt(), self.receipt(17, False)])
        self.assertTrue(result['done'])
        self.assertEqual(result['confirmedDeleted'], 3017)
        self.assertEqual(calls, ['GET', 'POST', 'POST'])

    def test_pilot_cap_reports_partial(self):
        result, calls, _ = self.runner([self.receipt()], 1)
        self.assertFalse(result['done'])
        self.assertEqual(len(calls), 2)

    def test_busy_wait_does_not_count_deletion(self):
        result, _, _ = self.runner([(409, {'active': True, 'busy': True}), self.receipt(1, False)])
        self.assertEqual(result['confirmedDeleted'], 1)

    def test_auth_server_errors_transport_and_invalid_receipts_stop(self):
        for response in [(401, {}), (403, {}), (503, {}), (409, {'active': False}),
                         OSError('PRIVATE_TOKEN'), self.receipt(0), self.receipt(3001),
                         self.receipt(runAt=1)]:
            with self.subTest(response=type(response).__name__), self.assertRaises(drain.StopDrain):
                self.runner([response])

    def test_invalid_cap_makes_no_requests(self):
        for cap in [0, 151, True]:
            with self.assertRaises(drain.StopDrain):
                drain.run(lambda _: self.fail('unexpected request'), cap)

    def test_public_probe_never_sends_credential(self):
        class Reply:
            status = 401
            headers = {'Content-Type': 'application/json'}
            def __enter__(self): return self
            def __exit__(self, *args): pass
        calls = []
        self_test = self
        class Opener:
            def open(self, request, timeout):
                calls.append(request)
                self_test.assertEqual(request.full_url, drain.URL)
                self_test.assertFalse(request.has_header('Authorization'))
                self_test.assertEqual(request.get_method(), 'GET')
                return Reply()
        with patch.dict(os.environ, {'MAINTENANCE_TOKEN': 'PRIVATE_TEST_VALUE'}), \
             patch.object(drain.urllib.request, 'build_opener', return_value=Opener()), \
             patch('sys.stdout', new_callable=io.StringIO) as out:
            drain.public_probe()
        self.assertEqual(len(calls), 2)
        self.assertNotIn('PRIVATE_TEST_VALUE', out.getvalue())


if __name__ == '__main__':
    unittest.main()
