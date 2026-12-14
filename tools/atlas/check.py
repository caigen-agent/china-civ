"""Validate all topic references and generate a per-city coverage and source index."""
from pathlib import Path
from urllib.parse import quote
import json
import csv

data=Path("web/data")
cities=json.loads((data/"cities.json").read_text())["cities"]
atlas=json.loads((data/"atlas.json").read_text())
items=atlas["items"]
assert set(atlas["cities"])=={c["id"] for c in cities}
assert len(items)==len({k for a in atlas["cities"].values() for g in a["tabs"] for k,_ in g})
pics=set()
local=set()
def check_image(p):
    if not p:return
    assert p[0] and p[1] and p[3].startswith("https://") and p[4].startswith("https://")
    pics.add(p[3])
    if len(p)==6:
        key=p[5]
        assert (data/"photos"/(key+".webp")).read_bytes()[8:12]==b"WEBP"
        local.add(key)
for title,rev,text,img in items.values():
    assert title and int(rev)>0 and text
    check_image(img)
labels=["景点","美食（不含区域参考）","历史人物","当代人物","高校","企业"]
rows=[]
for c in cities:
    a=atlas["cities"][c["id"]]
    assert len(a["tabs"])==6 and a["lead"] and a["rev"]
    check_image(a["cover"])
    counts=[sum(r!="区域" for k,r in g) for g in a["tabs"]]
    row=a.get("ratio") or a.get("sectors")
    year=row[0] if row else c["industryYear"] if c["industry"] else ""
    if a.get("ratio"):assert abs(sum(row[1:4])-100)<.2
    source="维基百科" if row else "chinaciv" if year else ""
    link="https://zh.wikipedia.org/w/index.php?oldid="+str(a["rev"])
    rows.append([c["id"],c["full"],*counts,year,source,link])
with open("城市图鉴覆盖与索引.csv","w",encoding="utf-8-sig",newline="") as f:
    w=csv.writer(f,lineterminator="\n")
    w.writerow(["城市代码","城市",*labels,"产业年份","产业来源","维基百科城市页"])
    w.writerows(rows)
print(len(cities),"城市",len(items),"条目/摘编",len(pics),"图片",len(local),"本地图片")
for j,k in enumerate(labels+["产业"]):print(k,sum(bool(row[j+2]) for row in rows))
print("配图城市",sum(bool(a['cover'] or any(items[k][3] for g in a["tabs"] for k,r in g)) for a in atlas['cities'].values()))
print("六类本地加产业齐全",sum(all(row[2:9]) for row in rows))
