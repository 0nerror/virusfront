"""Original Virusfront model kit and transparent orthographic sprite renderer.
Run: blender -b -t 6 -P source/build_models.py -- /path/to/kit
"""
import bpy, math, os, sys, json
from mathutils import Vector
from math import sin,cos,pi
from pathlib import Path
ROOT=Path(sys.argv[sys.argv.index('--')+1]) if '--' in sys.argv else Path.cwd()
RAW=ROOT/'raw'; RAW.mkdir(exist_ok=True)
for p in ('models','sprites','terrain','ui','vfx','docs'): (ROOT/p).mkdir(exist_ok=True)
# consistent workbench camera and material treatment
bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete(use_global=False)
scene=bpy.context.scene
bpy.ops.object.camera_add()
cam=bpy.context.object; cam.data.type='ORTHO'; scene.camera=cam
scene.render.engine='BLENDER_WORKBENCH'; scene.render.film_transparent=True
scene.render.image_settings.file_format='PNG'; scene.render.image_settings.color_mode='RGBA'
scene.render.resolution_percentage=100
sh=scene.display.shading; sh.light='STUDIO'; sh.studio_light='paint.sl'; sh.color_type='MATERIAL'
sh.show_shadows=True; sh.show_cavity=True; sh.cavity_type='BOTH'; sh.curvature_ridge_factor=1.5; sh.curvature_valley_factor=1.15; sh.cavity_ridge_factor=1.4; sh.cavity_valley_factor=1.15; sh.show_specular_highlight=True
scene.display.render_aa='8'; scene.view_settings.view_transform='Standard'
def mat(name,col,metal=.45,emit=0):
    m=bpy.data.materials.new(name); m.diffuse_color=(*col,1); m.use_nodes=True
    b=m.node_tree.nodes.get('Principled BSDF'); b.inputs['Base Color'].default_value=(*col,1); b.inputs['Metallic'].default_value=metal; b.inputs['Roughness'].default_value=.32
    b.inputs['Emission Color'].default_value=(*col,1); b.inputs['Emission Strength'].default_value=emit
    return m
steel=mat('gunmetal',(.075,.10,.15),.8); silver=mat('machined silver',(.52,.62,.71),.75); gold=mat('copper contacts',(.70,.32,.075),.7); dark=mat('charcoal rubber',(.025,.035,.047),.15)
pals={}
for nm,a,b,c in [
('system_defense',(.055,.20,.53),(.52,.72,.92),(.025,.84,1)),
('virulence',(.49,.035,.055),(.24,.075,.10),(1,.12,.055)),
('lockdown',(.29,.085,.07),(.53,.23,.13),(1,.32,.035)),
('phantom',(.22,.075,.45),(.36,.22,.58),(.83,.15,1)),
('zero_day',(.14,.14,.22),(.38,.29,.50),(.90,.15,1)),
('terrain',(.04,.13,.17),(.14,.25,.28),(.05,.73,.76))]:
    pals[nm]=(mat(nm+' armor',a,.6),mat(nm+' trim',b,.65),mat(nm+' energy',c,.22,2.8))
P,T,E=pals['system_defense']; root=None; animated=[]; registry=[]
def use(f): global P,T,E; P,T,E=pals[f]
def attach(o,par=None):
    o.parent=par or root; return o
def surf(o,m):
    o.data.materials.append(m); return o
def bevel(o,width=.04,seg=2):
    mod=o.modifiers.new('machined edges','BEVEL'); mod.width=width; mod.segments=seg
    mod=o.modifiers.new('weighted corners','WEIGHTED_NORMAL')
def box(loc,dim,m=None,rot=(0,0,0),par=None,b=.04,name='Armor'):
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc,rotation=rot); o=bpy.context.object;o.name=name;o.dimensions=dim
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True);bevel(o,b);surf(o,m or P);return attach(o,par)
def cyl(loc,r,depth,m=None,rot=(0,0,0),verts=16,par=None,name='Cylinder',be=.02):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts,radius=r,depth=depth,location=loc,rotation=rot);o=bpy.context.object;o.name=name
    if be: bevel(o,be)
    surf(o,m or P);return attach(o,par)
def ball(loc,dim,m=None,par=None,name='Sensor'):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16,ring_count=8,location=loc);o=bpy.context.object;o.name=name;o.scale=dim
    for q in o.data.polygons:q.use_smooth=True
    surf(o,m or P);return attach(o,par)
