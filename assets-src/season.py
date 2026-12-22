"""Season 01 modular accessories. Executed in models.py's geometry context."""

for index, mode in enumerate(["Avalanche", "Trail", "Moto"]):
    snow = index == 0
    moto = index == 2
    palette = [
        [("95e0ff","203e68"),("ff4774","ffedc7"),("8a75ff","5afde1"),("ffac27","fff5c2")],
        [("aff7df","1e484e"),("00bed8","ffdf55"),("b5f254","144a38"),("ddff31","fbfbdf")],
        [("ffceb0","a33927"),("5484ff","fffff8"),("ff6632","f5efc0"),("ff4137","ffdb3a")],
    ][index]
    for variant, (tone, accent) in enumerate(palette):
        rider(snow,moto,tone,accent)
        export(mode+"-s"+str(variant))
    # Modular shields attach to Head at bind time. Titanium perimeter,
    # offset brow light, recessed temple fasteners and a curved polariser.
    centre = V((.103,.184,1.315) if snow else (0,.308,1.582))
    for variant in range(2):
        paint = "e2f2ff" if variant else ["35caff","34eb93","ff7d33"][index]
        for j in [-1,1]:
            for u in range(3):
                x=(.05+u*.026)*j
                rod(centre+V((x,-.113,.117-u*.012)),centre+V((x,.144,.111-u*.017)),.012,paint if u!=1 else black,.008)
            rod(centre+V((j*.164,-.086,.027)),centre+V((j*.168,.128,.054)),.021,paint,.01)
            for radius,tone in [(.037,black),(.027,steel),(.016,paint)]:
                x=.195-radius*.57
                rod(centre+V((j*x,.032,-.032)),centre+V((j*(x+.009),.032,-.032)),radius,tone,n=20)
        part("Brow"+str(variant))
        for rim,tone in [(True,black),(False,paint)]:
            previous=None
            for k in range(11):
                v=k/10
                strip=[]
                for i in range(45):
                    a=(i/22-1)*(1.29 if rim else 1.235)
                    radius=.186+.009*sin(pi*v)+(.0 if rim else .008)
                    z=(-.113 if rim else -.104)+v*(.156 if rim else .139)+(.038 if variant else .019)*(1-v)*math.exp(-a*a*32)+.018*a*a
                    strip.append(point(centre+V((radius*sin(a),.045+radius*cos(a),z)),tone))
                if previous:
                    for i in range(44):face([previous[i+1],previous[i],strip[i],strip[i+1]])
                previous=strip
            part(("Rim" if rim else "Lens")+str(variant))
    for variant in range(3):
        base = [["f5eddd","ff4338","11ffd2"],["f5c37e","ff5d3c","89ff3c"],["97c6dd","ffe257","f764fd"]][index][variant]
        for j in [-1,1]:
            if snow:
                # Chevron laminates follow the nose and tail camber on both faces.
                for i in range(28):
                    a=i/32
                    tone=base if (i+variant)%[6,4,3][variant] else white if i%2 else black
                    for h in [-.003,.026]:
                        def deck(t,b):
                            f=t*j
                            return point((f*.324+b*.926,f*.79-b*.379,.025+h+.125*(max(0,abs(f)-.79)/.21)**2),tone)
                        for side in [-1,1]:
                            skew=[.015,.048,.027][variant]
                            face([deck(a,0),deck(a+skew,side*.132),deck(a+skew+.031,side*.132),deck(a+.031,0)])
            else:
                # Rim pinstripes and paired racing blocks, alternating spokes.
                for ax in [-1,1]:
                    for i in range(48):
                        def rim(t):
                            r=.29 if moto else .31
                            return (.044*j,ax*(.73 if moto else .626)+r*cos(t),(.36 if moto else .354)+r*sin(t))
                        a=i*pi/24
                        if (i+variant)%8<6:rod(rim(a),rim(a+pi/24),.008,base if i%4 else white,n=5)
                for i in range(12):
                    tone = base if i%[4,3,5][variant] else white
                    if moto:
                        y=-.57+i*.031
                        box((j*.161,y,.785+.08*(y+.57)),(.006,.011,.066),tone,-.42)
                        box((j*.171,.046+i*.027,.78+i*.007),(.006,.01,.089),tone,-.25)
                    else:
                        a=V((.029*j,0,.32))
                        b=V((.029*j,.47,.865))
                        rod(a.lerp(b,i/13),a.lerp(b,(i+.87)/13),.038,tone,n=10)
                        rod((.075*j,.52+i*.007,.965-i*.033),(.075*j,.525+i*.007,.94-i*.033),.041,tone,n=10)
        part("Livery"+str(variant))
    export(mode+"-gear")
