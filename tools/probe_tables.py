import json, urllib.parse, urllib.request, io, re, sys
import pandas as pd
from lxml import html as LH

PAGES = ["广东各地级市地区生产总值列表","江苏各地级市地区生产总值列表","浙江各地级市地区生产总值列表","山东各地级市地区生产总值列表","河南各地级市地区生产总值列表","河北各地级市地区生产总值列表","安徽各地级市地区生产总值列表","福建各地级市地区生产总值列表","辽宁各地级市地区生产总值列表","陕西各地级市地区生产总值列表","山西各地级市地区生产总值列表","江西各地级市地区生产总值列表","湖南各市州地区生产总值列表","广西各地级市地区生产总值列表","贵州各市州地区生产总值列表","宁夏各地级市地区生产总值列表","黑龙江各地市地区生产总值列表","青海省各市州地区生产总值列表","甘肃各市州地区生产总值列表","吉林各市州地区生产总值列表","新疆各地州市地区生产总值列表","四川各市州地区生产总值列表","湖北各市州地区生产总值列表","内蒙古各市盟地区生产总值列表","云南各市州地区生产总值列表","海南各市县地区生产总值列表","西藏各地市地区生产总值列表"]

def html_for(page):
    url = "https://zh.wikipedia.org/w/api.php?action=parse&page=%s&prop=text&format=json&formatversion=2" % urllib.parse.quote(page)
    req = urllib.request.Request(url, headers={"User-Agent": "china-civ-research/0.1"})
    return json.load(urllib.request.urlopen(req, timeout=60))["parse"]["text"]

out = {}
for page in PAGES:
    h = html_for(page)
    doc = LH.fromstring(h)
    rows = []
    for t in doc.xpath("//table[contains(@class,'wikitable')]"):
        cap = " ".join(t.xpath("./caption//text()")).strip()
        prev = t.xpath("preceding::h2[1]//text() | preceding::h3[1]//text()")
        head = " ".join(prev[-2:]).strip()
        try:
            df = pd.read_html(io.StringIO(LH.tostring(t, encoding="unicode")))[0]
        except Exception as e:
            continue
        cols = [str(c) for c in df.columns]
        flat = " | ".join(cols)
        rows.append({"head": head, "cap": cap, "shape": df.shape, "cols": flat[:200]})
    out[page] = rows
    print("=====", page)
    for r in rows[:6]:
        print(f"  [{r['head']}] {r['cap'][:40]} {r['shape']} :: {r['cols'][:150]}")
json.dump(out, open("data/raw/wiki/_tables_probe.json","w"), ensure_ascii=False, indent=1)