def torus(loc,major,minor,m=None,rot=(0,0,0),par=None):
    bpy.ops.mesh.primitive_torus_add(major_segments=24,minor_segments=8,location=loc,rotation=rot,major_radius=major,minor_radius=minor);o=bpy.context.object;surf(o,m or E);return attach(o,par)
def cone(loc,r1,r2,depth,m=None,rot=(0,0,0),par=None,verts=8):
    bpy.ops.mesh.primitive_cone_add(vertices=verts,radius1=r1,radius2=r2,depth=depth,location=loc,rotation=rot);o=bpy.context.object;bevel(o,.025);surf(o,m or P);return attach(o,par)
def joint(loc,name,par=None):
    o=bpy.data.objects.new(name,None);scene.collection.objects.link(o);o.location=loc;return attach(o,par)
def strut(a,b,r,m=None,par=None):
    a,b=Vector(a),Vector(b); d=b-a
    return cyl((a+b)/2,r,d.length,m,d.to_track_quat('Z','Y').to_euler(),10,par,be=.012)
def wing(points,z,thick,m=None,par=None):
    n=len(points); v=[(x,y,z+sgn*thick/2) for sgn in (-1,1) for x,y in points]
    fs=[tuple(reversed(range(n))),tuple(range(n,n*2))]+[(i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n)]
    mesh=bpy.data.meshes.new('wing');mesh.from_pydata(v,[],fs);mesh.update();o=bpy.data.objects.new('Swept plating',mesh);scene.collection.objects.link(o);bevel(o,.022);surf(o,m or P);return attach(o,par)
def vents(cx,cy,z,n=4,par=None):
    for i in range(n): box((cx+(i-(n-1)/2)*.12,cy,z),(.075,.32,.045),steel,par=par,b=.009)
def lightbar(loc,dim,par=None):return box(loc,dim,E,par=par,b=.012,name='Energy strip')
def gun(loc,l=.74,r=.11,par=None):
    x,y,z=loc;g=joint(loc,'WeaponPivot',par)
    box((0,0,0),(.33,.37,.3),steel,par=g)
    box((0,-.19,0),(.27,.35,.25),P,par=g)
    cyl((0,-l/2-.1,0),r,l,silver,(pi/2,0,0),par=g)
    for j in [.23,l-.01]:cyl((0,-j,0),r*1.3,.12,steel,(pi/2,0,0),par=g)
    cyl((0,-l-.12,0),r*.78,.045,E,(pi/2,0,0),par=g)
    lightbar((0,-.08,.17),(.19,.24,.04),g)
    animated.append(('gun',g,g.location.copy()));return g
def wheel(loc,r=.32,par=None):
    x,y,z=loc; w=joint(loc,'Wheel',par);cyl((0,0,0),r,.22,dark,(0,pi/2,0),20,w)
    cyl((.125,0,0),r*.66,.035,silver,(0,pi/2,0),12,w);cyl((-.125,0,0),r*.66,.035,silver,(0,pi/2,0),12,w)
    for s in [-1,1]:cyl((s*.151,0,0),r*.32,.035,E,(0,pi/2,0),12,w)
    animated.append(('wheel',w,w.location.copy()))
