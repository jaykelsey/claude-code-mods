# Writes each mod's listing icon, <mod>/.claude-plugin/icon.png: 512 by 512, pixel art on the
# night-studio blue. Run: python -I icons/make_icons.py   (needs Pillow, as agent-radar-art does)
#
# agent-radar and gauntlet use their own cast from ../agent-radar-art; Clawd is his sprite from
# clawd/hooks/scene.ts; the others are small grids drawn here, one character a pixel, '.' clear.
import os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, os.path.join(ROOT, 'agent-radar-art'))

from PIL import Image, ImageDraw
import chibi, chibi_studio, chibi_gladiators

SIZE = 512
NIGHT = '#1b1930'
FLOOR = '#2a2748'

# Clawd's palette (clawd/hooks/scene.ts), plus a slate for boards.
PAL = {
    'o': '#d97757', 'O': '#b65a3c', 'e': '#1a1a1a', 'k': '#141414', 'L': '#7d838c', 'l': '#c3c7cf',
    'g': '#8a8a8a', 'P': '#efe8d6', 'w': '#f4efe4', 'n': '#5fbf6a', 'N': '#2f7d3a', 'c': '#7fd6e8',
    'y': '#f7dc6f', 'r': '#e5534b', 'p': '#f08fb0', 'u': '#5a8fe6', 'U': '#2d4f9e', 'v': '#9b6be0',
    'b': '#8a5a2b', 'B': '#5b3a1c', 's': '#3d3a5c', 'S': '#57537e',
}


def tile():
    img = Image.new('RGB', (SIZE, SIZE), NIGHT)
    ImageDraw.Draw(img).rectangle([0, SIZE - 64, SIZE, SIZE], fill=FLOOR)
    return img


def grid(img, rows, scale, ox=None, oy=None):
    """Paints an ASCII grid, centred unless a corner is given."""
    w, h = max(len(r) for r in rows) * scale, len(rows) * scale
    ox = (SIZE - w) // 2 if ox is None else ox
    oy = (SIZE - h) // 2 if oy is None else oy
    d = ImageDraw.Draw(img)
    for y, row in enumerate(rows):
        for x, ch in enumerate(row):
            if ch != '.':
                d.rectangle([ox + x * scale, oy + y * scale, ox + (x + 1) * scale - 1, oy + (y + 1) * scale - 1], fill=PAL[ch])


def blank(w=24, h=24):
    return [['.'] * w for _ in range(h)]


def box(g, x0, y0, x1, y1, ch):
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            g[y][x] = ch


def rows_of(g):
    return [''.join(r) for r in g]


SPARK = ['.y.', 'yyy', '.y.']

CLAWD = [
    '..oooooooooooo..',
    '..ooeoooooooeo..',
    'ooooeoooooooeooo',
    'oooooooooooooooo',
    '..oooooooooooo..',
    '..OOOOOOOOOOOO..',
    '...o.o....o.o...',
    '...o.o....o.o...',
]


def clawd():
    img = tile()
    grid(img, CLAWD, 24, oy=448 - 8 * 24)
    grid(img, SPARK, 16, ox=72, oy=96)
    grid(img, SPARK, 16, ox=376, oy=56)
    grid(img, SPARK, 8, ox=264, oy=152)
    return img


