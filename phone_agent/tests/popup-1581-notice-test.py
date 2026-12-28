"""Scoped fallback profiles require three independent, calibrated screen anchors."""
import pathlib,re,struct,subprocess,sys,tempfile,os,atexit
root=pathlib.Path(__file__).resolve().parents[1]
source=(root/'popup-templates-1581.h').read_text(encoding='utf-8')
groups={name:[tuple(map(int,p)) for p in re.findall(r'\{(\d+),(\d+),(\d+),(\d+),(\d+)\}',body)] for name,body in re.findall(r'PopupSample (p\d+_\w+)\[\]=\{(.*?)\};',source,re.S)}
templates=[(int(w),int(h),int(x),int(y),q,kind) for kind,w,h,x,y,q in re.findall(r'\{"(announcement|dashboard)",(\d+),(\d+),(\d+),(\d+),(p\d+)_frame,',source)]
assert {(kind,w,h,x,y) for w,h,x,y,q,kind in templates}=={
    ('announcement',1080,1920,105,1815),('announcement',1080,2160,105,1923),
    ('announcement',1080,2400,105,2165),('dashboard',1080,2160,540,1922),
    ('dashboard',1080,2400,540,2165),
}
binary=(root/'bin/popup-probe-1581-notice').read_bytes()
assert binary[:6]==b'\x7fELF\x02\x01' and struct.unpack_from('<H',binary,18)[0]==183
assert {q for w,h,x,y,q,kind in templates if kind=='announcement' and h==2400}=={'p15812400','p15952400'}
for name,points in groups.items():assert b''.join(struct.pack('<5i',*p) for p in points) in binary,'stale package: '+name

def fixture(t,excluded=(),corrupt=None,other_height=None):
 w,h,x,y,q,kind=t;hh=other_height or h;data=bytearray(w*hh*4)
 for role in ('frame','text','button'):
  if role in excluded:continue
  for px,py,r,g,b in groups[q+'_'+role]:
   k=(py*w+px)*4;data[k:k+4]=bytes((r,g,b,255))
 if corrupt:
  px,py,r,g,b=groups[q+'_'+corrupt][0];k=(py*w+px)*4;data[k]=r+25 if r<=230 else r-25
 return struct.pack('<4I',w,hh,1,0)+data

fd,fixture_name=tempfile.mkstemp(prefix='popup1581-fixture-',suffix='.raw');os.close(fd)
fixture_path=pathlib.Path(fixture_name)
atexit.register(lambda:fixture_path.unlink(missing_ok=True))

def check(data,expected):
 # Android popup_state invokes a file; this also avoids Windows CRT text stdin.
 fixture_path.write_bytes(data)
 r=subprocess.run([sys.argv[1],str(fixture_path)],capture_output=True,timeout=15,check=True)
 assert r.stdout.decode().strip()==expected,r.stdout

for t in templates:
 w,h,x,y,q,kind=t
 counts=[64,192,96] if kind=='announcement' else [72,96,72]
 assert [len(groups[q+'_'+k]) for k in ('frame','text','button')]==counts
 assert all(x-40<=px<x+40 and y-40<=py<y+40 for px,py,*_ in groups[q+'_button'])
 assert all(h*.3<py<h*.61 for px,py,*_ in groups[q+'_text'])
 if kind=='dashboard':
  shift=26 if h==2400 else 0
  assert all(435<=px<=943 and 91+shift<=py<=152+shift for px,py,*_ in groups[q+'_frame'])
  assert all(92<=px<=697 and 1139+shift<=py<=1255+shift for px,py,*_ in groups[q+'_text'])
 positive=fixture(t);check(positive,f'{kind} {x} {y}')
 check(fixture(t,('frame','text','button')),'unknown')
 for role in ('frame','text','button'):
  check(fixture(t,(role,)),'unknown');check(fixture(t,corrupt=role),'unknown')
 check(fixture(t,other_height=2600),'unknown')
 check(positive[:-1],'unknown');check(positive+b'x','unknown')
check(b'','unknown')
# Reject partial notices and other calls to action, even with a valid close X.
new=next(t for t in templates if t[4]=='p15952400')
for box in [(490,650,590,710),(120,1248,515,1299),(120,1335,690,1440),
            (403,1516,679,1562),(65,2125,145,2205)]:
 data=bytearray(fixture(new))
 x0,y0,x1,y1=box
 for row in range(y0,y1):
  start=16+(row*1080+x0)*4
  data[start:start+(x1-x0)*4]=bytes([180,180,180,255])*(x1-x0)
 check(data,'unknown')
# A different height with the same visible anchors must not match.
check(fixture(new,other_height=2160)[:16+1080*2160*4],'unknown')
for argument in sys.argv[2:]:
 role,filename=argument.split('=',1);data=pathlib.Path(filename).read_bytes();w,h,_,_=struct.unpack_from('<4I',data)
 expected='unknown'
 if role in ('notice','dashboard'):
  kind='announcement' if role=='notice' else role
  t=next(t for t in templates if t[:2]==(w,h) and t[-1]==kind)
  expected=f'{kind} {t[2]} {t[3]}'
 else:assert role=='negative'
 check(data,expected)
print('Scoped popup fallback: exact profiles, independent anchors, malformed input and package passed')