def bot(kind):
    heavy=kind in ('firewall_trooper','rootkit_hunter'); repair=kind=='patch_bot'; scale=1.1 if heavy else .9
    body=joint((0,0,1.0),'Torso'); animated.append(('body',body,body.location.copy()))
    box((0,0,.15),(.76*scale,.58,.64),P,par=body,b=.11)
    box((0,-.34,.19),(.49*scale,.13,.32),T,par=body,b=.055)
    lightbar((0,-.42,.2),(.30,.045,.07),body)
    box((0,.33,.11),(.50,.20,.55),steel,par=body)
    for x in [-.20,.20]:cyl((x,.45,.09),.08,.42,E,par=body)
    ball((0,-.04,.65),(.29,.25,.26),steel,body,'Helmet')
    box((0,-.08,.71),(.46,.38,.24),P,par=body,b=.055)
    lightbar((0,-.29,.67),(.35,.055,.085),body)
    for s in (-1,1):
        x=s*.49*scale
        arm=joint((x,0,.29),'Arm_L' if s<0 else 'Arm_R',body)
        ball((0,0,0),(.24,.27,.24),T,arm)
        box((s*.07,0,-.22),(.28,.30,.32),P,par=arm,b=.065)
        box((s*.07,-.09,-.39),(.28,.34,.27),steel,par=arm,b=.045)
        animated.append(('arm'+str(s),arm,arm.location.copy()))
        hip=joint((s*.235,0,.88),'Hip_'+str(s))
        box((0,0,-.18),(.30,.35,.37),P,par=hip,b=.055)
        ball((0,-.04,-.38),(.16,.17,.16),silver,hip)
        shin=joint((0,0,-.37),'Knee_'+str(s),hip)
        box((0,.025,-.19),(.29,.34,.34),T,par=shin,b=.045)
        box((0,-.12,-.44),(.36,.51,.17),steel,par=shin,b=.035)
        lightbar((0,-.24,-.35),(.21,.095,.045),shin)
        animated.append(('leg'+str(s),hip,hip.location.copy()));animated.append(('knee'+str(s),shin,shin.location.copy()))
    if repair:
        for s in [-1,1]:
            strut((s*.48,-.14,1.03),(s*.60,-.68,.83),.09,silver)
            for q in [-1,1]:strut((s*.60,-.68,.83),(s*.60+q*.14,-.89,.83),.065,E)
    else:
        gun((.57,-.27,1.06),.85 if heavy else .66,.125 if heavy else .089)
        if heavy: box((-.61,-.22,1.14),(.26,.55,.67),P,b=.07);lightbar((-.62,-.52,1.14),(.21,.055,.43))
        if kind=='rootkit_hunter':gun((-.44,-.03,1.56),.6,.075)
def tank(kind):
    heavy=kind in ('sandbox_unit','ddos_sinkhole','cipher_siege','encryptor','zero_titan')
    wide=1.06 if heavy else .81; long=1.09 if heavy else .88
    box((0,0,.42),(wide*1.7,long*1.8,.5),steel,b=.12)
    box((0,-.05,.73),(wide*1.28,long*1.45,.44),P,b=.12)
    for s in [-1,1]:
        for yy in [-long*.68,0,long*.68]:wheel((s*wide*.75,yy,.32),.32 if heavy else .28)
        box((s*wide*.74,0,.66),(.33,long*1.76,.24),T,b=.07);lightbar((s*wide*.74,-long*.56,.80),(.19,.35,.045))
        for y in [-.32,.0,.32]:box((s*wide*.89,y,.59),(.07,.14,.12),gold,b=.01)
    vents(0,long*.49,1.0,5)
    box((0,-long*.69,.79),(wide*1.1,.18,.20),T,b=.055);lightbar((0,-long*.82,.78),(wide*.78,.055,.085))
    if kind in ('port_scanner','data_miner'):
        cyl((0,.12,1.01),.37,.20,steel)
        if kind=='port_scanner':
            strut((0,.1,1.0),(0,.1,1.51),.075);dish=joint((0,.1,1.51),'Scanner');cyl((0,0,0),.40,.11,T,(pi/3,0,0),20,dish);torus((0,-.04,.04),.27,.035,E,(pi/3,0,0),dish);animated.append(('rotor',dish,dish.location.copy()))
        else:
            for s in [-1,1]:
                strut((s*.32,-.58,.8),(s*.55,-1.0,.45),.13,silver);cone((s*.55,-1.08,.43),.17,.03,.40,gold,(pi/2,0,0))
            cyl((0,.27,1.05),.26,.36,E);torus((0,.27,1.26),.22,.038,T)
    elif kind=='ddos_sinkhole':
        cyl((0,.16,1.05),.50,.23,steel);cyl((0,.17,1.33),.44,.26,P,(pi/3,0,0),24);torus((0,.10,1.41),.40,.065,E,(pi/3,0,0));gun((0,-.32,1.07),.78,.14)
    elif kind=='sandbox_unit':
        cyl((0,0,1.08),.44,.23,P);ball((0,0,1.20),(.39,.39,.28),E);torus((0,0,1.14),.48,.065,T)
    else:
        cyl((0,.10,1.07),.47,.24,P,verts=8);gun((0,-.20,1.14),1.0 if heavy else .76,.16 if heavy else .11)
        if heavy:gun((-.43,-.16,1.03),.78,.10)
