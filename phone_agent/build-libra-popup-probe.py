"""Add only the two new notices to Libra's pinned, verified classifier source."""
import argparse
import hashlib
import pathlib
import re
import subprocess

BASE = '405bda8d5c694458856bd1b07e56cc32b3c13ee1'
BASE_BINARY_SHA = 'b83cce278cd37298e1bbadb08ff649db2f1f1c1cbe2d025d0e95d98baa59d977'
ROOT = pathlib.Path(__file__).resolve().parents[1]


def base_file(name):
    return subprocess.run(['git', '-C', str(ROOT), 'show', BASE + ':phone_agent/' + name],
                          check=True, capture_output=True).stdout


def generate(output):
    assert hashlib.sha256(base_file('bin/popup-probe')).hexdigest() == BASE_BINARY_SHA
    header = base_file('popup-templates.h').decode()
    code = base_file('popup-probe.c').decode()
    current = (ROOT / 'phone_agent/popup-templates.h').read_text(encoding='utf-8')
    additions, entries = [], []
    for prefix in ('p53', 'p54'):
        assert prefix + '_text' not in header
        for part in ('frame', 'text', 'button'):
            match = re.search(r'static const PopupSample ' + prefix + '_' + part
                              + r'\[\]=\{.*?\};', current, re.S)
            assert match
            additions.append(match[0])
        match = re.search(r'\{"\w+",1440,3120,\d+,\d+,' + prefix
                          + r'_frame,.*?\},', current)
        assert match
        entries.append(match[0])
    marker = 'static const PopupTemplate popup_templates[] = {'
    if marker not in header:
        marker = 'static const PopupTemplate popup_templates[]={'
    assert header.count(marker) == 1
    header = header.replace(marker, '\n'.join(additions) + '\n' + marker
                            + '\n' + '\n'.join(entries), 1)
    needle = 't->text == p36_text'
    assert code.count(needle) == 1
    code = code.replace(needle, needle + ' || t->text == p53_text || t->text == p54_text', 1)
    output.mkdir(parents=True, exist_ok=True)
    (output / 'popup-templates.h').write_text(header, encoding='utf-8')
    (output / 'popup-probe.c').write_text(code, encoding='utf-8')
    return output / 'popup-probe.c'


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--ndk', type=pathlib.Path, required=True)
    parser.add_argument('--work', type=pathlib.Path, required=True)
    args = parser.parse_args()
    source = generate(args.work)
    for abi, target in [('arm64-v8a', 'aarch64'), ('x86_64', 'x86_64')]:
        compiler = args.ndk / 'toolchains/llvm/prebuilt/windows-x86_64/bin' / (target + '-linux-android26-clang.cmd')
        name = 'popup-probe-libra' + ('' if abi == 'arm64-v8a' else '-x86_64')
        subprocess.run([str(compiler), '-O2', '-Wall', '-Wextra', '-Werror', str(source),
                        '-o', str(ROOT / 'phone_agent/bin' / name)], check=True)
        print(abi, name)
