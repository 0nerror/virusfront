"""Pack rendered frames, author VFX/UI textures, validate every output.
Run with Python 3, Pillow, NumPy: python source/package_assets.py /path/to/kit
"""
import json,sys,math,random,struct,hashlib
from pathlib import Path
from collections import Counter
import numpy as np
from PIL import Image,ImageDraw,ImageFont
root=Path(sys.argv[1]);raw=root/'raw';registry=json.loads((root/'source/render_registry.json').read_text())
dirs=['S','SE','E','NE','N','NW','W','SW']; manifest={'schemaVersion':1,'game':'Silicon Siege','spriteConvention':{'unitDirections':dirs,'layout':'direction rows, animation frame columns','origin':'top-left image coordinates','cellUnits':128,'cellStructures':256,'unitPixelsPerWorldUnit':36,'unitFacing':'screen heading relative to camera','glbFacing':'local +Z, Y-up','atlasFiltering':'nearest or linear without mipmaps; inset UVs half a pixel'},'assets':{},'vfx':{},'ui':{}}
stats={'modelCount':0,'atlasCount':0,'renderedFrameCount':0,'transparentFrames':0,'clippedFrames':[],'warnings':[]}
def pngcheck(im,desc,strict=True):
    assert im.mode=='RGBA',desc
    a=im.getchannel('A');ex=a.getextrema();assert ex==(0,255),(desc,ex)
    bb=a.getbbox();assert bb,desc
    if strict and (bb[0]==0 or bb[1]==0 or bb[2]==im.width or bb[3]==im.height):stats['clippedFrames'].append(desc)
    stats['transparentFrames']+=1
def glbcheck(path):
    with path.open('rb') as f:
        magic,v,length=struct.unpack('<4sII',f.read(12));assert (magic,v,length)==(b'glTF',2,path.stat().st_size),path
        l,t=struct.unpack('<II',f.read(8));assert t==0x4e4f534a;g=json.loads(f.read(l));assert len(g.get('meshes',[]))>0
    return {'meshes':len(g['meshes']),'nodes':len(g['nodes']),'materialCount':len(g['materials']),'embedded':not any('uri' in b for b in g.get('buffers',[]))}
for r in registry:
    id=r['id'];c=r['cell'];d=r['directions'];anims={}
    for state,n in r['animations'].items():
        atlas=Image.new('RGBA',(c*n,c*d))
        for row in range(d):
            rawdir=(-row)%8 if d==8 else 0
            for i in range(n):
                p=raw/f'{id}__{state}__{rawdir}__{i}.png';im=Image.open(p).convert('RGBA')
                assert im.size==(c,c),(p,im.size);pngcheck(im,p.name);atlas.paste(im,(c*i,c*row))
                stats['renderedFrameCount']+=1
        file=f'sprites/{id}_{state}.png'
        # Do not advertise multiframe atlases whose frames are identical in every direction.
        if n>1 and all(len({atlas.crop((i*c,row*c,(i+1)*c,(row+1)*c)).tobytes() for i in range(n)})==1 for row in range(d)):
            stats['warnings'].append(f'{id}/{state}: visually identical frames; omitted atlas and set idle fallback')
            (root/file).unlink(missing_ok=True)
            continue
        atlas.save(root/file,optimize=True);stats['atlasCount']+=1
        anims[state]={'texture':file,'columns':n,'rows':d,'framesPerDirection':n,'fps':{'idle':1,'move':8,'attack':10}[state],'loop':state in ('idle','move')}
    model=glbcheck(root/r['model']);stats['modelCount']+=1
    # idle fallback is explicit for wheeled, hovering and stationary assets
    if r['type']=='unit':
        fallback={'move':'idle' if 'move' not in anims else None,'attack':'idle' if 'attack' not in anims else None,'damage':'runtime hit flash + impact effect','death':'runtime shrink/fade + destruction effect'}
    elif r['type']=='building':fallback={'construction':'runtime build mask/scaffold','damage':'runtime tint + sparks','death':'runtime collapse/fade + destruction effect'}
    else:fallback={}
    manifest['assets'][id]={'id':id,'type':r['type'],'faction':r['faction'],'model':r['model'],'modelInfo':model,'frameWidth':c,'frameHeight':c,'anchor':{'x':r['anchor'][0],'y':r['anchor'][1]},'pixelsPerWorldUnit':r['pixelsPerWorldUnit'],'directions':dirs if d==8 else ['fixed'],'animations':anims,'runtimeFallbacks':{k:v for k,v in fallback.items() if v is not None}}