def air(kind):
    big=kind in ('zero_wraith','phantom_manta');z=.83
    body=joint((0,0,z),'FlightBody');animated.append(('hover',body,body.location.copy()))
    wing([(-.31,-.93),(0,-1.35),(.31,-.93),(.50,.68),(0,.94),(-.50,.68)],0,.26,P,body)
    ball((0,-.23,.19),(.21,.45,.16),E,body)
    for s in [-1,1]:
        wing([(s*.25,-.6),(s*1.26,.22),(s*1.42,.67),(s*.51,.54)],-.05,.15,T,body)
        wing([(s*.34,-.40),(s*1.18,.27),(s*.93,.33),(s*.43,.06)],.045,.035,P,body)
        box((s*.56,.40,0),(.29,.65,.27),steel,par=body,b=.055);cyl((s*.56,.76,0),.13,.16,E,(pi/2,0,0),12,body)
        gun((s*.78,.03,-.06),.48,.065,body)
    if big: wing([(-.25,.20),(0,.97),(.25,.20)],.34,.16,T,body)
def drone(kind):
    big=kind=='quarantine_drone'; z=.88
    bob=joint((0,0,z),'DroneBody');animated.append(('hover',bob,bob.location.copy()))
    ball((0,0,0),(.43,.44,.43),P,bob)
    torus((0,0,.05),.44,.065,T,par=bob);ball((0,-.38,.03),(.25,.10,.22),E,bob);torus((0,-.40,.03),.22,.035,silver,(pi/2,0,0),bob)
    for i in range(4):
        a=i*pi/2+pi/4; x,y=.58*cos(a),.58*sin(a)
        strut((0,0,0),(x,y,0),.09,steel,bob);cyl((x,y,-.06),.17,.23,T,par=bob);cyl((x,y,-.20),.10,.06,E,par=bob)
    if big:torus((0,0,-.36),.52,.045,E,par=bob)
def spider(kind):
    big=kind in ('infection_brood','rootkit_stalker','zero_hydra');z=.79 if big else .59
    body=joint((0,0,z),'Carapace');animated.append(('body',body,body.location.copy()))
    ball((0,.06,0),(.53,.63,.36),P,body);ball((0,-.42,.03),(.34,.33,.25),T,body)
    for x in [-.14,.14]:ball((x,-.69,.075),(.084,.055,.074),E,body)
    for s in [-1,1]:
        for j,y in enumerate([-.40,0,.39]):
            hip=joint((s*.36,y,z-.05),'Limb_'+str(s)+'_'+str(j))
            end=(s*(.59 if big else .48),(-.22 if j==0 else .2 if j==2 else 0),.18)
            strut((0,0,0),end,.105,P,hip);ball(end,(.13,.13,.13),T,hip)
            foot=(s*(.76 if big else .67),end[1]+.12,-z+.10);strut(end,foot,.075,steel,hip);cone((foot[0],foot[1],foot[2]+.04),.10,.02,.20,E,par=hip)
            animated.append(('spider'+str(s*j+s),hip,hip.location.copy()))
    for y in [-.19,.11,.36]: cone((0,y,.34),.14,.025,.32,T,par=body)
def platform(size=2.5):
    box((0,0,.12),(size,size,.24),steel,b=.09);box((0,0,.26),(size*.94,size*.94,.12),T,b=.035)
    for s in [-1,1]:
        for t in [-1,1]:
            box((s*size*.40,t*size*.40,.35),(.28,.28,.14),gold,b=.025)
            lightbar((s*size*.40,t*size*.40,.43),(.20,.20,.045))