def cast(g, pal, scale=15):
    """One 20 by 28 character from the art sources, standing on the floor line."""
    img = tile()
    chibi.paint(g, pal, scale, (SIZE - chibi.W * scale) // 2, 448 - chibi.H * scale + 24, img)
    return img


def agent_radar():
    look = chibi_studio.CREW['director Kaito']
    return cast(chibi_studio.build(look, 'happy'), chibi_studio.pal(look))


def gauntlet():
    look = chibi_gladiators.GLADIATORS[0]
    return cast(chibi_gladiators.build_g(look, 'happy'), chibi_gladiators.pal_g(look))


def context_keeper():
    """A battery three parts full: room left, time to tidy up."""
    g = blank()
    box(g, 9, 1, 14, 2, 'l')
    box(g, 5, 3, 18, 22, 'l')
    box(g, 7, 5, 16, 20, 's')
    box(g, 8, 6, 15, 8, 'S')
    box(g, 8, 10, 15, 12, 'y')
    box(g, 8, 14, 15, 16, 'n')
    box(g, 8, 18, 15, 19, 'n')
    img = tile()
    grid(img, rows_of(g), 18)
    return img


def session_pulse():
    """A pulse line with the one that needs you in red."""
    g = blank()
    pts = [(1, 13), (6, 13), (8, 9), (10, 17), (12, 4), (15, 20), (17, 13), (19, 13)]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        n = max(abs(x1 - x0), abs(y1 - y0))
        for i in range(n + 1):
            x, y = round(x0 + (x1 - x0) * i / n), round(y0 + (y1 - y0) * i / n)
            g[y][x] = 'c'
            g[y + 1][x] = 'c'
    box(g, 20, 12, 22, 15, 'r')
    img = tile()
    grid(img, rows_of(g), 20)
    return img


def usage_meter():
    """Four bars climbing from green to red."""
    g = blank()
    for i, (ch, top) in enumerate((('n', 16), ('n', 12), ('y', 8), ('r', 3))):
        box(g, 2 + i * 5, top, 5 + i * 5, 20, ch)
    box(g, 1, 21, 22, 22, 'l')
    img = tile()
    grid(img, rows_of(g), 18)
    return img


def mod_dock():
    """A dock of four mods; three are loaded."""
    g = blank(24, 16)
    box(g, 0, 9, 23, 13, 'S')
    box(g, 0, 8, 23, 8, 'l')
    for i, ch in enumerate('ocyv'):
        box(g, 2 + i * 5, 2, 5 + i * 5, 6, ch)
        if i < 3:
            box(g, 3 + i * 5, 10, 4 + i * 5, 11, 'w')
    img = tile()
    grid(img, rows_of(g), 18)
    return img


def delegate():
    """A clapperboard: the studio hands out the work."""
    g = blank(24, 20)
    for i in range(8):
        box(g, i * 3, 0, i * 3 + 2, 3, 'w' if i % 2 == 0 else 'k')
    box(g, 0, 5, 23, 19, 'S')
    box(g, 1, 6, 22, 18, 's')
    box(g, 3, 8, 13, 9, 'w')
    box(g, 3, 12, 18, 13, 'l')
    box(g, 3, 16, 9, 16, 'l')
    box(g, 16, 15, 20, 17, 'o')
    img = tile()
    grid(img, rows_of(g), 18)
    return img


def atlas():
    """A folded map, a dotted route and a pin."""
    g = blank(24, 20)
    box(g, 1, 3, 22, 18, 'P')
    for x in (8, 15):
        box(g, x, 3, x, 18, 'g')
    box(g, 1, 3, 22, 3, 'w')
    for x, y in ((4, 15), (6, 13), (10, 12), (12, 10), (16, 9)):
        box(g, x, y, x + 1, y + 1, 'u')
    box(g, 17, 1, 21, 5, 'r')
    box(g, 18, 2, 20, 4, 'w')
    box(g, 19, 6, 19, 8, 'r')
    box(g, 3, 5, 5, 6, 'n')
    box(g, 11, 15, 13, 16, 'n')
    img = tile()
    grid(img, rows_of(g), 18)
    return img


ICONS = {
    'agent-radar': agent_radar,
    'clawd': clawd,
    'context-keeper': context_keeper,
    'conversation-atlas-plus': atlas,
    'delegate': delegate,
    'gauntlet': gauntlet,
    'mod-dock': mod_dock,
    'session-pulse': session_pulse,
    'usage-meter': usage_meter,
}

if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else None
    for mod, draw in ICONS.items():
        path = os.path.join(out, mod + '.png') if out else os.path.join(ROOT, mod, '.claude-plugin', 'icon.png')
        draw().save(path, optimize=True)
        print(path)
