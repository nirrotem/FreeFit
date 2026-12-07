"""
Generates every app icon from the logo artwork.

    python3 scripts/make-icons.py assets/logo-source.png assets [preview.png]

Writes icon.png (iOS and stores), the three Android adaptive layers, splash-icon.png and
favicon.png into the output folder. Nir's build puts the logo on black (BG below) so its icon
can't be mistaken for the original FreeFit's white one on the same phone. Pass a third path to also save a side-by-side preview
(iOS rounded square, splash, Android circle) to check by eye. Needs Pillow.
"""
import sys
from PIL import Image, ImageChops, ImageDraw, ImageFilter
src = Image.open(sys.argv[1]).convert('RGB')
out = sys.argv[2]
W = 1024
BG = (0, 0, 0)

# Cut-out mask: anything coloured or dark is logo; the glossy white highlights inside the tubes
# are filled back in with a close (dilate then erode) so they don't become holes.
px = src.load()
w, h = src.size
mask = Image.new('L', (w, h), 0)
m = mask.load()
for y in range(h):
    for x in range(w):
        r, g, b = px[x, y]
        hi, lo = max(r, g, b), min(r, g, b)
        coloured = hi - lo > 38 or lo < 205
        m[x, y] = 255 if coloured else 0
mask = mask.filter(ImageFilter.MaxFilter(9)).filter(ImageFilter.MinFilter(9))
mask = mask.filter(ImageFilter.GaussianBlur(1.2))
bbox = mask.getbbox()

# The same with the white insides of the loops kept: everything the page around the logo can't
# reach is part of it. On a dark splash, the cut-out version leaves the figures inside the loops
# floating on black, where the green one all but disappears.
outside = mask.point(lambda v: 255 if v > 127 else 0)
ImageDraw.floodfill(outside, (0, 0), 128)
solid_mask = ImageChops.lighter(mask, outside.point(lambda v: 255 if v == 0 else 0))

def logo_on(bg, scale, size=W, cut=False, solid=False):
    """The logo scaled to `scale` of the canvas (by its longest side), centred."""
    crop = src.crop(bbox)
    cmask = (solid_mask if solid else mask).crop(bbox)
    side = max(crop.size)
    target = int(size * scale)
    k = target / side
    crop = crop.resize((round(crop.width * k), round(crop.height * k)), Image.LANCZOS)
    cmask = cmask.resize(crop.size, Image.LANCZOS)
    canvas = Image.new('RGBA', (size, size), bg)
    pos = ((size - crop.width) // 2, (size - crop.height) // 2)
    if cut:
        piece = crop.convert('RGBA'); piece.putalpha(cmask)
        canvas.alpha_composite(piece, pos)
    else:
        canvas.paste(crop, pos)
    return canvas

# iOS / store icon: opaque, BG, logo (loops filled white) inside the rounded-corner safe area.
logo_on(BG + (255,), 0.80, cut=True, solid=True).convert('RGB').save(f'{out}/icon.png')
# Android adaptive: BG background layer; the foreground keeps the logo in the 66% safe zone.
Image.new('RGB', (W, W), BG).save(f'{out}/android-icon-background.png')
logo_on((0, 0, 0, 0), 0.60, cut=True, solid=True).save(f'{out}/android-icon-foreground.png')
# Monochrome (themed icons): the silhouette in white on transparent.
mono = logo_on((0, 0, 0, 0), 0.60, cut=True)
r, g, b, a = mono.split()
white = Image.new('RGBA', mono.size, (255, 255, 255, 0)); white.putalpha(a)
white.save(f'{out}/android-icon-monochrome.png')
# Splash: the logo with its loops' white insides, on transparent, shown on the black splash.
logo_on((0, 0, 0, 0), 0.92, cut=True, solid=True).save(f'{out}/splash-icon.png')
logo_on(BG + (255,), 0.86, cut=True, solid=True).convert('RGB').resize((64, 64), Image.LANCZOS).save(f'{out}/favicon.png')
# Preview to check by eye, only when asked for.
if len(sys.argv) < 4:
    sys.exit(0)
prev = Image.new('RGB', (W * 3, W), (120, 120, 120))
ic = Image.open(f'{out}/icon.png').convert('RGBA')
rounded = Image.new('L', (W, W), 0)
ImageDraw.Draw(rounded).rounded_rectangle([0, 0, W - 1, W - 1], radius=int(W * 0.225), fill=255)
ic.putalpha(rounded)
prev.paste(ic, (0, 0), ic)
sp = Image.open(f'{out}/splash-icon.png'); prev.paste(sp, (W, 0), sp)
fg = Image.open(f'{out}/android-icon-foreground.png'); bgc = Image.new('RGBA', (W, W), BG + (255,)); bgc.alpha_composite(fg)
circle = Image.new('L', (W, W), 0); ImageDraw.Draw(circle).ellipse([0, 0, W - 1, W - 1], fill=255); bgc.putalpha(circle)
prev.paste(bgc, (2 * W, 0), bgc)
prev.resize((W, W // 3)).save(sys.argv[3])