def building(kind):
    size=3.0 if kind in ('command_kernel','infection_core','ransom_vault','phantom_gateway','zero_nexus') else 2.65
    platform(size)
    # functional distinct silhouettes
    if kind in ('command_kernel','infection_core','ransom_vault','phantom_gateway','zero_nexus'):
        cone((0,0,.75),1.13,.83,.82,P,verts=8);cyl((0,0,1.37),.80,.47,steel,verts=12);torus((0,0,1.62),.72,.09,E);cone((0,0,1.85),.64,.31,.50,T,verts=8);ball((0,0,2.16),(.27,.27,.24),E)
        for i in range(8):
            a=i*pi/4; x,y=1.0*cos(a),1.0*sin(a)
            box((x,y,.75),(.28,.40,.75),T,(0,0,a),b=.055);strut((x,y,1.15),(.55*cos(a),.55*sin(a),1.65),.07,gold)
    elif kind in ('packet_factory','sandbox_facility','security_operations_center'):
        box((0,.17,.87),(2.04,1.77,1.10),P,b=.15)
        box((0,-.81,.70),(1.12,.36,.71),steel,b=.045);box((0,-1.03,.70),(.75,.055,.51),dark,b=.025)
        for x in [-.57,.57]:lightbar((x,-1.01,.77),(.10,.07,.60))
        box((0,.05,1.48),(1.87,1.50,.26),T,b=.07)
        for x in [-.64,.64]:
            cyl((x,.58,1.68),.24,.25,steel);torus((x,.58,1.82),.18,.045,E)
        vents(0,.12,1.65,5)
        if kind=='sandbox_facility':ball((0,-.23,1.75),(.48,.48,.30),E);torus((0,-.23,1.74),.50,.045,T)
        if kind=='security_operations_center':box((0,-.13,1.75),(1.07,.40,.36),steel);lightbar((0,-.36,1.76),(.85,.06,.23))
    elif kind=='firewall_array':
        cyl((0,0,.56),.91,.56,P,verts=8);cyl((0,0,1.01),.68,.34,T,verts=12)
        gun((-.31,-.08,1.31),.85,.14);gun((.31,-.08,1.31),.85,.14);torus((0,0,.94),.64,.05,E)
    elif kind in ('cpu_cluster','memory_extractor'):
        for x in [-.58,0,.58]:
            box((x,0,.85),(.46,1.66,.93),P,b=.06);box((x,-.83,.86),(.36,.12,.70),steel,b=.03)
            for j in range(5):lightbar((x,-.91,.56+j*.14),(.27,.045,.045))
            box((x,0,1.35),(.43,1.57,.10),T,b=.02)
        for y in [-.80,.80]:box((0,y,1.48),(1.73,.13,.12),gold,b=.025)
    elif kind in ('network_relay','threat_intelligence_hub'):
        cone((0,0,.61),.85,.49,.55,P,verts=8);cyl((0,0,1.13),.24,.76,T);torus((0,0,1.5),.34,.055,E);cyl((0,0,1.77),.09,.55,silver)
        for a in [0,pi/2,pi,3*pi/2]:strut((0,0,1.50),(.68*cos(a),.68*sin(a),1.75),.09,steel);ball((.68*cos(a),.68*sin(a),1.75),(.13,.13,.13),E)
        ball((0,0,2.08),(.14,.14,.16),E)
    else:
        cyl((0,0,.68),.87,.68,P,verts=8);cyl((0,0,1.15),.64,.36,steel);torus((0,0,1.29),.60,.075,E);ball((0,0,1.59),(.50,.50,.48),T);torus((0,0,1.64),.52,.045,E,(pi/2,0,0))
def terrain(kind):
    if kind in ('circuit_tile','highway_tile','corruption_tile','security_tile'):
        box((0,0,.06),(2.8,2.8,.12),P,b=.025)
        for i in [-1,0,1]:
            box((i*.85,0,.135),(.025,2.7,.025),gold,b=.004);box((0,i*.85,.135),(2.7,.025,.025),gold,b=.004)
        for i in [-1,1]:
            lightbar((i*.32,0,.145),(.055,2.78,.035));lightbar((0,i*.32,.145),(2.78,.055,.035))
        if kind=='highway_tile':
            box((0,0,.16),(1.14,2.77,.08),steel,b=.015)
            for i in [-.42,.42]:lightbar((i,0,.21),(.07,2.78,.035))
        if kind=='corruption_tile':
            for i in range(8):
                a=i*pi/4;strut((0,0,.18),(1.2*cos(a),1.2*sin(a),.19),.035,E)
                ball((.9*cos(a),.9*sin(a),.24),(.13,.13,.10),E)
        if kind=='security_tile': torus((0,0,.19),.67,.045,E)
    elif kind=='processor_node':
        platform(2.5);box((0,0,.51),(1.73,1.73,.40),P,b=.08);box((0,0,.77),(1.28,1.28,.14),silver,b=.035);lightbar((0,0,.86),(.94,.94,.045))
        for i in range(7):
            t=(i-3)*.24
            for s in [-1,1]:box((s*1.04,t,.39),(.37,.09,.12),gold,b=.01);box((t,s*1.04,.39),(.09,.37,.12),gold,b=.01)
    elif kind in ('memory_bank','server_rack'):
        platform(2.5)
        for x in [-.70,0,.70]:
            box((x,0,.98),(.55,1.80,1.40),steel,b=.055)
            for j in range(5):box((x,-.91,.47+j*.25),(.46,.09,.17),P,b=.02);lightbar((x,-.97,.47+j*.25),(.32,.045,.06))
            box((x,0,1.74),(.48,1.70,.13),T,b=.025)
    elif kind=='capacitor':
        platform(1.65)
        for x in [-.36,.36]:cyl((x,0,.97),.29,1.25,P,verts=20);torus((x,0,1.59),.23,.05,gold);lightbar((x,0,1.64),(.34,.08,.04))
    elif kind=='cooling_fan':
        platform(2.5);cyl((0,0,.46),1.03,.20,steel,verts=32);torus((0,0,.60),.90,.075,T);cyl((0,0,.64),.22,.18,E)
        for i in range(7):
            a=i*2*pi/7;box((.49*cos(a),.49*sin(a),.62),(.58,.22,.08),silver,(0,0,a+.5),b=.025)
    else:
        platform(2.1);box((0,0,.65),(1.62,.63,.75),steel);lightbar((0,-.34,.78),(1.45,.065,.10))
