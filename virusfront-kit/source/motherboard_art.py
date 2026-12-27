"""Silicon Siege: board-native art direction. Executed by build_models.py.
All motifs are modeled geometry so the game's vertex-material baker retains them.
Coordinates use Blender Z-up, forward -Y. Existing runtime pivot names are retained.
"""
pcb=mat('solder mask jade',(.022,.15,.083),.35)
pcb_dark=mat('deep green laminate',(.011,.062,.037),.25)
ceramic=mat('black ceramic package',(.038,.047,.052),.25)
silk=mat('silkscreen ivory',(.66,.75,.65),.05)
solder=mat('tin solder',(.59,.64,.60),.85)
copper=mat('etched copper',(.67,.36,.12),.7)
die=mat('exposed silicon die',(.10,.34,.32),.65)
amber=mat('status amber',(.97,.40,.06),.1,.9)
redboard=mat('infected solder mask',(.125,.025,.035),.35)

def line(a,b,w,m,z=.19,par=None,h=.025):
    ax,ay=a;bx,by=b
    return box(((ax+bx)/2,(ay+by)/2,z),(math.hypot(bx-ax,by-ay)+w*.25,w,h),m,(0,0,math.atan2(by-ay,bx-ax)),par,b=.004)

def path(points,w,m,z=.19,par=None):
    for a,b in zip(points,points[1:]):line(a,b,w,m,z,par)

def via(x,y,z=.18,r=.07,par=None,m=copper):
    cyl((x,y,z),r,.027,m,verts=12,par=par,be=0)
    cyl((x,y,z+.016),r*.45,.015,ceramic,verts=10,par=par,be=0)

def pins(cx,cy,z,w,l,n=5,par=None,m=solder):
    for i in range(n):
        t=(i-(n-1)/2)*l/(n+.25)
        for s in [-1,1]:
            box((cx+s*(w/2+.095),cy+t,z),(.21,.063,.055),m,par=par,b=.009)
        t=(i-(n-1)/2)*w/(n+.25)
        for s in [-1,1]:
            box((cx+t,cy+s*(l/2+.095),z),(.063,.21,.055),m,par=par,b=.009)

def chip(cx,cy,z,w,l,h,par=None,body=ceramic,live=True,n=5):
    box((cx,cy,z+h/2),(w,l,h),body,par=par,b=.035)
    pins(cx,cy,z+.026,w,l,n,par)
    box((cx,cy,z+h+.018),(w*.73,l*.7,.04),die if live else steel,par=par,b=.012)
    if live:
        box((cx,cy,z+h+.047),(w*.43,l*.36,.027),E,par=par,b=.007)
    ball((cx-w*.36,cy-l*.37,z+h+.025),(.033,.033,.016),silk,par)

def board(w,l,z=.16,par=None,m=pcb):
    box((0,0,z),(w,l,.16),m,par=par,b=.035)
    for s in [-1,1]:
        for j in range(6):box((s*(w/2-.075),(j-2.5)*l/7,z+.092),(.12,.075,.022),copper,par=par,b=.005)
    for s in [-1,1]:
        via(s*(w/2-.12),l/2-.13,z+.1,.063,par)
        via(s*(w/2-.12),-l/2+.13,z+.1,.063,par)

def heat(cx,cy,z,w,l,h,par=None,m=solder,n=7):
    box((cx,cy,z+.07),(w,l,.14),steel,par=par,b=.018)
    for j in range(n):
        box((cx+(j-(n-1)/2)*w/n,cy,z+.14+h/2),(w/n*.47,l,h),m,par=par,b=.012)

def cap(x,y,z,r,h,par=None,m=steel):
    cyl((x,y,z+h/2),r,h,m,verts=16,par=par,be=.012)
    cyl((x,y,z+h+.015),r*.94,.04,solder,verts=16,par=par,be=.005)
    for a in [0,pi/2]:
        box((x,y,z+h+.038),(r*1.55,.023,.012),ceramic,(0,0,a),par,b=.002)
    box((x+r*.68,y,z+h/2),(.035,r*.7,h*.75),silk,par=par,b=.005)

