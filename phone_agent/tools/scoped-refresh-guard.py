"""Port the merged timeout guard to a verified, private scoped Agent 2.2.18."""
import argparse
import hashlib
from pathlib import Path

VERSION = b'AGENT_VERSION="${AGENT_VERSION:-2.2.18}"'
START = b'  if [ "$MAP_REFRESH_EXPERIMENT" = "1" ] && [ "$REFRESH_OK" -eq 0 ] &&\n'
OLD = b'     { [ "${VISUAL_RECOVERY_ENABLED:-0}" != "1" ] || [ "$REFRESH_FAILURE_STREAK" -ge 3 ]; }; then\n'
NEW = b'     [ "$NEW_ROWS" -eq 0 ] && [ "$REFRESH_FAILURE_STREAK" -ge 3 ]; then\n'
END = b'    REFRESH_FAILURE_STREAK=0\n    echo "[scan] direct refresh unavailable; using cold restart fallback"\n'


def prepare(original, expected_sha256, reference):
    if hashlib.sha256(original).hexdigest() != expected_sha256:
        raise ValueError("scoped Agent differs from the verified device hash")
    if original.count(VERSION) != 1 or b'\r' in original:
        raise ValueError("unexpected scoped version or line endings")
    if reference.count(START + NEW + END) != 1:
        raise ValueError("merged reference has a different timeout guard")
    if original.count(START + OLD + END) != 1 or START + NEW + END in original:
        raise ValueError("expected exactly one legacy timeout guard")
    return original.replace(START + OLD + END, START + NEW + END, 1)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--expected-sha256', required=True)
    args = parser.parse_args()
    agent = Path(__file__).resolve().parents[1] / 'agent.sh'
    candidate = prepare(args.source.read_bytes(), args.expected_sha256,
                        agent.read_bytes().replace(b'\r\n', b'\n'))
    with args.output.open('xb') as stream:
        stream.write(candidate)
    print(hashlib.sha256(candidate).hexdigest())
