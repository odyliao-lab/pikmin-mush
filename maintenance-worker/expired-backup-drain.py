"""One finite, serial operator drain; no scheduler and no credential output."""
import json
import os
import sys
import time
import urllib.error
import urllib.request

URL = 'https://mush.odyliao.cc/api/controller/retention-backups/gc'


def public_probe():
    # No bearer credential is read or sent. Distinguish edge transport blocking
    # from the application's expected unauthenticated 401 response.
    for label, headers in [('stdlib', {}), ('application', {'User-Agent': 'PikminMaintenance/1.0'})]:
        request = urllib.request.Request(URL, headers=headers)
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *args):
                return None
        try:
            reply = urllib.request.build_opener(NoRedirect()).open(request, timeout=30)
        except urllib.error.HTTPError as error:
            reply = error
        with reply:
            media = reply.headers.get('Content-Type', '').split(';')[0]
            print(json.dumps({'event': 'public_transport_probe', 'client': label,
                              'http': reply.status, 'json': media == 'application/json'}))


class StopDrain(Exception):
    def __init__(self, stage, status=None):
        self.stage, self.status = stage, status


def run(fetch, max_batches=150, clock=time.time, sleep=time.sleep, emit=print):
    if type(max_batches) is not int or not 1 <= max_batches <= 150:
        raise StopDrain('invalid_batch_cap')
    began, deleted, batches, busy = clock(), 0, 0, 0
    last_run = 0
    status, _ = fetch('GET')
    if status != 200:
        raise StopDrain('preflight_http', status)
    while batches < max_batches and clock() - began < 2400:
        started = clock()
        try:
            status, receipt = fetch('POST')
        except Exception:
            # The server may already have committed some work. Stop instead of
            # blindly retrying a request whose deletion receipt was lost.
            emit(json.dumps({'event': 'backup_drain_stopped', 'stage': 'transport',
                             'confirmedDeleted': deleted, 'confirmedBatches': batches}))
            raise StopDrain('transport') from None
        if status == 409 and receipt.get('active') is True and receipt.get('busy') is True:
            busy += 1
            if busy > 80:
                raise StopDrain('owner_wait_limit')
            sleep(15)
            continue
        if status != 200:
            emit(json.dumps({'event': 'backup_drain_stopped', 'stage': 'http', 'http': status,
                             'confirmedDeleted': deleted, 'confirmedBatches': batches}))
            raise StopDrain('http', status)
        now, run_at, n = clock(), receipt.get('runAt'), receipt.get('deleted')
        valid = (receipt.get('active') is True and receipt.get('busy') is False
                 and type(receipt.get('hasMore')) is bool and receipt.get('maxRows') == 3000
                 and type(n) is int and 0 <= n <= 3000
                 and type(run_at) is int and run_at > last_run
                 and started * 1000 - 10000 <= run_at <= now * 1000 + 10000
                 and now - started <= 65)
        if not valid:
            raise StopDrain('invalid_receipt')
        deleted += n
        batches += 1
        last_run = run_at
        emit(json.dumps({'event': 'backup_drain_batch', 'runAt': run_at, 'deleted': n,
                         'confirmedDeleted': deleted, 'confirmedBatches': batches,
                         'hasMore': receipt['hasMore'], 'seconds': round(now-started, 3)}))
        if not receipt['hasMore']:
            return {'event': 'backup_drain_finished', 'done': True, 'confirmedDeleted': deleted,
                    'confirmedBatches': batches, 'seconds': round(clock()-began, 3)}
        if n == 0:
            raise StopDrain('no_progress')
        # Start gently; slow further if the DB consumes the issuance budget.
        sleep(10 if now-started >= 8 else 2)
    return {'event': 'backup_drain_limit', 'done': False, 'confirmedDeleted': deleted,
            'confirmedBatches': batches, 'seconds': round(clock()-began, 3)}


def main():
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            return None
    token = os.environ.get('MAINTENANCE_TOKEN', '')
    if len(token) < 32:
        raise StopDrain('credential_unavailable')
    opener = urllib.request.build_opener(NoRedirect())

    def fetch(method):
        request = urllib.request.Request(URL, method=method,
            data=b'{"action":"collect_expired_backups"}' if method == 'POST' else None,
            headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'})
        try:
            reply = opener.open(request, timeout=60)
        except urllib.error.HTTPError as error:
            reply = error
        with reply:
            status = reply.status
            try:
                body = reply.read(32769)
                value = json.loads(body) if len(body) <= 32768 else {}
            except (ValueError, OSError):
                value = {}
            return status, value if isinstance(value, dict) else {}
    try:
        cap = int(os.environ.get('DRAIN_MAX_BATCHES', '150'))
    except ValueError:
        raise StopDrain('invalid_batch_cap') from None
    print(json.dumps(run(fetch, max_batches=cap)))


if __name__ == '__main__':
    try:
        if sys.argv[1:] == ['--public-probe']:
            public_probe()
        else:
            main()
    except StopDrain as error:
        print(json.dumps({'event': 'backup_drain_error', 'stage': error.stage, 'http': error.status}))
        raise SystemExit(1) from None
    except Exception:
        print(json.dumps({'event': 'backup_drain_error', 'stage': 'unconfirmed_request'}))
        raise SystemExit(1) from None
