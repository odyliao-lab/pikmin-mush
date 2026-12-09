"""Control-only synthetic adversarial fixtures; no private screenshots in Git."""
import os
import atexit
import pathlib
import re
import struct
import subprocess
import sys
import tempfile

root = pathlib.Path(__file__).resolve().parents[1]
source = (root / 'popup-templates.h').read_text(encoding='utf-8')
groups = {}
for name, body in re.findall(r'PopupSample (p\d+_\w+)\[\]=\{(.*?)\};', source, re.DOTALL):
    groups[name] = [tuple(map(int, p)) for p in re.findall(r'\{(\d+),(\d+),(\d+),(\d+),(\d+)\}', body)]
template_groups = re.findall(
    r'\{"(\w+)",(\d+),(\d+),(\d+),(\d+),(p\d+)_frame,(p\d+_text),(p\d+_button),',
    source,
)
templates = [record[:6] for record in template_groups]
assert ('danger', '1080', '1920', '540', '1085', 'p26') in templates
assert ('dashboard', '1080', '1920', '540', '1815', 'p27') in templates
assert groups['p26_frame'] == groups['p14_frame']
assert groups['p27_frame'] == groups['p15_frame']
assert groups['p27_button'] == groups['p15_button']
assert len(groups['p26_text']) == 112 and len(groups['p26_button']) == 96
assert len(groups['p27_text']) == 64
assert all(545 <= x <= 939 and 64 <= y <= 98 for x,y,*_ in groups['p27_text'])
# Keep the two observed 156.1 phone glyph variants independently calibrated.
# They must not be replaced with a generic confirmation-button template.
assert ('restricted', '1080', '2400', '540', '1287', 'p20') in templates
assert ('restricted', '1080', '2160', '540', '1147', 'p39') in templates
assert len(groups['p39_frame']) == 48
assert len(groups['p39_text']) == 144
assert len(groups['p39_button']) == 80
for top, bottom in ((856, 909), (931, 987)):
    assert sum(top <= py < bottom and max(rgb) < 115
               for _, py, *rgb in groups['p39_text']) >= 42
assert ('danger', '1440', '3120', '720', '1730', 'p21') in templates
assert ('danger', '1440', '3120', '720', '1730', 'p21', 'p21_text', 'p44_button') in template_groups
assert ('danger', '1080', '2400', '540', '1288', 'p36') in templates
assert ('speed', '1080', '2400', '540', '1276', 'p40') in templates
assert len(groups['p40_frame']) == 48
assert len(groups['p40_text']) == 152
assert len(groups['p40_button']) == 96
for top, bottom, min_glyphs in ((982, 1036, 56), (1053, 1109, 64)):
    assert sum(top <= y < bottom and max(rgb) <= 145
               for x, y, *rgb in groups['p40_text']) == min_glyphs
assert ('driving', '1440', '3120', '720', '1689', 'p38') in templates
assert len(groups['p38_frame']) == 48
assert len(groups['p38_text']) == 128
assert len(groups['p38_button']) == 80
for left, right in ((260, 565), (565, 845), (845, 1130)):
    assert sum(left <= px < right and 1370 <= py < 1428 and max(rgb) < 115
               for px, py, *rgb in groups['p38_text']) >= 24
assert len(groups['p36_text']) == 140
assert sum(480 <= x < 682 and 1044 <= y < 1100 and max(r, g, b) <= 160
           for x, y, r, g, b in groups['p36_text']) == 40
assert ('dashboard', '1080', '2160', '540', '1925', 'p25') in templates
assert groups['p25_frame'] == groups['p8_frame']
assert groups['p25_text'] == groups['p8_text']
assert len(groups['p25_button']) == 64
assert all((x-540)**2+(y-1925)**2 <= 25**2 for x,y,*_ in groups['p25_button'])
assert sum(all(v >= 245 for v in rgb) for x,y,*rgb in groups['p25_button']) == 32
assert sum(rgb[1]-rgb[0] >= 40 for x,y,*rgb in groups['p25_button']) == 32
assert ('dashboard', '1080', '2400', '540', '2165', 'p31') in templates
assert ('dashboard', '1440', '3120', '720', '2890', 'p32') in templates
assert groups['p31_frame'] == groups['p9_frame']
assert groups['p31_text'] == groups['p9_text']
for prefix, x, y in [('p31', 540, 2165), ('p32', 720, 2890)]:
    assert len(groups[prefix+'_frame']) >= 64
    assert len(groups[prefix+'_text']) >= 96
    assert len(groups[prefix+'_button']) == 64
    assert all((px-x)**2+(py-y)**2 <= 25**2
               for px,py,*_ in groups[prefix+'_button'])
    assert sum(all(v >= 245 for v in rgb)
               for px,py,*rgb in groups[prefix+'_button']) == 32
    assert sum(rgb[1]-rgb[0] >= 40
               for px,py,*rgb in groups[prefix+'_button']) == 32