def distinctive(id,typ,faction):
    if typ=='unit':
        if id=='spam_blocker':
            for x in [-.35,.35]: box((x,.38,1.34),(.12,.18,.30),gold,b=.018)
        elif id=='firewall_trooper':
            box((-.69,-.40,1.10),(.30,.12,.73),steel,b=.05)
            for z in [.84,1.08,1.32]:lightbar((-.69,-.48,z),(.22,.045,.07))
        elif id=='rootkit_hunter':
            strut((0,.42,1.51),(0,.45,2.05),.035,silver);ball((0,.45,2.05),(.07,.07,.07),E)
        elif id=='worm_runner':
            for y in [.42,.72,.95]:ball((0,y,.49),(.25,.29,.20),P);cone((0,y,.76),.10,.012,.25,T)
        elif id=='infection_brood':
            for side in [-1,1]:
                for y in [-.14,.28]:cone((side*.43,y,1.28),.17,.015,.55,T,(0,side*.37,0))
                strut((side*.26,-.49,.77),(side*.48,-.91,.56),.10,P)
        elif id=='malware_spore':
            for i in range(8):
                a=i*pi/4;cone((.48*cos(a),.48*sin(a),1.15),.10,.01,.33,T,(.35*sin(a),.35*cos(a),0))
        elif id=='encryptor':
            for side in [-1,1]:box((side*.89,-.22,.92),(.31,1.13,.40),P,b=.09);lightbar((side*.90,-.40,1.14),(.18,.45,.04))
        elif id=='cipher_siege':
            gun((.36,.07,1.51),1.25,.16);box((0,.53,1.27),(1.1,.58,.48),P,b=.09)
        elif id=='ransom_drone':
            box((0,0,1.25),(.57,.58,.25),P,b=.09);lightbar((0,-.32,1.25),(.35,.06,.14))
        elif id=='rootkit_stalker':
            for s in [-1,1]:strut((s*.22,-.53,.70),(s*.63,-.99,.50),.077,T);cone((s*.63,-1.02,.48),.09,.012,.28,E,(pi/2,0,0))
        elif id=='phantom_manta':
            for s in [-1,1]:wing([(s*.67,.08),(s*1.49,-.08),(s*1.61,.80),(s*.79,.57)],.86,.12,T)
        elif id=='trojan_probe':
            strut((0,0,1.20),(0,0,1.75),.055,T);ball((0,0,1.79),(.18,.18,.13),E)
        elif id=='zero_hydra':
            for s in [-1,1]:ball((s*.32,-.36,1.22),(.23,.28,.22),T);lightbar((s*.32,-.62,1.25),(.19,.06,.10))
        elif id=='zero_titan':
            for s in [-1,1]:gun((s*.55,-.05,1.50),.95,.13);box((s*.60,.35,1.2),(.43,.75,.60),T)
        elif id=='zero_wraith':
            for s in [-1,1]:wing([(s*.12,.37),(s*.51,.93),(s*.79,.61),(s*.49,.38)],1.16,.15,E)
    elif typ=='building':
        if id=='threat_intelligence_hub':
            cyl((0,0,1.84),.61,.15,T,(pi/3,0,0),24);torus((0,-.06,1.88),.49,.065,E,(pi/3,0,0));cyl((0,-.17,1.96),.12,.30,silver,(pi/3,0,0))
        elif id=='infection_core':
            for i in range(6):
                a=i*pi/3;cone((1.03*cos(a),1.03*sin(a),1.62),.23,.018,1.05,P,(.24*sin(a),-.24*cos(a),0))
        elif id=='ransom_vault':
            for s in [-1,1]:box((s*.83,0,1.03),(.50,2.14,1.25),steel,b=.11);lightbar((s*.83,-1.12,1.07),(.28,.05,.90))
        elif id=='phantom_gateway':
            torus((0,0,2.05),.73,.12,T,(pi/2,0,0));torus((0,0,2.05),.60,.06,E,(pi/2,0,0))
        elif id=='zero_nexus':
            for i in range(4):
                a=i*pi/2;cone((1.02*cos(a),1.02*sin(a),1.79),.19,.035,1.55,T)
        elif id=='cpu_cluster':
            for x in [-.58,0,.58]:cyl((x,0,1.56),.19,.21,E,verts=8)
        elif id=='memory_extractor':
            for x in [-.58,0,.58]:box((x,0,1.56),(.36,1.0,.26),steel);lightbar((x,0,1.71),(.24,.78,.06))
    elif typ=='terrain':
        if id=='server_rack':
            for x in [-.70,0,.70]:
                box((x,.15,1.86),(.48,.54,.12),gold,b=.018)
                cyl((x,.16,1.96),.16,.14,steel)
                torus((x,.16,2.04),.11,.025,E)
        elif id=='memory_bank':
            for x in [-.70,0,.70]:
                for y in [-.48,0,.48]:box((x,y,1.87),(.36,.28,.14),E,b=.025)
