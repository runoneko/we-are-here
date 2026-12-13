# Builds the brand SVGs from the font's own outlines (text becomes paths, so the wordmark needs no font at runtime).  python3 scripts/build-brand.py
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
f=TTFont('node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff'); gs=f.getGlyphSet(); cmap=f.getBestCmap(); upm=f['head'].unitsPerEm
def run(text, size, x0=0, kern=0.0):
    out=[]; x=x0
    for ch in text:
        g=cmap[ord(ch)]; pen=SVGPathPen(gs); gs[g].draw(pen); s=size/upm
        out.append((ch,x,pen.getCommands(),s)); x+=gs[g].width*s+kern*size
    return out,x
SIZE=100
parts,w=run('wearehe.re',SIZE,0,-0.01)
asc=f['hhea'].ascent*SIZE/upm; desc=-f['hhea'].descent*SIZE/upm; h=asc+desc
def wordmark(ink,dot,bg=None):
    pad=6; body=''.join(f'<path transform="translate({x:.2f} {asc:.2f}) scale({s:.5f} {-s:.5f})" fill="{dot if ch=="." else ink}" d="{d}"/>' for ch,x,d,s in parts)
    r=f'<rect width="{w+2*pad:.0f}" height="{h+2*pad:.0f}" fill="{bg}"/>' if bg else ''
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{-pad} {-pad} {w+2*pad:.0f} {h+2*pad:.0f}" role="img" aria-label="wearehe.re">{r}{body}</svg>'
# on dark backgrounds / on light backgrounds / one colour (inherits currentColor)
open('public/brand/wordmark-on-dark.svg','w').write(wordmark('#e9eef2','#46d1c0'))
open('public/brand/wordmark-on-light.svg','w').write(wordmark('#0b1015','#157a70'))
open('public/brand/wordmark-mono.svg','w').write(wordmark('currentColor','currentColor'))
# compact mark: the "you are here" marker, a ring with a dot
def mark(bg,ring,dot,rx=14):
    r=f'<rect width="64" height="64" rx="{rx}" fill="{bg}"/>' if bg else ''
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">{r}<circle cx="32" cy="32" r="19" fill="none" stroke="{ring}" stroke-width="3.2"/><circle cx="32" cy="32" r="7.5" fill="{dot}"/></svg>'
open('public/brand/mark-on-dark.svg','w').write(mark(None,'#46d1c0','#f5b971'))
open('public/brand/mark-on-light.svg','w').write(mark(None,'#157a70','#b8680a'))
open('public/brand/mark-mono.svg','w').write(mark(None,'currentColor','currentColor'))
# favicon adapts to the browser's light/dark tab strip
open('public/favicon.svg','w').write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><style>.r{stroke:#157a70}.d{fill:#b8680a}@media (prefers-color-scheme:dark){.r{stroke:#46d1c0}.d{fill:#f5b971}}</style><circle class="r" cx="32" cy="32" r="22" fill="none" stroke-width="5"/><circle class="d" cx="32" cy="32" r="9"/></svg>')
open('public/brand/app-icon.svg','w').write(mark('#0b1015','#46d1c0','#f5b971',14))
open('public/brand/app-icon-maskable.svg','w').write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#0b1015"/><circle cx="32" cy="32" r="15" fill="none" stroke="#46d1c0" stroke-width="2.6"/><circle cx="32" cy="32" r="6" fill="#f5b971"/></svg>')
print('brand written, wordmark aspect', round((w+12)/(h+12),2))
