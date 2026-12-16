import bpy as b, math, os
from mathutils import Vector
b.ops.wm.read_factory_settings(use_empty=True)
def mat(n,c):
 m=b.data.materials.new(n);m.diffuse_color=(*c,1);m.use_nodes=True
 p=m.node_tree.nodes.get('Principled BSDF');p.inputs[0].default_value=(*c,1);p.inputs['Roughness'].default_value=.32
 return m
wood=mat('Maple',(.85,.46,.16));ink=mat('Ink',(.044,.019,.009));gold=mat('Honey',(.98,.57,.18));black=mat('Slate',(.009,.014,.022));white=mat('Porcelain',(.98,.94,.81));jade=mat('Pine',(.012,.078,.073));sea=mat('Jade',(.031,.164,.142));red=mat('Seal',(.75,.072,.027))
t=wood.node_tree
def node(k):return t.nodes.new('ShaderNode'+k)
v=node('VectorMath');v.operation='MULTIPLY';v.inputs[1].default_value=(1,24,4)
n=node('TexNoise');r=node('ValToRGB');r.color_ramp.elements[0].color=(.49,.2,.055,1);r.color_ramp.elements[1].color=(1,.68,.29,1)
for a,i,d,j in [(node('TexCoord'),'Generated',v,0),(v,0,n,0),(n,0,r,0),(r,0,t.nodes.get('Principled BSDF'),0)]:t.links.new(a.outputs[i],d.inputs[j])
def obj(name,pos,m):
 o=b.context.object;o.name=name;o.location=pos;o.data.materials.append(m);return o
def box(pos,size,m,w=.01):
 b.ops.mesh.primitive_cube_add(size=1);o=obj(m.name,pos,m);o.dimensions=size;b.ops.object.transform_apply(location=False,rotation=False,scale=True)
 if w:
  f=o.modifiers.new('Edge','BEVEL');f.width=w;f.segments=5;o.modifiers.new('Normals','WEIGHTED_NORMAL')
 return o
def ball(x,y,z,a,h,m):
 b.ops.mesh.primitive_uv_sphere_add(segments=32,ring_count=16);o=obj(m.name,(x,y,z),m);o.scale=(a,a,h);b.ops.object.shade_smooth()
def board(x,y,s,seq):
 for z,d,h,m,w in [(-.75,15.8,.52,ink,.17),(-.51,15.74,.09,gold,.03),(-.24,15.8,.48,wood,.14)]:box((x,y,z*s),(d*s,d*s,h*s),m,w*s)
 for i in range(-7,8):
  q=(.061 if abs(i)==7 else .032)*s
  box((x+i*s,y,.005*s),(q,14*s,.01*s),ink,0);box((x,y+i*s,.005*s),(14*s,q,.01*s),ink,0)
 for i,j in [(0,0),(-4,4),(4,4),(4,-4),(-4,-4)]:ball(x+i*s,y+j*s,.01*s,.112*s,.016*s,ink)
 for k,(i,j) in enumerate(seq):ball(x+i*s,y+j*s,.218*s,.465*s,.224*s,[black,white][k%2])
def setup(name,cam,scale):
 global sc
 sc=b.context.scene;sc.name=name;sc.render.engine='CYCLES';sc.cycles.samples=8;sc.cycles.use_denoising=False;sc.cycles.max_bounces=3
 sc.render.resolution_x=1200;sc.render.resolution_y=800;sc.render.resolution_percentage=100
 sc.world=b.data.worlds.new(name);sc.world.color=(.36,.4,.46)
 b.ops.object.camera_add(location=cam);c=b.context.object;c.rotation_euler=(-Vector(cam)).to_track_quat('-Z','Y').to_euler();c.data.type='ORTHO';c.data.ortho_scale=scale;sc.camera=c
 for pos,p,size in [((-7,-5,14),3300,9),((9,8,12),2100,7)]:
  b.ops.object.light_add(type='AREA',location=pos);l=b.context.object;l.data.energy=p;l.data.size=size
 sc.render.filepath='//'+name+'.png'
seq=[(0,0),(1,0),(-1,1),(0,1),(1,-1),(2,-2),(-2,2),(-3,3),(-2,0),(-1,0),(0,-1),(1,1),(2,1),(-1,-1),(0,-2)]
setup('Board',(6,-18,31),30)
box((0,0,-1.3),(80,80,.58),jade)
board(0,0,1,seq)
for a,m in [(-1,black),(1,white)]:
 for x,y in [(10,3),(11,3.4),(10.7,2.3)]:ball(a*x,a*y,-.79,.465,.224,m)
b.ops.scene.new(type='NEW')
setup('Lobby',(0,0,32),27)
sc.camera.rotation_euler=(0,0,0)
box((0,0,-1),(50,40,.4),jade)
font=b.data.fonts.load('/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc');font.pack()
def label(x,y,z,s,msg,m):
 b.ops.object.text_add();o=obj(msg,(x,y,z),m);d=o.data;d.font=font;d.body=msg;d.size=s;d.align_x='CENTER';d.align_y='CENTER';d.extrude=.009
label(0,6.45,0,2,'오 목 당',white)
label(0,4.78,0,.62,'친구와 함께할 대국방을 선택하세요',gold)
for a in [-1,1]:
 ball(a*3.6,6.45,0,.49,.24,black if a<0 else white)
 box((a*8,6.45,0),(6,.026,.03),gold)
for i,x in enumerate([-8,0,8]):
 box((x,-1.46,-.55),(7.38,10.65,.48),sea,.23)
 label(x,2.94,-.25,.8,'대국방   0'+str(i+1),white)
 board(x,-.87,.37,[seq,seq[:6],[]][i])
 box((x,-5.34,-.16),(5.8,1.28,.24),[jade,gold,white][i],.115)
 label(x,-5.34,0,.66,['대국 중    2 / 2','참여하기    1 / 2','방 만들기    0 / 2'][i],white if i==0 else ink)
label(0,-7.8,0,.48,'15 × 15      •      자유룰      •      2인 대전',white)
for a in b.context.screen.areas:
 if a.type=='VIEW_3D':
  a.spaces.active.region_3d.view_perspective='CAMERA';a.spaces.active.overlay.show_overlays=False;a.spaces.active.shading.color_type='MATERIAL'
b.ops.wm.save_as_mainfile(filepath=os.path.abspath('Omok.blend'))
for s in [sc]:b.ops.render.render(scene=s.name,write_still=True)