# Authored energy textures for runtime billboard sprites. RGB is straight-alpha; not a screenshot.
N=128
Y,X=np.mgrid[0:N,0:N];X=(X+.5-N/2)/(N/2);Y=(Y+.5-N/2)/(N/2);RR=np.hypot(X,Y);TH=np.arctan2(Y,X)
rng=np.random.default_rng(89)
def energy(name,frames,color,fn,fps,loop=False):
    a=Image.new('RGBA',(N*frames,N))
    for i in range(frames):
        t=i/max(1,frames-1); k=np.clip(fn(t,i),0,1); k=np.where(RR>.97,0,k);k[k<.008]=0
        glow=np.clip(k*1.6,0,1);rgb=np.zeros((N,N,3));c=np.array(color)/255
        for j in range(3):rgb[:,:,j]=255*np.clip(c[j]+(1-c[j])*np.maximum(0,(glow-.55)*1.6),0,1)
        ar=np.dstack([rgb,255*k]).astype('uint8')
        # ensure actual transparent pixels, avoid stray RGB in empty area
        ar[ar[:,:,3]==0,:3]=0
        im=Image.fromarray(ar,'RGBA');bb=im.getbbox();assert bb and im.getchannel('A').getextrema()[0]==0
        a.paste(im,(N*i,0))
    path=f'vfx/{name}.png';a.save(root/path,optimize=True)
    manifest['vfx'][name]={'texture':path,'frameWidth':N,'frameHeight':N,'columns':frames,'rows':1,'fps':fps,'loop':loop,'anchor':{'x':.5,'y':.5},'blend':'additive'}
def burst(t,i):
    r=.10+.68*t; ring=np.exp(-((RR-r)/(.055+.08*t))**2); core=np.exp(-(RR/(.12+.22*t))**2)
    rays=(.4+.6*np.cos(TH*7+i*.6)**6)*np.exp(-((RR-r*.8)/(.15+.07*t))**2);return np.clip((core*.85+ring*.72+rays*.43)*(1-.84*t),0,1)
energy('electrical_explosion',8,(255,102,16),burst,16)
energy('packet_impact',6,(35,188,255),burst,18)
energy('corruption_burst',8,(255,36,96),burst,14)
def ring(t,i):return np.exp(-((RR-(.2+.62*t))/.045)**2)*(.85-.57*t)*(0.70+.3*np.cos(TH*12+i)**4)
energy('shield_pulse',8,(40,164,255),ring,14)
energy('quarantine_field',8,(147,64,255),lambda t,i:np.exp(-((RR-.69)/.05)**2)*(.70+.25*np.sin(TH*12+i))+.32*np.exp(-((RR-.52)/.06)**2),12,True)
energy('repair_pulse',6,(65,255,133),ring,12)
energy('scanner_sweep',8,(27,234,255),lambda t,i:np.exp(-((RR-.25-.62*t)/.035)**2)*(.55+.38*np.cos(TH-2*math.pi*t)**8),12,True)
energy('data_transfer',6,(125,244,255),lambda t,i:np.exp(-((X/.22)**2+(Y/.61)**2))*(.60+.32*np.cos(Y*18-i*1.3)),12,True)
energy('plasma_bolt',4,(45,211,255),lambda t,i:np.exp(-((X/(.50+.04*i))**2+(Y/.095)**2))+.6*np.exp(-((X-.29)**2+Y**2)/.016),16,True)
energy('malware_bolt',4,(255,49,62),lambda t,i:np.exp(-((X/.46)**2+(Y/.10)**2))+.6*np.exp(-((X-.23)**2+Y**2)/.02),16,True)
energy('construction_sparks',6,(255,185,51),burst,14)
energy('engine_thruster',6,(50,193,255),lambda t,i:np.exp(-((X/(.13+.02*np.sin(i)))**2+((Y+.15)/.48)**2)),16,True)
# HUD symbols: original pixel-perfect 64x64 RGBA icons, no text.
def ui(name,color,draw):
    im=Image.new('RGBA',(64,64));d=ImageDraw.Draw(im)
    d.rounded_rectangle((3,3,60,60),9,fill=(13,25,40,245),outline=(38,92,121,255),width=2)
    d.line((11,7,53,7),fill=(80,152,185,255),width=1)
    draw(d,color);path=f'ui/{name}.png';im.save(root/path);manifest['ui'][name]=path
