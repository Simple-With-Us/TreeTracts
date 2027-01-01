"""Put the report page together as one file, the way the site serves it.

    python3 edition.py PACKED_FOLDER OUT_FILE

PACKED_FOLDER is a folder written by pack.py.  The page gets its data and its script inside it, the row of links to the
other pages of the report, and a reload when a browser brings it back from its own cache, so that a page left behind a
lock never comes back open.  The same source and the same packed data always give the same bytes.  OUT_FILE must not
exist yet.
"""
import pathlib, sys

HERE = pathlib.Path(__file__).resolve().parent
STYLES = '''
#propertyReports{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;flex:none;padding:6px var(--in);border-bottom:1px solid var(--line);background:#fff}
#propertyReports a{display:grid;place-items:center;min-height:44px;padding:4px 5px;border:1px solid #c6d6c9;border-radius:8px;color:var(--acc);font-size:13px;font-weight:650;line-height:1.2;text-align:center;text-decoration:none}
#propertyReports a:hover,#propertyReports a:focus-visible{background:#edf6f1;text-decoration:underline}
@media print{#propertyReports{display:none}}
'''
RELOAD = '''<script>
addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});
</script>
'''
LINKS = '''  <nav id="propertyReports" aria-label="Property Maps and Reports">
   <a href="squares.html">Numbered Squares</a>
   <a href="water.html">Water Flow &amp; Topography</a>
   <a href="health-report.pdf" target="_blank" rel="noopener noreferrer">View Health Report</a>
   <a href="health-report.pdf" download="Tree Farm Health Report - December 2026.pdf">Download Report</a>
  </nav>
'''
PANE = '  <div class="pane" id="p-sum" role="tabpanel"></div>'
DATA = '<script src="farm-data.js"></script>'


def once(text, old, new):
    if text.count(old) != 1: raise SystemExit(f'edition.py: expected one {old[:60]!r} in index.html, found {text.count(old)}')
    return text.replace(old, new)


def page(shell, data, script):
    """The whole page, from index.html, farm-data.js and farm.js."""
    for name, text in (('farm-data.js', data), ('farm.js', script)):
        if '</script' in text.lower(): raise SystemExit(f'edition.py: {name} would end its own script in the page')
    if not data.startswith('window.FARM_DATA={'): raise SystemExit('edition.py: farm-data.js holds no packed data')
    shell = once(once(once(shell, PANE, LINKS + PANE), '</style>', STYLES + '</style>'), '</head>', RELOAD + '</head>')
    head, tail = once(shell, DATA, '\0').split('\0')
    if tail.count('<script>') != 1 or not tail.rstrip().endswith('</html>'): raise SystemExit('edition.py: index.html ends in another way')
    body = data.rstrip().removesuffix(';')
    return f'{head}<script>{body}</script>\n<script>\n{script}</script>\n</body>\n</html>\n'


if __name__ == '__main__':
    if len(sys.argv) != 3: raise SystemExit(__doc__)
    packed, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
    read = lambda path: path.read_text(encoding='utf-8')
    text = page(read(HERE / 'index.html'), read(packed / 'farm-data.js'), read(HERE / 'farm.js'))
    with open(out, 'x', encoding='utf-8', newline='') as file: file.write(text)