def resistor(x,y,z=.19,a=0,par=None):
    box((x,y,z),(.23,.09,.065),ceramic,(0,0,a),par,b=.008)
    for s in [-1,1]:
        box((x+s*.095*cos(a),y+s*.095*sin(a),z),(.055,.093,.069),solder,(0,0,a),par,b=.006)

def pcb_base(size=2.5,infected=False):
    board(size,size,.12,m=redboard if infected else pcb)
    for s in [-1,1]:
        for t in [-1,1]:
            via(s*size*.42,t*size*.42,.23,.095)
            path([(s*size*.42,t*size*.32),(s*size*.27,t*size*.16),(s*size*.08,t*size*.16)],.045,copper,.215)

def shard(x,y,z,h=.48,par=None):
    cone((x,y,z+h/2),.22,.025,h,T,(.14,-.2,.24),par,verts=5)
    box((x,y,z+.12),(.21,.21,.10),E,rot=(0,0,.65),par=par,b=.009)

def cpu_package(large=False,infected=False):
    pcb_base(3.0 if large else 2.4,infected)
    chip(0,0,.24,1.7 if large else 1.38,1.7 if large else 1.38,.38,body=P if infected else ceramic,n=8)
    if large:
        # A sculptural integrated heat spreader with the silicon die exposed.
        for s in [-1,1]:
            heat(s*.72,0,.72,.42,1.48,.45,m=T,n=4)
            for y in [-.56,.56]:cap(s*1.11,y,.23,.16,.57,m=P)
        box((0,0,.74),(.85,.95,.19),solder,b=.045)
        box((0,0,.86),(.68,.75,.07),E,b=.018)
        for s in [-1,1]:
            path([(s*.15,-.36),(s*.15,-.12),(s*.29,.02),(s*.29,.34)],.04,solder,.91)

def memory_module(x,z=.26,par=None,m=pcb):
    # upright RAM PCB, exposed edge contacts and individual memory ICs
    box((x,0,z+.62),(.12,1.85,1.24),m,par=par,b=.022)
    for i in range(9):
        box((x,(i-4)*.18,z+.10),(.145,.11,.18),copper,par=par,b=.005)
    for s in [-1,1]:
        for y in [-.62,-.20,.22,.63]:
            box((x+s*.095,y,z+.68),(.11,.33,.62),ceramic,par=par,b=.012)
            box((x+s*.16,y,z+.79),(.025,.22,.11),E,par=par,b=.005)
    box((x,0,z+1.25),(.17,1.78,.08),solder,par=par,b=.012)

