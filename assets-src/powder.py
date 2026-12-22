"""Integrate self-shadowing through a turbulent density field into a lit powder sprite."""
import numpy as np
from PIL import Image
rng=np.random.default_rng(1708)
n=384
y,x=np.mgrid[-1:1:complex(n),-1:1:complex(n)].astype('f')
# Advect the smaller cells around the largest plume.
def noise(k):
    return np.asarray(Image.fromarray(rng.standard_normal((k,k)).astype('f')).resize((n,n), Image.Resampling.BICUBIC))
fields=[noise(i) for i in [7,14,26,51,93,166,277]]
cloud=sum(f*.58**i for i,f in enumerate(fields))
density=np.zeros_like(x)
for i in range(21):
    theta=i*2.39
    r=0 if i==0 else rng.uniform(.22,.58)
    width=.64 if i==0 else rng.uniform(.19,.41)
    dist=(x-r*np.cos(theta))**2+(y-r*np.sin(theta))**2
    density+=np.maximum(0,1-dist/width**2)**1.4
field=np.maximum(0,density+.35*cloud-.09)
field*=np.clip((.96-x*x-y*y)*3.8,0,1)
light=np.zeros_like(x)
for j in range(1,44):
    light+=np.roll(field, (j,-j//2),axis=(0,1))*.077
lit=.37+.6*np.exp(-light)+.068*fields[1]+.045*fields[3]+.03*fields[4]
alpha=1-np.exp(-field*2.05)
rgba=np.dstack((lit*.97,lit*.99,lit*1.07,alpha))
Image.fromarray(np.uint8(255*np.clip(rgba,0,1))).save('public/maps/powder.png')
