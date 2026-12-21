"""Generate a scoped POI receipt patch without accessing any device.

For device-resident scripts use awk -f patch.awk original > staged inside
a private directory, check exit status, then awk -v reverse=1 -f patch.awk
staged > recovered and compare recovered byte for byte with original. Never
stream scripts, auth or config to the host. The direct Python mode is for
offline, credential-free source and fixtures only.
"""
import argparse
import json
from pathlib import Path

REFERENCE = Path(__file__).resolve().parents[1] / "agent.sh"


def rules(reference):
    def block(start, stop):
        assert reference.count(start) == 1 and reference.count(stop) == 1
        i = reference.index(start)
        return reference[i:reference.index(stop, i) + len(stop)]

    helper = block("# POI receipt v1.", "execute_scan_task() {")
    before = '    TELEPORT_VALUE="$TASK_LAT,$TASK_LNG,$REFRESH_TOKEN"'
    diag = '  DIAG_QUERY="$DIAG_QUERY$RECOVERY_QUERY"'
    result = [
        ("execute_scan_task() {", helper),
        ('  TASK_CITY="$4"', '  TASK_CITY="$4"\n  TASK_POI_HEX="${5:-}"'),
        (before, block(before, '      prepare_poi_target || TASK_POI_HEX=""\n    fi')),
        (diag, block(diag, '    POI_QUERY="$(poi_receipt_query)" || POI_QUERY=""\n  fi')),
        (' 1 "$DIAG_QUERY"; then', ' 1 "$DIAG_QUERY$POI_QUERY"; then'),
        ('/api/agent/v2/task"', '/api/agent/v2/task?poi_receipt=1"'),
        ('"${13}" "${14}"', '"${13}" "${14}" "${15:-}"'),
    ]
    for _, replacement in result:
        if reference.count(replacement) != 1:
            raise ValueError("canonical patch drift")
    return result


def prepare(source, reference):
    if (b"\r" in source or not source.endswith(b"\n") or
            b"poi_receipt" in source or source.count(b'game_process_identity() {') != 1 or
            source.count(b'empty_recovery_query() {') != 1 or
            source.count(b'"$TASK_TARGET_ID" -le 99999999') != 1):
        raise ValueError("unexpected scoped source")
    candidate = source
    changes = rules(reference)
    for old, new in changes:
        if candidate.count(old.encode()) != 1:
            raise ValueError("missing or ambiguous patch anchor")
        candidate = candidate.replace(old.encode(), new.encode())
    restored = candidate
    for old, new in reversed(changes):
        if restored.count(new.encode()) != 1:
            raise ValueError("ambiguous reversal")
        restored = restored.replace(new.encode(), old.encode())
    if restored != source:
        raise ValueError("unscoped modification")
    return candidate


def awk_script(reference):
    # Literal index/substr preserve local wrappers and never interpret a
    # replacement as an awk regex or replacement template.
    changes = rules(reference)
    lines = ["BEGIN {"]
    for i, (old, new) in enumerate(changes, 1):
        lines.append(f"  old[{i}] = {json.dumps(old)}")
        for j, part in enumerate(new.split("\n"), 1):
            lines.append(f"  part[{i},{j}] = {json.dumps(part)}")
        lines.append(f"  size[{i}] = {j}")
    lines.append(f"  n = {len(changes)}")
    lines.append(r'''}
index($0, "\r") || (!reverse && index($0, "poi_receipt")) { bad = 1; exit 20 }
$0 == "game_process_identity() {" { ident++ }
$0 == "empty_recovery_query() {" { recovery++ }
index($0, "\"$TASK_TARGET_ID\" -le 99999999") { token++ }
{
  for (i=1; i<=n; i++) {
    key = reverse ? part[i,1] : old[i]
    at = index($0, key)
    if (!at) continue
    if (++seen[i] != 1 || index(substr($0,at+length(key)),key)) { bad=1; exit 21 }
    left = substr($0,1,at-1)
    right = substr($0,at+length(key))
    if (reverse) {
      if (size[i]>1 && right!="") { bad=1; exit 22 }
      for (j=2; j<=size[i]; j++) {
        if ((getline) != 1 || $0 != part[i,j]) { bad=1; exit 23 }
      }
      print left old[i] right
    } else {
      printf "%s", left
      for (j=1; j<size[i]; j++) print part[i,j]
      print part[i,size[i]] right
    }
    next
  }
  print
}
END {
  if (bad || ident!=1 || recovery!=1 || token!=1) exit 24
  for (i=1; i<=n; i++) if (seen[i]!=1) exit 25
}
''')
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--awk-output", type=Path)
    args = parser.parse_args()
    reference = REFERENCE.read_text("utf8")
    if args.awk_output and not (args.source or args.output):
        with args.awk_output.open("x", encoding="ascii", newline="\n") as output:
            output.write(awk_script(reference))
    elif args.source and args.output and not args.awk_output:
        patched = prepare(args.source.read_bytes(), reference)
        with args.output.open("xb") as output:
            output.write(patched)
    else:
        parser.error("specify --source and --output, or only --awk-output")


if __name__ == "__main__":
    main()