def terrain_board(kind):
    if kind in ('circuit_tile','highway_tile','corruption_tile','security_tile'):
        bad=kind=='corruption_tile'; road=kind=='highway_tile'; sec=kind=='security_tile'
        box((0,0,.045),(2.8,2.8,.09),redboard if bad else pcb_dark if road else pcb,b=.006)
        # routed 45-degree traces, with identical edge endpoints for a seamless repeat.
        for s in [-1,1]:
            for i in range(3):
                o=.18+i*.14
                pts=[(-1.4,s*o),(-.85,s*o),(-.52,s*(o+.33)),(.52,s*(o+.33)),(.85,s*o),(1.4,s*o)]
                path(pts,.047,copper if not bad else T,.106)
                if i==1:path(pts,.021,E,.126)
            for i in range(2):
                o=.22+i*.22
                pts=[(s*o,-1.4),(s*o,-1.03),(s*(o+.37),-.67),(s*(o+.37),.67),(s*o,1.03),(s*o,1.4)]
                path(pts,.04,copper if not bad else T,.113)
                via(s*(o+.37),-.67,.13,.063,m=E if bad else copper)
                via(s*(o+.37),.67,.13,.063,m=E if bad else copper)
        for s in [-1,1]:
            for t in [-1,1]:
                for j in range(3):resistor(s*(.98+j*.12),t*1.08,.15,pi/2)
        # subtle flat silkscreen registration marks, test pads
        for s in [-1,1]:
            for t in [-1,1]:
                path([(s*1.25,t*.83),(s*1.25,t*.72),(s*1.12,t*.72)],.022,silk,.135)
        if road:
            box((0,0,.14),(.80,2.8,.055),ceramic,b=.008)
            for x in [-.31,-.17,.17,.31]:path([(x,-1.4),(x,1.4)],.038,copper,.18)
            for y in [-1.0,-.5,0,.5,1.0]:box((0,y,.18),(.13,.27,.014),E,b=.005)
        elif sec:
            for s in [-1,1]:
                path([(s*.75,-.62),(s*.75,.62),(s*.45,.92)],.06,silk,.155)
                path([(s*.57,-.44),(s*.57,.48)],.04,E,.16)
        elif bad:
            for i in range(8):
                a=i*pi/4
                path([(0,0),(.28*cos(a),.28*sin(a)),(.96*cos(a+.15),.96*sin(a+.15))],.085,E,.16)
                box((.65*cos(a),.65*sin(a),.19),(.16,.17,.07),T,(0,0,a),b=.012)
        return
    if kind=='processor_node':cpu_package();return
    if kind=='memory_bank':
        pcb_base()
        for x in [-.64,0,.64]:memory_module(x)
        return
    if kind=='server_rack':
        pcb_base()
        for x in [-.7,0,.7]:
            box((x,0,1.04),(.54,1.82,1.66),ceramic,b=.035)
            for i in range(7):
                box((x,-.94,.42+i*.20),(.47,.13,.14),steel,b=.01)
                box((x-.14,-1.015,.42+i*.20),(.07,.03,.052),E,b=.006)
            heat(x,0,1.87,.44,1.63,.17,n=3)
        return
    if kind=='capacitor':
        pcb_base(1.65)
        for x,y,r,h in [(-.35,-.25,.31,1.42),(.34,.26,.28,1.08),(.37,-.45,.18,.74)]:cap(x,y,.23,r,h)
        return
    if kind=='cooling_fan':
        pcb_base()
        box((0,0,.33),(2.26,2.26,.22),ceramic,b=.10)
        torus((0,0,.55),.93,.105,steel)
        cyl((0,0,.53),.25,.21,solder,verts=24)
        for i in range(7):
            a=i*2*pi/7
            pts=[(.18,-.07),(.78,-.23),(.88,.11),(.51,.29),(.24,.15)]
            wing([(x*cos(a)-y*sin(a),x*sin(a)+y*cos(a)) for x,y in pts],.55,.10,T)
        for s in [-1,1]:
            for t in [-1,1]:cyl((s*.95,t*.95,.48),.09,.11,solder,verts=12)
        return
    # Ribbon cable connector / bus conduit.
    pcb_base(2.1)
    box((0,0,.47),(1.95,.88,.55),ceramic,b=.035)
    for x in [-.74,-.50,-.26,-.02,.22,.46,.70]:
        path([(x,-.98),(x,.98)],.095,copper,.27)
        box((x,-.47,.57),(.12,.10,.15),solder,b=.008)
    box((0,0,.77),(1.9,.61,.10),T,b=.025)
    lightbar((0,-.45,.62),(1.65,.045,.06))