exec(compile((ROOT/'source'/'motherboard_art.py').read_text(), 'motherboard_art.py', 'exec'))

def clear():
    bpy.ops.object.select_all(action='DESELECT')
    for o in list(scene.objects):
        if o!=cam: bpy.data.objects.remove(o,do_unlink=True)
def pose(state,i,n):
    t=2*pi*i/max(n,1)
    root.location=(0,0,0);root.rotation_euler=(0,0,0)
    if state=='attack' and any(tag.startswith('spider') for tag,_,_ in animated):
        root.location.y=-.15*sin(pi*i/max(n-1,1))
    for tag,o,base in animated:
        o.location=base;o.rotation_euler=(0,0,0)
        if state=='move':
            if tag.startswith('leg'):o.rotation_euler.x=.31*sin(t+(pi if tag.endswith('-1') else 0))
            elif tag.startswith('knee'):o.rotation_euler.x=-.38*max(0,sin(t+(pi if tag.endswith('-1') else 0)))
            elif tag.startswith('arm'):o.rotation_euler.x=-.23*sin(t+(pi if tag.endswith('-1') else 0))
            elif tag=='body':o.location.z+=.04*cos(2*t)
            elif tag.startswith('spider'):o.rotation_euler.y=.17*sin(t+float(tag[6:])*pi/2);o.rotation_euler.z=.16*cos(t+float(tag[6:])*pi/2)
            elif tag=='wheel':o.rotation_euler.x=t
            elif tag=='hover':o.location.z+=.045*sin(t);o.rotation_euler.y=.05*cos(t)
            elif tag=='rotor':o.rotation_euler.z=t
        if state=='attack':
            if tag=='gun':o.location.y+=.13*sin(pi*i/max(n-1,1))
            if tag=='body':o.rotation_euler.x=-.065*sin(pi*i/max(n-1,1))
    bpy.context.view_layer.update()
def export(id):
    pose('idle',0,1)
    bpy.ops.object.select_all(action='DESELECT')
    for o in scene.objects:
        if o!=cam:o.select_set(True)
    bpy.context.view_layer.objects.active=root
    bpy.ops.export_scene.gltf(filepath=str(ROOT/'models'/f'{id}.glb'),export_format='GLB',use_selection=True,export_apply=True,export_animations=False)