cyan=(74,220,255,255);gold=(255,185,64,255);green=(93,238,146,255);red=(255,75,90,255)
def cpu(d,c):
    d.rounded_rectangle((20,20,44,44),4,outline=c,width=3)
    d.rectangle((26,26,38,38),fill=c)
    for x in [24,32,40]:d.line((x,12,x,19),fill=c,width=3);d.line((x,45,x,52),fill=c,width=3);d.line((12,x,19,x),fill=c,width=3);d.line((45,x,52,x),fill=c,width=3)
def data(d,c):
    d.ellipse((17,13,47,25),fill=c);d.rectangle((17,19,47,45),outline=c,width=3);d.arc((17,33,47,48),0,180,fill=c,width=3);d.arc((17,22,47,37),0,180,fill=c,width=3);d.ellipse((17,39,47,51),outline=c,width=3)
def net(d,c):
    for x,y in [(32,18),(17,45),(47,45)]: d.ellipse((x-6,y-6,x+6,y+6),outline=c,width=3)
    d.line((28,24,20,39),fill=c,width=3);d.line((36,24,44,39),fill=c,width=3);d.line((23,45,41,45),fill=c,width=3)
def cross(d,c):
    d.ellipse((19,19,45,45),outline=c,width=3)
    for a in [(32,12,32,25),(32,39,32,52),(12,32,25,32),(39,32,52,32)]:d.line(a,fill=c,width=3)
def move(d,c):
    d.polygon([(17,25),(34,25),(34,15),(49,32),(34,49),(34,39),(17,39)],fill=c)
