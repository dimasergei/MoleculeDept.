"""Rebuild the Inter outline subset used by the two storefront label renderers.
Run with python3 + fontTools. Source fonts and OFL are in scripts/series/assets.
"""
from pathlib import Path
import json
from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont

class GlyphPen(BasePen):
    def __init__(self, glyphs):
        super().__init__(glyphs)
        self.data = []
    def _moveTo(self, p):
        self.data.extend(['M', *p])
    def _lineTo(self, p):
        self.data.extend(['L', *p])
    def _qCurveToOne(self, c, p):
        self.data.extend(['Q', *c, *p])
    def _closePath(self):
        self.data.append('Z')

def subset(weight):
    font = TTFont(root / f'scripts/series/assets/{weight}.woff')
    cmap = font.getBestCmap()
    glyphs = font.getGlyphSet()
    entries = {}
    for cp in [*range(32, 127), *range(160, 256), 0x2013, 0x2014, 0x2019, 0x2122]:
        if cp not in cmap:
            continue
        glyph = glyphs[cmap[cp]]
        pen = GlyphPen(glyphs)
        glyph.draw(pen)
        entries[chr(cp)] = [glyph.width, *[round(n) if isinstance(n, float) else n for n in pen.data]]
    return dict(em=font['head'].unitsPerEm, glyphs=entries)

root = Path(__file__).resolve().parents[1]
data = {w:subset(w) for w in [400, 600]}
(root / 'nextzy-app/lib/ink.json').write_text(json.dumps(data, separators=(',',':'))+'\n')
