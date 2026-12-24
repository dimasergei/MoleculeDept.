"""Rebuild the Archivo outlines used on vial labels and brand images.
Run with python3 + fontTools + brotli. Labels then look the same on every build machine.
"""
from pathlib import Path
import json
from fontTools.pens.basePen import BasePen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

root = Path(__file__).resolve().parents[2]


class Outline(BasePen):
    def __init__(self, glyphs):
        super().__init__(glyphs)
        self.data = []

    def add(self, op, *points):
        self.data.append([op, *(round(n) for point in points for n in point)])

    def _moveTo(self, p): self.add('M', p)
    def _lineTo(self, p): self.add('L', p)
    def _qCurveToOne(self, c, p): self.add('Q', c, p)
    def _closePath(self): self.add('Z')


def outlines(weight):
    font = TTFont(next((root / 'redesign/media/fonts').glob('archivo.*.woff2')))
    font = instantiateVariableFont(font, {'wght': weight, 'wdth': 100})
    glyphs, names = font.getGlyphSet(), font.getBestCmap()
    result = {}
    for code in range(32, 127):
        pen = Outline(glyphs)
        glyphs[names[code]].draw(pen)
        result[chr(code)] = [glyphs[names[code]].width, pen.data]
    return result


data = {'bold': outlines(650), 'medium': outlines(500)}
(Path(__file__).parent / 'label-ink.json').write_text(json.dumps(data, separators=(',', ':')) + '\n')