# Libra's public header text replaces scenery-dependent bottom-menu samples.
assert all(165 <= y < 248 for x,y,*_ in groups['p32_text'])
# Both the inner map edge and the highlighted calendar date change at runtime.
# Anchor strictly within the two outer white gutters, never those interiors.
assert all((x < 100 or x > 1340) and 400 <= y < 1330
           for x,y,*_ in groups['p32_frame'])
assert ('announcement', '1080', '2160', '105', '1923', 'p24') in templates
assert ('announcement', '1080', '2160', '105', '1923', 'p37') in templates
assert len(groups['p37_frame']) == 48 and len(groups['p37_text']) == 192
assert len(groups['p37_button']) == 64
assert all((x - 105) ** 2 + (y - 1923) ** 2 <= 1000 for x,y,*_ in groups['p37_button'])
assert sum(125 <= x < 540 and 1110 <= y < 1165 and max(r, g, b) < 115
           for x,y,r,g,b in groups['p37_text']) == 56
assert ('network', '1080', '1920', '540', '1150', 'p30') in templates
assert len(groups['p30_frame']) >= 48 and len(groups['p30_text']) >= 192
assert len(groups['p30_button']) >= 96
assert ('announcement', '1080', '2400', '105', '2165', 'p33') in templates
assert len(groups['p33_frame']) >= 48 and len(groups['p33_text']) >= 192
assert len(groups['p33_button']) >= 64
assert all(40 <= x <= 170 and 2100 <= y <= 2240
           for x,y,*_ in groups['p33_button'])
# Public Party Walk title, excluding the details link and blurred account scene.
assert all(y < 1400 for x,y,*_ in groups['p33_text'])
assert len(groups['p24_frame']) >= 48 and len(groups['p24_text']) >= 192
assert len(groups['p24_button']) >= 64
# This is the separate X, well away from the announcement's details link.
assert all(40 <= x <= 170 and 1850 <= y <= 1990
           for x,y,*_ in groups['p24_button'])
for prefix in ('p20', 'p21'):
    assert len(groups[prefix+'_frame']) >= 48
    assert len(groups[prefix+'_text']) >= 160
    assert len(groups[prefix+'_button']) >= 96
# Libra 157.0's ordinary speed notice needs both public text rows and the driver button.
assert ('dashboard', '1440', '3120', '720', '2890', 'p45') in templates
assert groups['p45_frame'] == groups['p32_frame']
assert groups['p45_button'] == groups['p32_button']
assert len(groups['p45_text']) == len(groups['p32_text']) == 128
assert ('restricted', '1440', '3120', '720', '1730', 'p44') in templates
assert tuple(len(groups['p44_'+part]) for part in ('frame', 'text', 'button')) == (48, 128, 80)
assert sum(1331 <= y < 1396 for _, y, *_ in groups['p44_text']) == 64
assert sum(1413 <= y < 1473 for _, y, *_ in groups['p44_text']) == 64
assert ('restricted', '1440', '3120', '720', '1720', 'p34') in templates
assert len(groups['p34_frame']) == 64 and len(groups['p34_text']) == 256
assert len(groups['p34_button']) == 160
assert sum(1335 <= y < 1405 for x,y,*_ in groups['p34_text']) == 128
assert sum(1430 <= y < 1505 for x,y,*_ in groups['p34_text']) == 128
assert all(110 <= x < 155 or 1280 <= x < 1320 for x,y,*_ in groups['p34_frame'])
recovery = (root / 'popup-recovery.sh').read_text(encoding='utf-8')
allowed = re.search(r'case "\$1" in ([a-z|]+)\) ;; \*\) return 1', recovery)
assert allowed, 'popup action contract not found'
allowed_kinds = set(allowed[1].split('|'))
assert all(t[0] in allowed_kinds for t in templates), 'classifier role is not actionable'
remote = len(sys.argv) == 3
adb = [os.environ.get('ADB', 'adb'), '-s', sys.argv[2]] if remote else []
tmp = tempfile.TemporaryDirectory()
atexit.register(tmp.cleanup)
fixture = pathlib.Path(tmp.name) / 'popup-fixture.raw'
remote_fixture = '/data/local/tmp/popup-probe-fixture.raw'
command = adb + ['shell', sys.argv[1], remote_fixture] if remote else [sys.argv[1], '-']
count = 0

