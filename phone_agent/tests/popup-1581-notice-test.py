"""The opt-in notice fallback requires exact art, title and separate close X."""
import pathlib, re, struct, subprocess, sys

root=pathlib.Path(__file__).resolve().parents[1]
source=(root/'popup-templates-1581.h').read_text(encoding='utf-8')
groups={name:[tuple(map(int,p)) for p in re.findall(r'\{(\d+),(\d+),(\d+),(\d+),(\d+)\}',body)]
        for name,body in re.findall(r'PopupSample (p1581_\w+)\[\]=\{(.*?)\};',source)}
assert [len(groups['p1581_'+k]) for k in ('frame','text','button')]==[64,192,96]
assert '"announcement",1080,1920,105,1815' in source
assert all(755<=y<935 for x,y,*rgb in groups['p1581_text'])
assert all(65<=x<145 and 1775<=y<1855 for x,y,*rgb in groups['p1581_button'])
assert source.count('{"announcement"')==1
binary=(root/'bin/popup-probe-1581-notice').read_bytes()
for name,points in groups.items():
    assert b''.join(struct.pack('<5i',*p) for p in points) in binary, 'stale packaged notice: '+name

def fixture(excluded=(),corrupt=None,height=1920):
    data=bytearray(1080*height*4)
    for name,points in groups.items():
        if name in excluded:continue
        for x,y,r,g,b in points:
            k=(y*1080+x)*4;data[k:k+4]=bytes((r,g,b,255))
    if corrupt:
        x,y,r,g,b=groups[corrupt][0];k=(y*1080+x)*4
        data[k]=(r+25) if r<=230 else r-25
    return struct.pack('<4I',1080,height,1,0)+data

def check(data,expected):
    r=subprocess.run([sys.argv[1],'-'],input=data,capture_output=True,timeout=15,check=True)
    assert r.stdout.decode().strip()==expected, r.stdout

positive=fixture();check(positive,'announcement 105 1815')
check(fixture(tuple(groups)),'unknown')
for name in groups:
    check(fixture((name,)),'unknown')
    check(fixture(corrupt=name),'unknown')
check(fixture(height=2160),'unknown')
check(positive[:-1],'unknown');check(positive+b'x','unknown');check(b'','unknown')
if len(sys.argv)>2:
    for filename in sys.argv[2:]:
        expected='announcement 105 1815' if 'postupdate-screen' in filename else 'unknown'
        check(pathlib.Path(filename).read_bytes(),expected)
print('158.1 notice: exact fixture, independent anchors, corruption, dimensions and malformed input passed')