def building_board(kind):
    hostile=kind in ('infection_core','ransom_vault','phantom_gateway','zero_nexus')
    if kind=='command_kernel':cpu_package(True);return
    if kind=='infection_core':
        pcb_base(3,True)
        chip(0,0,.24,1.43,1.43,.60,body=P,n=7)
        for i in range(6):
            a=i*pi/3; x,y=cos(a),sin(a)
            shard(x,y,.24,1.15+(i%2)*.26)
            strut((x,y,.63),(x*.40,y*.40,1.16),.105,T)
        for z,r in [(1.05,.53),(1.39,.36)]:torus((0,0,z),r,.075,E)
        return
    if kind=='ransom_vault':
        pcb_base(3,True)
        box((0,0,.86),(2.02,1.90,1.28),ceramic,b=.10)
        for x in [-.77,.77]:heat(x,0,1.5,.37,1.66,.37,m=T,n=3)
        torus((0,-1.02,.92),.41,.085,E,(pi/2,0,0))
        box((0,-1.03,.68),(.48,.16,.46),P,b=.05)
        box((0,-1.13,.70),(.10,.04,.18),E,b=.01)
        for s in [-1,1]:
            for i in range(5):box((s*1.10,(i-2)*.26,.32),(.27,.12,.12),copper,b=.008)
        return
    if kind in ('phantom_gateway','network_relay','threat_intelligence_hub','encryption_node'):
        pcb_base(3 if hostile else 2.5,hostile)
        chip(0,0,.23,1.30,1.28,.32,body=P,n=5)
        if kind=='phantom_gateway':
            for s in [-1,1]:
                box((s*.84,0,.91),(.32,.52,1.31),T,b=.05)
                strut((s*.84,0,1.5),(s*.49,0,1.9),.11,E)
            torus((0,0,1.38),.71,.095,E,(pi/2,0,0))
            torus((0,0,1.38),.83,.085,steel,(pi/2,0,0))
        elif kind=='encryption_node':
            box((0,0,1.05),(1.07,1.07,1.05),ceramic,rot=(0,0,pi/4),b=.08)
            for s in [-1,1]:
                for y in [-.32,.32]:lightbar((s*.48,y,1.26),(.07,.24,.34))
            torus((0,0,1.66),.40,.075,E)
        else:
            for s in [-1,1]:
                strut((s*.57,0,.56),(s*.32,0,1.59),.085,solder)
                box((s*.28,0,1.57),(.22,.58,.55),T,b=.035)
            dish=joint((0,0,1.49),'Scanner')
            torus((0,0,.12),.65,.08,T,(pi/3,0,0),dish)
            torus((0,0,.12),.46,.045,E,(pi/3,0,0),dish)
            ball((0,-.22,.25),(.14,.14,.14),E,dish)
            animated.append(('rotor',dish,dish.location.copy()))
        return
    if kind=='zero_nexus':
        pcb_base(3,True)
        chip(0,0,.23,1.44,1.44,.35,body=ceramic,n=7)
        for s,t in [(-1,-1),(-1,1),(1,-1),(1,1)]:
            shard(s*.72,t*.72,.35,1.46)
            strut((s*.72,t*.72,1.26),(0,0,1.63),.065,E)
        box((0,0,1.49),(.64,.64,.64),P,(.4,.4,.65),b=.06)
        box((0,0,1.5),(.48,.48,.48),E,(.4,.4,.65),b=.045)
        return
    pcb_base()
    if kind=='cpu_cluster':
        for x in [-.59,.59]:
            chip(x,0,.23,.77,1.63,.35,body=P,n=5)
            heat(x,0,.62,.67,1.45,.63,m=T,n=5)
    elif kind=='memory_extractor':
        for x in [-.68,0,.68]:memory_module(x)
        box((0,-.86,.50),(1.81,.22,.39),T,b=.035)
        lightbar((0,-.99,.55),(1.59,.06,.11))
    elif kind=='packet_factory':
        for s in [-1,1]:
            box((s*.73,0,.82),(.52,1.82,1.17),ceramic,b=.06)
            heat(s*.73,0,1.43,.42,1.60,.26,m=T,n=3)
        for y in [-.60,-.20,.20,.60]:
            box((0,y,.36),(.85,.20,.18),solder,b=.025)
            box((0,y,.51),(.45,.14,.11),E,b=.01)
        box((0,.32,1.23),(1.46,.48,.25),P,b=.04)
    elif kind=='firewall_array':
        for s in [-1,1]:
            box((s*.73,0,.92),(.39,1.76,1.37),ceramic,b=.045)
            for y in [-.59,-.2,.2,.59]:lightbar((s*.73,y,1.65),(.27,.10,.10))
        gun((0,-.24,.98),.82,.17)
        torus((0,0,.55),.53,.065,E)
    elif kind=='sandbox_facility':
        chip(0,0,.23,1.48,1.48,.36,body=P,n=5)
        for s in [-1,1]:
            for t in [-1,1]:
                strut((s*.72,t*.72,.55),(s*.72,t*.72,1.66),.075,T)
        for s in [-1,1]:
            strut((s*.72,-.72,1.66),(s*.72,.72,1.66),.065,E)
            strut((-.72,s*.72,1.66),(.72,s*.72,1.66),.065,E)
        box((0,0,1.06),(.58,.58,.58),ceramic,(.4,.4,.4),b=.035)
        lightbar((0,0,1.46),(.36,.36,.06))
    else: # security operations center
        for x in [-.65,0,.65]:
            memory_module(x,m=P)
        box((0,-.98,1.15),(1.75,.23,.51),ceramic,b=.04)
        for x in [-.56,0,.56]:lightbar((x,-1.11,1.16),(.37,.035,.23))