def check(data, expected):
    global count
    if remote:
        fixture.write_bytes(data)
        subprocess.run(adb + ['push', '-z', 'any', str(fixture), remote_fixture], capture_output=True, timeout=25, check=True)
    result = subprocess.run(command, input=None if remote else data, capture_output=True, timeout=25, check=True)
    actual = result.stdout.decode().strip()
    assert actual == expected, (count, expected, actual)
    count += 1

def blank(w, h, fmt=1):
    return bytearray(struct.pack('<IIII', w, h, fmt, 0) + bytes(w*h*4))

def paint(data, w, pts, dy=0):
    for x,y,r,g,b in pts:
        k = 16 + ((y+dy)*w+x)*4
        data[k:k+4] = bytes((r,g,b,255))

def paint_rect(data, w, rect, color):
    x0,y0,x1,y1 = rect
    row = bytes((*color,255)) * (x1-x0)
    for y in range(y0,y1):
        k = 16 + (y*w+x0)*4
        data[k:k+len(row)] = row

check(b'', 'unknown')
check(struct.pack('<IIII', 0xffffffff, 0xffffffff, 1, 0), 'unknown')
check(struct.pack('<IIII', 1080, 2400, 2, 0), 'unknown')
for kind, sw, sh, sx, sy, prefix, text_group, button_group in template_groups:
    w,h,x,y = map(int, (sw,sh,sx,sy))
    points = {'frame': groups[prefix+'_frame'], 'text': groups[text_group], 'button': groups[button_group]}
    data = blank(w,h)
    for group in ('frame','text','button'):
        paint(data,w,points[group])
    check(data, f'{kind} {x} {y}')
    check(data[:-1], 'unknown')
    missing_frame = blank(w,h)
    for group in ('text','button'):
        paint(missing_frame,w,points[group])
    check(missing_frame, 'unknown')
    # A familiar button/frame alone cannot authorize a click on other text.
    missing_text = blank(w,h)
    for group in ('frame','button'):
        paint(missing_text,w,points[group])
    check(missing_text, 'unknown')
    missing_button = blank(w,h)
    for group in ('frame','text'):
        paint(missing_button,w,points[group])
    check(missing_button, 'unknown')
    if prefix == 'p40':
        # Either warning line or the confirmation wording may differ.
        for rect in ((147, 982, 662, 1036), (147, 1053, 662, 1109),
                     (394, 1243, 676, 1302)):
            changed = bytearray(data)
            paint_rect(changed, w, rect, (255, 255, 255))
            check(changed, 'unknown')
        for other_h in (1920, 2160):
            shifted_height = blank(w, other_h)
            for group in ('frame', 'text', 'button'):
                paint(shifted_height, w, points[group], (other_h-h)//2)
            check(shifted_height, 'unknown')
    if prefix == 'p37':
        # A different headline or details label must not authorize the common X.
        changed_headline = bytearray(data)
        paint_rect(changed_headline, w, (125, 1110, 540, 1165), (255, 255, 255))
        check(changed_headline, 'unknown')
        changed_link = bytearray(data)
        paint_rect(changed_link, w, (394, 1373, 688, 1430), (255, 255, 255))
        check(changed_link, 'unknown')
        other_layout = blank(w, 2400)
        for group in ('frame', 'text', 'button'):
            paint(other_layout, w, points[group], 120)
        check(other_layout, 'unknown')
    if prefix == 'p39':
        # The confirmation outline cannot substitute for either warning line
        # or the text inside the button. The template is height-specific.
        for rect in ((144, 856, 538, 909), (140, 931, 642, 987),
                     (397, 1110, 683, 1185)):
            changed_glyph = bytearray(data)
            paint_rect(changed_glyph, w, rect, (255, 255, 255))
            check(changed_glyph, 'unknown')
        other_layout = blank(w, 2400)
        for group in ('frame', 'text', 'button'):
            paint(other_layout, w, points[group], 120)
        check(other_layout, 'unknown')
    if prefix == 'p38':
        # The old edge pixel changed between two confirmed driving captures.
        for edge_rgb in ((33, 178, 148), (0, 170, 132)):
            edge_variant = bytearray(data)
            paint(edge_variant, w, [(693, 1708, *edge_rgb)])
            check(edge_variant, 'driving 720 1689')
        # Keep the adjacent, stable confirmation glyph sample mandatory.
        missing_glyph = bytearray(data)
        paint(missing_glyph, w, [(692, 1708, 255, 255, 255)])
        check(missing_glyph, 'unknown')
        # A similarly shaped dialog or button without the public warning or
        # the confirmation glyph must not activate the driving action.
        for rect in ((845, 1370, 1130, 1428), (629, 1645, 807, 1732)):
            changed_glyph = bytearray(data)
            paint_rect(changed_glyph, w, rect, (255, 255, 255))
            check(changed_glyph, 'unknown')
    if prefix == 'p36':
        # A generic confirmation must not match when the hazard wording changes.
        redacted_hazard = bytearray(data)
        paint_rect(redacted_hazard, w, (480, 1044, 682, 1100), (255, 255, 255))
        check(redacted_hazard, 'unknown')
        for other_h in (1920, 2160):
            shifted_height = blank(w, other_h)
            for group in ('frame','text','button'):
                paint(shifted_height, w, points[group], (other_h-h)//2)
            check(shifted_height, 'unknown')
    if prefix == 'p45':
        # The dashboard layout alone is insufficient when the compass is covered.
        covered_compass = bytearray(data)
        paint_rect(covered_compass, w, (690, 2855, 750, 2925), (0, 0, 0))
        check(covered_compass, 'unknown')
    if prefix == 'p21':
        # The warning glyph edge differs between the original and current render.
        for edge in ((74, 69, 74), (49, 53, 49)):
            edge_variant = bytearray(data)
            paint(edge_variant, w, [(616, 1420, *edge)])
            check(edge_variant, 'danger 720 1730')
        # Shared visual controls must never match unfamiliar safety text or buttons.
        for rectangle in ((250, 1331, 1190, 1396), (485, 1413, 1070, 1473), (630, 1697, 780, 1756)):
            changed = bytearray(data)
            paint_rect(changed, w, rectangle, (255, 255, 255))
            check(changed, 'unknown')
    if prefix == 'p44':
        # A single surviving sentence or a generic outline cannot authorize input.
        for rectangle in ((250, 1331, 1190, 1396), (485, 1413, 947, 1473), (630, 1697, 780, 1756)):
            changed = bytearray(data)
            paint_rect(changed, w, rectangle, (255, 255, 255))
            check(changed, 'unknown')
    if prefix == 'p34':
        # Either changed sentence, or another button with the same outline, fails closed.
        for lower, upper in ((1335, 1405), (1430, 1505)):
            changed_sentence = bytearray(data)
            paint(changed_sentence,w,[(px,py,255,255,255)
                                     for px,py,*_ in points['text']
                                     if lower <= py < upper])
            check(changed_sentence,'unknown')
        changed_caption = bytearray(data)
        paint(changed_caption,w,[(px,py,255,255,255)
                                for px,py,*_ in points['button']
                                if 525 <= px < 925 and 1675 <= py < 1740])
        check(changed_caption,'unknown')
    if prefix == 'p30':
        # Only the observed code0 retry, not a generic server/auth error card.
        changed_code = bytearray(data)
        paint(changed_code,w,[(px,py,255,255,255)
                             for px,py,*_ in points['text']
                             if 400 <= px <= 440 and 1000 <= py <= 1047])
        check(changed_code,'unknown')
    if kind == 'dashboard':
        if prefix == 'p32':
            # Includes water/road colors and any day's calendar highlight.
            # Changing either whole interior cannot disable map navigation.
            for color in ((30,150,240), (255,0,255), (0,0,0)):
                changed_interiors = bytearray(data)
                paint_rect(changed_interiors,w,(100,330,1340,1060),color)
                paint_rect(changed_interiors,w,(150,1100,1290,1460),color)
                check(changed_interiors, f'{kind} {x} {y}')
        # A white circular control or a green blob is not the compass glyph.
        # Keep foreground and negative-space checks when backgrounds animate.
        for color in ((255,255,255), (33,120,75)):
            other_control = bytearray(data)
            paint(other_control,w,[(x,y,*color) for x,y,*_ in points['button']])
            check(other_control, 'unknown')
        if prefix in ('p8', 'p15', 'p25', 'p31', 'p32'):
            # Cancer/Gemini translucent edges change with the flower scene.
            # Its opaque glyph/interior must still gate the action independently.
            for color in ((0,0,0), (220,80,160)):
                scenery = bytearray(data)
                inner = 25 if prefix in ('p25', 'p31', 'p32') else 36
                ring = [(px,py,*color) for px in range(x-65,x+66)
                        for py in range(y-65,y+66)
                        if inner**2 < (px-x)**2+(py-y)**2 <= 65**2]
                paint(scenery,w,ring)
                check(scenery, f'{kind} {x} {y}')
        if prefix == 'p8':
            # Cancer's old x580/y1967 scenery sample blocked the complete
            # dashboard despite all frame/text samples agreeing. The compass
            # glyph and green negative space must remain inside radius31.
            assert all((px-x)**2+(py-y)**2 <= 31**2
                       for px,py,*_ in points['button'])
            for color in ((33,162,82), (255,0,255), (0,0,0)):
                edge = bytearray(data)
                paint(edge,w,[(580,1967,*color)])
                check(edge, f'{kind} {x} {y}')
    if kind in ('recap', 'recapmood', 'announcement'):
        # Full-screen daily controls have independent top/bottom anchors.
        # Do not translate them as if they were centered warning dialogs.
        for dy in (16, 80):
            shifted = blank(w,h)
            for group in ('frame','text','button'):
                paint(shifted,w,points[group],dy)
            check(shifted, 'unknown')
        for color in ((255,255,255), (0,0,0), (30,160,100)):
            bad_text = bytearray(data)
            paint(bad_text,w,[(px,py,*color) for px,py,*_ in points['text']])
            check(bad_text, 'unknown')
        if kind == 'announcement':
            wrong_height = 2160 if h == 2400 else 2400
            wrong_resolution = blank(w,wrong_height)
            for group in ('frame','text','button'):
                paint(wrong_resolution,w,[p for p in points[group]
                                          if p[1] < wrong_height])
            check(wrong_resolution, 'unknown')
            details_control = bytearray(data)
            paint(details_control,w,[(px,py,255,255,255)
                                    for px,py,*_ in points['button']])
            check(details_control, 'unknown')
    if kind not in ('dashboard', 'recap', 'recapmood', 'announcement'):
        shifted = blank(w,h)
        for group in ('frame','text','button'):
            paint(shifted,w,points[group],16)
        check(shifted, f'{kind} {x} {y+16}')
        far = blank(w,h)
        for group in ('frame','text','button'):
            paint(far,w,points[group],80)
        check(far,'unknown')
    if prefix in ('p26', 'p27'):
        # Exact local screen size only; no inferred phone-height calibration.
        wrong_height = blank(w,2400)
        for group in ('frame','text','button'):
            paint(wrong_height,w,points[group],240)
        check(wrong_height,'unknown')
check(blank(1080,2160), 'unknown')
check(blank(1080,1920), 'unknown')
check(struct.pack('<IIII',1080,1920,1,0)+b'\xff'*(1080*1920*4),'unknown')
check(struct.pack('<IIII',1080,2160,1,0)+b'\xff'*(1080*2160*4),'unknown')
check(blank(1080,2160)+b'x','unknown')
print(f'popup probe: {count} positive/negative/translated fixtures passed')
if remote:
    subprocess.run(adb+['shell','rm','-f',remote_fixture],check=True)