def stop(d,c):d.rounded_rectangle((18,18,46,46),4,fill=c)
def shield(d,c):d.polygon([(32,12),(48,18),(46,38),(32,52),(18,38),(16,18)],outline=c,width=3);d.line((32,18,32,45),fill=c,width=3)
def wrench(d,c):d.line((18,47,39,25),fill=c,width=8);d.arc((31,13,51,33),0,290,fill=c,width=5)
def build(d,c):d.polygon([(15,24),(32,14),(49,24),(49,44),(32,53),(15,44)],outline=c,width=3);d.line((15,24,32,34,49,24),fill=c,width=2);d.line((32,34,32,53),fill=c,width=2)
def research(d,c):d.line((20,15,20,47,47,47),fill=c,width=3);d.line((25,40,33,29,40,34,48,17),fill=c,width=3)
def patrol(d,c):d.arc((15,15,49,49),40,325,fill=c,width=4);d.polygon([(50,28),(46,16),(40,27)],fill=c)
for nm,col,fn in [('cpu',cyan,cpu),('data',green,data),('bandwidth',gold,net),('attack',red,cross),('move',cyan,move),('stop',red,stop),('hold',cyan,shield),('repair',green,wrench),('build',gold,build),('research',cyan,research),('patrol',cyan,patrol),('rally',gold,net),('scan',cyan,cross),('quarantine',(185,95,255,255),shield)]:ui(nm,col,fn)
# unit portraits are cropped to their static sprites but kept in a stable button frame.
for id,r in manifest['assets'].items():
    if r['type']!='unit':continue
    im=Image.open(root/r['animations']['idle']['texture']).crop((0,r['frameHeight'],r['frameWidth'],2*r['frameHeight']))
    im=im.crop(im.getbbox());im.thumbnail((52,51),Image.Resampling.LANCZOS)
    canvas=Image.new('RGBA',(64,64));dr=ImageDraw.Draw(canvas);dr.rounded_rectangle((3,3,60,60),8,fill=(13,25,40,255),outline=(46,104,132,255),width=2);canvas.alpha_composite(im,((64-im.width)//2,56-im.height))
    path=f'ui/unit_{id}.png';canvas.save(root/path);manifest['ui'][f'unit_{id}']=path
(root/'manifest.json').write_text(json.dumps(manifest,indent=2))
stats.update({'unitCount':sum(a['type']=='unit' for a in manifest['assets'].values()),'buildingCount':sum(a['type']=='building' for a in manifest['assets'].values()),'terrainCount':sum(a['type']=='terrain' for a in manifest['assets'].values()),'effectAtlases':len(manifest['vfx']),'uiIcons':len(manifest['ui'])})
(root/'docs/validation.json').write_text(json.dumps(stats,indent=2));print(json.dumps(stats,indent=2))
# contact sheet: actual atlas frames, not a generated representation.
fontpath='/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';boldpath='/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
f=ImageFont.truetype(fontpath,13);small=ImageFont.truetype(fontpath,11);title=ImageFont.truetype(boldpath,30);head=ImageFont.truetype(boldpath,17)
groups=[('System Defense', 'system_defense','unit'),('Virulence / Lockdown / Phantom / Zero Day','enemy','unit'),('Infrastructure','any','building'),('Motherboard terrain and props','any','terrain')]
width=1080; tilew=135; tileh=145; countcol=8
blocks=[]
for label,fa,typ in groups:
    a=[r for r in manifest['assets'].values() if r['type']==typ and (fa=='any' or (fa=='enemy' and r['faction']!='system_defense') or fa==r['faction'])]
    if typ=='unit':
        order=['system_defense','virulence','lockdown','phantom','zero_day'];a.sort(key=lambda r:order.index(r['faction']))
    blocks.append((label,a))
height=110+sum(44+math.ceil(len(a)/countcol)*tileh for _,a in blocks)+25
board=Image.new('RGB',(width,height),(10,20,32));d=ImageDraw.Draw(board);d.text((24,18),'SILICON SIEGE  /  RENDERED ASSET KIT',font=title,fill=(197,238,255));d.text((26,61),'Original 3D models and actual sprites · orthographic renders · prototype art direction',font=f,fill=(139,173,193))
y=95
for label,a in blocks:
    d.text((24,y),label.upper(),font=head,fill=(102,203,245));y+=28
    for i,r in enumerate(a):
        x=(i%countcol)*tilew+4;yy=y+(i//countcol)*tileh
        d.rounded_rectangle((x+4,yy+3,x+tilew-6,yy+tileh-5),8,fill=(17,31,46),outline=(35,60,82),width=1)
        c=r['frameWidth'];src=Image.open(root/r['animations']['idle']['texture']);idx=1 if r['type']=='unit' else 0
        im=src.crop((0,c*idx,c,c*(idx+1)));im=im.crop(im.getbbox());im.thumbnail((112,100),Image.Resampling.LANCZOS)
        board.paste(im,(x+(tilew-im.width)//2,yy+7+(100-im.height)//2),im)
        nm=r['id'].replace('_',' ').title();words=nm.split();lines=['']; 
        for word in words:
            if len(lines[-1]+' '+word)>18:lines.append(word)
            else:lines[-1]+=(' ' if lines[-1] else '')+word
        for j,line in enumerate(lines[:2]):d.text((x+tilew/2,yy+111+j*14),line,font=small,anchor='mt',fill=(218,230,240))
    y+=math.ceil(len(a)/countcol)*tileh+16
board.save(root/'docs/asset_preview.jpg',quality=94)