def packet_chassis(w,l,legs=False):
    # A silicon circuit on a mobile substrate, not a conventional military tank.
    board(w,l,.47,m=pcb if P==pals['system_defense'][0] else ceramic)
    chip(0,.14,.56,w*.52,l*.48,.20,body=P,n=4)
    if legs:
        body=joint((0,0,.66),'Carapace')
        animated.append(('body',body,body.location.copy()))
        for s in [-1,1]:
            for j,y in enumerate([-.38,.05,.45]):
                limb=joint((s*w*.35,y,.53),'Limb_'+str(s)+'_'+str(j))
                knee=(s*.25,y*.12,.12);foot=(s*.49,y*.20,-.44)
                strut((0,0,0),knee,.07,solder,limb)
                strut(knee,foot,.055,T,limb)
                box(foot,(.17,.22,.09),copper,par=limb,b=.02)
                animated.append(('spider'+str(s*j+s),limb,limb.location.copy()))
    else:
        for s in [-1,1]:
            for y in [-l*.31,l*.31]:wheel((s*w*.43,y,.26),.24)
            box((s*w*.48,0,.48),(.16,l*.76,.18),T,b=.025)
    return

def hovering(w,l):
    b=joint((0,0,.77),'FlightBody');animated.append(('hover',b,b.location.copy()))
    board(w,l,0,b,pcb if P==pals['system_defense'][0] else ceramic)
    chip(0,.05,.10,w*.44,l*.47,.20,b,body=P,n=4)
    for s in [-1,1]:
        cyl((s*w*.38,0,-.13),.21,.17,steel,verts=12,par=b)
        torus((s*w*.38,0,-.20),.145,.035,E,par=b)
    return b

def drone_board(kind):
    b=joint((0,0,.86),'DroneBody');animated.append(('hover',b,b.location.copy()))
    if kind=='quarantine_drone':
        # A mobile Faraday cage with four flared emitter plates.
        cyl((0,0,0),.45,.22,ceramic,verts=6,par=b);chip(0,0,.12,.53,.53,.19,b,body=P,n=3)
        for a in [0,pi/2,pi,3*pi/2]:
            x,y=.65*cos(a),.65*sin(a)
            strut((0,0,0),(x,y,0),.075,solder,b)
            box((x,y,0),(.32,.30,.42),T,(0,0,a),b,b=.025)
            cyl((x,y,-.24),.14,.05,E,par=b)
        torus((0,0,.31),.50,.05,E,par=b)
    elif kind=='malware_spore':
        ball((0,0,0),(.29,.29,.33),ceramic,b)
        for i in range(7):
            a=i*2*pi/7; x,y=.53*cos(a),.53*sin(a)
            strut((0,0,0),(x,y,.06),.065,T,b)
            box((x,y,.09),(.25,.20,.24),P,(.17,.40,a),b,b=.03)
            ball((x,y,-.07),(.074,.074,.09),E,b)
        shard(0,0,.14,.39,b)
    elif kind=='ransom_drone':
        # Broad padlock silhouette, with a luminous locked keyway.
        box((0,0,-.03),(.86,.56,.43),ceramic,par=b,b=.065)
        torus((0,0,.27),.29,.077,T,(pi/2,0,0),b)
        box((0,-.31,-.03),(.15,.035,.20),E,par=b,b=.01)
        for s in [-1,1]:cyl((s*.44,0,-.23),.22,.14,E,par=b)
    else:
        # Trojan probe masquerades as an innocent connector, hiding a stinger.
        box((0,.05,0),(.62,.90,.46),ceramic,par=b,b=.05)
        box((0,-.47,.05),(.49,.34,.31),solder,par=b,b=.025)
        for x in [-.15,0,.15]:box((x,-.65,.07),(.07,.06,.08),copper,par=b,b=.008)
        cone((0,.68,-.05),.17,.014,.42,E,(-pi/2,0,0),b)
        for s in [-1,1]:wing([(s*.26,-.16),(s*.65,.16),(s*.62,.49),(s*.26,.37)],0,.12,T,b)

