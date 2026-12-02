import json, urllib.parse, urllib.request, io, sys
import pandas as pd

def html_for(page):
    url = "https://zh.wikipedia.org/w/api.php?action=parse&page=%s&prop=text&format=json&formatversion=2" % urllib.parse.quote(page)
    req = urllib.request.Request(url, headers={"User-Agent": "china-civ-research/0.1"})
    d = json.load(urllib.request.urlopen(req, timeout=60))
    return d["parse"]["text"]

for page in sys.argv[1:]:
    h = html_for(page)
    tabs = pd.read_html(io.StringIO(h))
    print("=====", page, "tables:", len(tabs))
    for i, t in enumerate(tabs[:3]):
        print("--- table", i, t.shape)
        print(list(t.columns)[:10])
        print(t.head(4).to_string()[:1200])
