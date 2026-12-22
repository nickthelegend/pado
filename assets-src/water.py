"""Periodic capillary normal and flow fields for the flood shader."""
import numpy as np
from PIL import Image
rng=np.random.default_rng(373)
y,x=np.indices((512,512))*np.pi/256
def octaves(count,frequency):
    return sum(np.sin(x*rng.integers(1,f+1)+y*rng.integers(-f,f+1)+rng.uniform(0,6.28)) for f in [frequency]*count)/np.sqrt(count)
a=octaves(18,4)
b=octaves(23,11)
h=octaves(20,7)*.65+octaves(30,29)*.32+octaves(36,64)*.085
def pack(name,*channels):
    Image.fromarray((np.clip(np.stack(channels,axis=-1),0,1)*255).astype('uint8')).save('public/maps/'+name+'.png')
pack('rapids', .5+(np.roll(h,1,1)-h)*1.8,.5+(np.roll(h,1,0)-h)*1.8,.48+.23*a+.13*b+.17*h)
pack('current',.5+.21*a,.63+.12*b,.5+.16*b)