def unit_board(kind):
    if kind in ('quarantine_drone','malware_spore','ransom_drone','trojan_probe'):drone_board(kind);return
    if kind in ('umbrella_interceptor','phantom_manta','zero_wraith'):
        b=hovering(.66,1.05)
        if kind=='umbrella_interceptor':
            # Shield canopy (a segmented umbrella) and underside interceptors.
            for i in range(6):
                a=i*pi/3; q=a+pi/3
                pts=[(0,0),(.83*cos(a),.83*sin(a)),(.83*cos(q),.83*sin(q))]
                wing(pts,.39,.09,T if i%2 else P,b)
                strut((0,0,.45),(.83*cos(a),.83*sin(a),.43),.027,solder,b)
            cyl((0,0,.49),.21,.12,E,verts=8,par=b)
            for s in [-1,1]:gun((s*.43,-.31,.03),.34,.07,b)
        else:
            for s in [-1,1]:
                pts=[(s*.23,-.57),(s*(1.18 if kind=='phantom_manta' else .91),-.1),(s*.98,.46),(s*.45,.72),(s*.21,.35)]
                wing(pts,.10,.12,P,b)
                path([(s*.28,-.42),(s*.77,-.05),(s*.83,.36)],.052,E,.18,b)
                if kind=='zero_wraith':shard(s*.65,.22,.17,.44,b)
                gun((s*.46,-.21,.0),.48,.075,b)
        return
    if kind=='worm_runner':
        # Low segmented articulated ribbon with a distinct, long silhouette.
        for j in range(5):
            y=-.68+j*.35
            limb=joint((0,y,.33),'Limb_1_'+str(j))
            box((0,0,.06),(.59-j*.055,.37,.28),P,par=limb,b=.058)
            box((0,0,.23),(.38-j*.03,.27,.06),E,par=limb,b=.013)
            for s in [-1,1]:strut((s*.16,0,0),(s*.37,0,-.22),.052,solder,limb)
            animated.append(('spider'+str(j),limb,limb.location.copy()))
        for s in [-1,1]:cone((s*.15,-.98,.38),.085,.012,.24,T,(pi/2,0,0))
        return
    if kind in ('infection_brood','rootkit_stalker','zero_hydra','packet_sniffer'):
        packet_chassis(.84,1.22,True)
        if kind=='infection_brood':
            for s in [-1,1]:
                for y in [-.37,.19]:shard(s*.36,y,.69,.58)
            ball((0,.14,.96),(.35,.43,.30),T);lightbar((0,.06,1.23),(.30,.40,.055))
        elif kind=='rootkit_stalker':
            for s in [-1,1]:
                strut((s*.3,-.38,.68),(s*.61,-.77,.43),.09,T)
                cone((s*.61,-.93,.42),.10,.015,.36,E,(pi/2,0,0))
            box((0,.14,.84),(.67,.82,.23),ceramic,b=.05)
            path([(-.25,.47),(0,.17),(.25,.47)],.065,E,.98)
        elif kind=='zero_hydra':
            for s in [-1,0,1]:
                strut((s*.20,-.18,.66),(s*.43,-.51,1.06),.09,T)
                box((s*.43,-.58,1.10),(.29,.42,.23),P,b=.045)
                lightbar((s*.43,-.82,1.11),(.20,.055,.09))
        else:
            # Logic analyzer: differentiated by tall array of gold probes.
            for s in [-1,1]:
                for y in [-.33,.04,.41]:strut((s*.19,y,.70),(s*.46,y,1.14),.045,copper)
            cyl((0,0,.96),.23,.20,E,verts=8)
        return
    if kind in ('spam_blocker','firewall_trooper','patch_bot','rootkit_hunter'):
        # Each defender is a different device on articulated contact-pin legs.
        packet_chassis(1.04 if kind=='firewall_trooper' else .84,1.02,True)
        if kind=='spam_blocker':
            # Filter grille spans the wide front; exposed slots are unmistakable from above.
            box((0,-.52,.85),(.88,.20,.70),T,b=.065)
            for x in [-.30,-.15,0,.15,.30]:
                box((x,-.64,.86),(.066,.05,.48),ceramic,b=.008)
            lightbar((0,-.53,1.24),(.70,.12,.065))
            gun((0,.10,.93),.54,.075)
        elif kind=='firewall_trooper':
            # Upright wall of three hexagonal shield plates with gold frame.
            for x,z in [(-.35,.94),(0,1.16),(.35,.94)]:
                cyl((x,-.54,z),.30,.13,T,(pi/2,0,0),6)
                cyl((x,-.62,z),.22,.04,E,(pi/2,0,0),6)
            box((0,-.43,.70),(.91,.17,.38),ceramic,b=.025)
            gun((0,.05,1.15),.64,.12)
        elif kind=='patch_bot':
            cap(0,.20,.77,.25,.34,m=T)
            for s in [-1,1]:
                arm=joint((s*.30,-.19,.78),'Arm_L' if s<0 else 'Arm_R')
                strut((0,0,0),(s*.19,-.31,.22),.075,solder,arm)
                strut((s*.19,-.31,.22),(s*.29,-.57,-.12),.06,T,arm)
                for t in [-1,1]:strut((s*.29,-.57,-.12),(s*.29+t*.10,-.72,-.12),.048,E,arm)
                animated.append(('arm'+str(s),arm,arm.location.copy()))
        else:
            heat(0,.13,.82,.64,.59,.33,m=T,n=4)
            gun((-.37,-.33,.81),.65,.08);gun((.37,-.33,.81),.65,.08)
            strut((0,.38,.87),(0,.43,1.48),.035,copper);ball((0,.43,1.48),(.065,.065,.065),E)
        return
    # Wheeled electronics: the exposed package/device defines the silhouette, rather than turret count.
    big=kind in ('sandbox_unit','ddos_sinkhole','encryptor','cipher_siege','zero_titan')
    packet_chassis(1.35 if big else 1.02,1.47 if big else 1.18)
    if kind=='data_miner':
        for s in [-1,1]:
            strut((s*.25,-.30,.66),(s*.43,-.69,.41),.09,solder)
            cone((s*.43,-.80,.41),.17,.018,.38,copper,(pi/2,0,0))
        cap(0,.18,.77,.28,.45,m=T)
        torus((0,.18,1.23),.19,.04,E)
    elif kind=='port_scanner':
        dish=joint((0,0,.94),'Scanner')
        torus((0,0,.12),.53,.07,T,(pi/3,0,0),dish)
        torus((0,0,.12),.41,.045,E,(pi/3,0,0),dish)
        strut((0,0,0),(0,-.23,.29),.07,solder,dish)
        ball((0,-.23,.29),(.13,.13,.13),E,dish)
        animated.append(('rotor',dish,dish.location.copy()))
    elif kind=='sandbox_unit':
        for s in [-1,1]:
            for t in [-1,1]:strut((s*.42,t*.43,.75),(s*.42,t*.43,1.41),.065,T)
        for s in [-1,1]:
            strut((s*.42,-.43,1.41),(s*.42,.43,1.41),.045,E)
            strut((-.42,s*.43,1.41),(.42,s*.43,1.41),.045,E)
        box((0,0,1.10),(.43,.43,.43),P,(.4,.3,.5),b=.04)
    elif kind=='ddos_sinkhole':
        # Augmented intake funnel mounted on a capacitor bank.
        cone((0,-.15,.99),.28,.63,.49,T,verts=12)
        cyl((0,-.15,1.245),.51,.035,ceramic,verts=12);torus((0,-.15,1.27),.50,.05,E)
        gun((0,-.49,.70),.55,.12)
    elif kind=='encryptor':
        # Rotating combination lock / padlock.
        box((0,0,1.03),(.93,.77,.52),P,b=.075)
        torus((0,.11,1.37),.31,.087,T,(pi/2,0,0))
        box((0,-.41,1.05),(.16,.05,.24),E,b=.012)
        gun((0,-.45,.84),.56,.12)
    elif kind=='cipher_siege':
        heat(0,.34,.81,1.0,.59,.45,m=T,n=6)
        gun((-.32,-.27,1.05),.91,.15);gun((.32,-.27,1.05),.91,.15)
        for s in [-1,1]:cap(s*.55,.3,.74,.13,.43,m=P)
    elif kind=='zero_titan':
        for s in [-1,1]:
            shard(s*.49,.28,.74,.70)
            gun((s*.39,-.15,1.07),.78,.15)
        box((0,.16,1.04),(.62,.62,.62),ceramic,(.35,.4,.66),b=.035)
        lightbar((0,.16,1.49),(.39,.39,.08))
