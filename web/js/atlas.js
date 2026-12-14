// City atlas. Each topic points to the source revision and the image's own licence.
import { esc } from "./format.js";

const topics = ["景点", "美食", "历史人物", "当代人物", "高等学府", "知名企业"];
const notes = [
  "自然与人文景观", "地方小吃与区域风味", "出生、祖籍或活动地与当地相关", "出生、祖籍或活动地与当地相关",
  "含本地校区，按条目选录", "总部、创办地或主要业务与当地相关"
];
function external(href, text) {
  return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(text)} ↗</a>`;
}
function article(title,rev) {
  return rev ? 'https://zh.wikipedia.org/w/index.php?oldid='+rev : 'https://zh.wikipedia.org/wiki/'+encodeURIComponent(title);
}
function photo(pic,alt) {
  if (!pic) return "";
  const [by,license,url,source,thumb,id] = pic;
  const src = id ? 'data/photos/'+id+'.webp' : thumb;
  return `<figure><img loading="lazy" referrerpolicy="no-referrer" src="${esc(src)}" alt="${esc(alt)}">
    <details><summary>图源</summary><div>${external(source,by)} · ${url ? external(url,license) : esc(license)} · Wikimedia Commons${id?' · 缩略转码':''}</div></details></figure>`;
}
export function cityCover(c,data) {
  const a = data.atlas.cities[c.id];
  return `<div class="cover">${photo(a.cover,c.name+' · 条目配图')}<div>${esc(a.lead)} ${external(article(a.title,a.rev),'维基百科')}</div></div>`;
}
function amounts(c) {
  const v = c.industry;
  return c.industryRatio || (v && [v.primary,v.secondary,v.tertiary]);
}
function sector(c) {
  const parts=amounts(c);
  if (!parts) return `<div class="sector"><strong>${esc(c.name)}</strong><p>暂缺可核对的三次产业完整数据。</p></div>`;
  const total=parts.reduce((a,b)=>a+b,0);
  const colors=['#508457','#c58831','#326e89'];
  return `<div class="sector"><strong>${esc(c.name)} · ${c.industryYear} 年</strong>
    <div class="bar">${parts.map((v,i)=>`<i style="background:${colors[i]};width:${v*100/total}%"></i>`).join('')}</div>
    ${parts.map((v,i)=>`<div class="part"><i style="background:${colors[i]}"></i>第${'一二三'[i]}产业 <span>${c.industryRatio ? '' : (v/1e8).toLocaleString('zh-CN',{maximumFractionDigits:2})+' 亿元'}</span><b>${(100*v/total).toFixed(1)}%</b></div>`).join('')}
    <small>${c.wikiIndustry ? external(article(c.full,c.wikiIndustry),'维基百科 · 城市经济') : 'chinaciv · 城市分产业增加值'}</small></div>`;
}
function compare(c,data,other) {
  const list=data.citiesSorted.filter(x=>x.id!==c.id && amounts(x) && (!amounts(c) || x.industryYear===c.industryYear));
  const peer=list.find(x=>x.id===other) || list.find(x=>x.province===c.province) || list[0];
  return `<div class="sectors">${sector(c)}${peer ? sector(peer) : ''}
    <div class="explain">${peer ? `<label>对照城市 <select id="compare">${list.map(x=>`<option value="${x.id}" ${x===peer?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label>`:'暂无其他同年样本'}
    <p>${c.industryRatio?"此条目仅提供构成比例。":"占比按三项增加值之和计算。"}第一产业以农林牧渔业为主，第二产业包括工业和建筑业，第三产业为服务业。</p>
    ${external(article("产业",94259419),"维基百科 · 产业划分")}</div></div>`;
}
export function atlasTray(data,index,city,province,other) {
  const region = province && data.provByCode.get(province);
  const choices=data.citiesSorted.filter(c=>!province || c.province===province);
  const c=city && data.cityById.get(city);
  const label=c?.name || region?.short || '全国';
  const title=index===6 ? '三次产业' : topics[index];
  let body, desc=index===6 ? '增加值与构成占比' : notes[index];
  const choose=`<select id="atlasCity" aria-label="切换城市"><option value="">选择城市</option>${choices.map(x=>`<option value="${x.id}" ${c===x?'selected':''}>${esc(x.name)}</option>`).join('')}</select>`;
  if (index===6) {
    body=compare(c || choices.find(x=>x.industry) || choices[0],data,other);
    if(!c) desc='选取城市示例，可切换对照';
  } else {
    let sources=c?[c]:choices;
    let local=true;
    const items=x=>data.atlas.cities[x.id].tabs[index];
    if(c && !items(c).length) {
      local=false;
      sources=data.citiesSorted.filter(x=>x.province===c.province && items(x).length);
      desc="本市暂无可核对条目 · 以下为同省区其他城市";
    }
    if (c && index===1 && items(c).every(item=>item[1]==="区域")) desc="本市专属条目不足 · 展示所在地区饮食";
    const cards=[];
    const seen=new Set();
    for(const x of sources) {
      for(const [key,reason] of items(x)) {
        if(seen.has(key)) continue;
        seen.add(key);
        const [name,rev,brief,pic]=data.atlas.items[key];
        const cityTag=!c || !local ? `<button data-city="${x.id}">${esc(x.name)} ›</button>` : '';
        const association=reason==='区域' ? '区域风味' : reason==='分类' ? '维基分类' : reason==='市志' ? '城市条目' : '选录';
        cards.push(`<article>${photo(pic,name)}<div class="entry">${cityTag}<h3>${esc(name)}</h3>
          <p>${esc(brief)}</p><small>${external(article(name,rev),'维基百科')} · ${association}</small></div></article>`);
        if(!c || !local) break;
      }
      if(cards.length>=30) break;
    }
    if(!c) desc+=' · 城市选览';
    body=cards.length ? `<div class="cards">${cards.join('')}</div>` : '<p class="empty">此地区暂缺可核对的条目。可在上方选择其他城市。</p>';
  }
  const origin=c ? external(article(c.full,data.atlas.cities[c.id].rev),'城市原文') : '';
  return `<header><b>${esc(label)} · ${title}</b>${choose}<span>${desc}</span>
     <small>${origin} ${index===6?'':external('https://creativecommons.org/licenses/by-sa/4.0/','维基贡献者 · 摘编 BY-SA 4.0')}</small>
     ${index===6?'':'<button data-step="-1" aria-label="上一组">‹</button><button data-step="1" aria-label="下一组">›</button>'}
     <button data-fold aria-label="收起">×</button></header>${body}`;
}
