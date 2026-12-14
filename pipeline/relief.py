"""Optional offline relief texture generator. Run python -m pipeline.relief <etopo_cn.csv>."""
import json
import sys
import numpy as np
from PIL import Image
from .core.geo import Albers, R_EARTH_KM

world = json.load(open('web/data/world.json'))
p = world['projection']
a = Albers()
W,H = 2530,2200
y,x = np.ogrid[:H,:W]
x = (x+.5)*world['width']/W+p['min_x']-p['margin']
dy = a.rho0-p['max_y']-p['margin']+(y+.5)*world['height']/H
lon = np.degrees(a.lon0+np.arctan2(x,dy)/a.n)
lat = np.degrees(np.arcsin((a.c-(np.hypot(x,dy)*a.n/R_EARTH_KM)**2)/(2*a.n)))
dem = np.loadtxt(sys.argv[1],delimiter=',',skiprows=2,usecols=2).reshape(241,397)
u,v = np.clip((lon-70)*6,0,395.999),np.clip((lat-15)*6,0,239.999)
i,j = u.astype(int),v.astype(int)
def row(k):
    return dem[k,i]*(1-u+i)+dem[k,i+1]*(u-i)
z = np.maximum(50,row(j)*(1-v+j)+row(j+1)*(v-j)).astype('f')
del u,v,i,j,lon,lat
rng = np.random.default_rng(26)
def noise(step):
    return np.asarray(Image.fromarray(rng.standard_normal((H//step,W//step)).astype('f')).resize((W,H),Image.Resampling.BICUBIC))
# Synthetic grain below sample spacing, modulated by local relief.
rough = np.clip(np.hypot(*np.gradient(z))/80,0,1)
grain = noise(9)*65+noise(4)*32+noise(2)*15
surface = z+grain*(rough+.09)
gy,gx = np.gradient(surface)
light = (80+gx*.75+gy*.53)/np.sqrt(10000+gx*gx+gy*gy)
ambient = surface-np.asarray(Image.fromarray(surface).resize((150,130)).resize((W,H)))
tone = .54+.59*light+np.clip(ambient/1250,-.16,.13)
stops = [0,180,500,1100,1800,3000,4200,5000,5550,7000]
palette = np.array([[128,171,119],[107,156,102],[68,132,92],[129,158,98],[203,179,119],[174,133,92],[158,138,115],[188,181,164],[248,249,241],[255,255,255]])
rgb = np.stack([np.interp(surface,stops,c) for c in palette.T],axis=-1)
# Warm, dry basins of the northwest
dry = np.clip((1380-y)/410,0,1)*np.clip((1470-x)/400,0,1)*np.clip((3100-z)/1400,0,1)
rgb += dry[:,:,None]*([229,189,126]-rgb)
rgb = rgb*tone[:,:,None]+np.maximum(0,1-tone)[:,:,None]*[6,19,36]
Image.fromarray(np.clip(rgb,0,255).astype('uint8')).save('web/data/relief.webp',quality=91)
