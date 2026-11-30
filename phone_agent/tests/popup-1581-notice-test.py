"""Opt-in notice profiles require independent public art, title and close X."""
import pathlib,re,struct,subprocess,sys,tempfile,os,atexit
root=pathlib.Path(__file__).resolve().parents[1]
source=(root/'popup-templates-1581.h').read_text(encoding='utf-8')
groups={name:[tuple(map(int,p)) for p in re.findall(r'\{(\d+),(\d+),(\d+),(\d+),(\d+)\}',body)] for name,body in re.findall(r'PopupSample (p\d+_\w+)\[\]=\{(.*?)\};',source)}
templates=[(int(w),int(h),int(x),int(y),q) for w,h,x,y,q in re.findall(r'\{"announcement",(\d+),(\d+),(\d+),(\d+),(p\d+)_frame,',source)]
assert {(w,h,x,y) for w,h,x,y,q in templates}=={(1080,1920,105,1815),(1080,2160,105,1923),(1080,2400,105,2165)}
binary=(root/'bin/popup-probe-1581-notice').read_bytes()
for name,points in groups.items():assert b''.join(struct.pack('<5i',*p) for p in points) in binary,'stale package: '+name

def fixture(t,excluded=(),corrupt=None,other_height=None):
 w,h,x,y,q=t;hh=other_height or h;data=bytearray(w*hh*4)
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
 w,h,x,y,q=t
 assert [len(groups[q+'_'+k]) for k in ('frame','text','button')]==[64,192,96]
 assert all(65<=px<145 and y-40<=py<y+40 for px,py,*_ in groups[q+'_button'])
 assert all(h*.3<py<h*.61 for px,py,*_ in groups[q+'_text'])
 positive=fixture(t);check(positive,f'announcement {x} {y}')
 check(fixture(t,('frame','text','button')),'unknown')
 for role in ('frame','text','button'):
  check(fixture(t,(role,)),'unknown');check(fixture(t,corrupt=role),'unknown')
 check(fixture(t,other_height=2600),'unknown')
 check(positive[:-1],'unknown');check(positive+b'x','unknown')
check(b'','unknown')
for argument in sys.argv[2:]:
 role,filename=argument.split('=',1);data=pathlib.Path(filename).read_bytes();w,h,_,_=struct.unpack_from('<4I',data)
 expected='unknown'
 if role=='notice':
  t=next(t for t in templates if t[:2]==(w,h));expected=f'announcement {t[2]} {t[3]}'
 else:assert role=='negative'
 check(data,expected)
print('158.1 notice: 3 exact profiles, anchors, corruption, dimensions, malformed input and package passed')
