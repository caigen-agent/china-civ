"""Bundle the atlas for offline viewing. Run from repo root with output path."""
from pathlib import Path
import base64
import json
import re
import sys

root = Path('web')
html = (root/'index.html').read_text()
html = html.replace('<link rel="stylesheet" href="css/style.css">', '<style>'+ (root/'css/style.css').read_text()+'</style>')
files = {p.stem:json.loads(p.read_text()) for p in (root/'data').glob('*.json')}
js = 'const bundled = '+json.dumps(files,ensure_ascii=False,separators=(',',':'))+';\n'
for module in ('hex','format','atlas','panel','render','app'):
    code = (root/'js'/f'{module}.js').read_text()
    js += re.sub(r'^import .*?;$|^export ', '',code,flags=re.M)+'\n'
photos = {p.stem:'data:image/webp;base64,'+base64.b64encode(p.read_bytes()).decode()
          for p in (root/'data/photos').glob('*.webp')}
js = 'const offlinePhotos='+json.dumps(photos)+';\n'+js.replace("'data/photos/'+id+'.webp'", "offlinePhotos[id]")
js = js.replace('data/relief.webp','data:image/webp;base64,'+base64.b64encode((root/'data/relief.webp').read_bytes()).decode())
js = js[:js.index('await Promise.all(')]+'names.map(n => bundled[n]);\n  '+js[js.index('for (const p of provincesRaw.provinces)'):]
html = html.replace('<script type="module" src="js/app.js"></script>','<script type="module">'+js.replace('</script','<\\/script')+'</script>')
Path(sys.argv[1]).write_text(html)