def render(id,typ,faction,kind,render_anim):
    global root,animated
    clear();use(faction);animated=[];root=bpy.data.objects.new(id,None);scene.collection.objects.link(root)
    if typ=='unit':unit_board(id)
    elif typ=='building':building_board(id)
    else:terrain_board(id)
    if '--states' not in sys.argv:export(id)
    cell=128 if typ=='unit' else 256
    # 36 px per world unit (128/3.55 or 256/7.11); anchor at 0.77 and 0.73 respectively
    # Orthographic camera points at height above floor; fixed anchor per cell.
    scale=cell/36; anchor=(.66 if kind=='spider' else .77) if typ=='unit' else .73
    # camera target is offset along camera up from origin so origin projects below center
    scene.render.resolution_x=cell;scene.render.resolution_y=cell
    cam.data.ortho_scale=scale
    directions=8 if typ=='unit' else 1
    specs={'idle':1,'move':4,'attack':3} if typ=='unit' and render_anim else {'idle':1}
    if typ=='unit' and not render_anim: specs={'idle':1,'attack':3} if kind in ('tank','air') else {'idle':1,'move':4}
    if typ=='terrain': specs={'idle':1}
    for state,n in specs.items():
        if '--states' in sys.argv and state not in sys.argv[sys.argv.index('--states')+1].split(','):continue
        for d in range(directions):
            # raw camera order S, SW, W, NW, N, NE, E, SE; packer reverses it
            a=d*pi/4
            offset=Vector((sin(a)*8,-cos(a)*8,5.65685)) if typ=='unit' else Vector((7,-7,7))
            look=(-offset).to_track_quat('-Z','Y'); up=look@Vector((0,1,0))
            target=up*(anchor-.5)*scale
            cam.location=offset+target;cam.rotation_euler=look.to_euler()
            for i in range(n):
                pose(state,i,n)
                scene.render.filepath=str(RAW/f'{id}__{state}__{d}__{i}.png');bpy.ops.render.render(write_still=True)
    registry[:]=[r for r in registry if r['id']!=id]
    registry.append(dict(id=id,type=typ,faction=faction,model=f'models/{id}.glb',cell=cell,anchor=[.5,anchor],directions=directions,animations=specs,kind=kind,pixelsPerWorldUnit=36))
    (ROOT/'source'/'render_registry.json').write_text(json.dumps(registry,indent=2))
    print('COMPLETED',id,flush=True)
units={'system_defense':[
('spam_blocker','bot',1),('firewall_trooper','bot',1),('port_scanner','tank',0),('umbrella_interceptor','air',1),('quarantine_drone','drone',0),('patch_bot','bot',1),('packet_sniffer','spider',1),('sandbox_unit','tank',0),('rootkit_hunter','bot',1),('ddos_sinkhole','tank',0),('data_miner','tank',0)],
'virulence':[('worm_runner','spider',1),('infection_brood','spider',1),('malware_spore','drone',0)],
'lockdown':[('encryptor','tank',0),('cipher_siege','tank',0),('ransom_drone','drone',0)],
'phantom':[('rootkit_stalker','spider',1),('phantom_manta','air',1),('trojan_probe','drone',0)],
'zero_day':[('zero_hydra','spider',1),('zero_titan','tank',0),('zero_wraith','air',1)]}
buildings=['command_kernel','cpu_cluster','memory_extractor','packet_factory','firewall_array','security_operations_center','network_relay','sandbox_facility','encryption_node','threat_intelligence_hub']
only=set(sys.argv[sys.argv.index('--only')+1].split(',')) if '--only' in sys.argv else set()
if only and (ROOT/'source'/'render_registry.json').exists(): registry=json.loads((ROOT/'source'/'render_registry.json').read_text())
for faction,items in units.items():
    for id,kind,anim in items:
        if not only or id in only:render(id,'unit',faction,kind,anim)
for id in buildings:
    if not only or id in only:render(id,'building','system_defense','structure',0)
for id,fac in [('infection_core','virulence'),('ransom_vault','lockdown'),('phantom_gateway','phantom'),('zero_nexus','zero_day')]:
    if not only or id in only:render(id,'building',fac,'structure',0)
for id in ['circuit_tile','highway_tile','corruption_tile','security_tile','processor_node','memory_bank','server_rack','capacitor','cooling_fan','data_conduit']:
    if not only or id in only:render(id,'terrain','virulence' if id=='corruption_tile' else 'terrain','terrain',0)
