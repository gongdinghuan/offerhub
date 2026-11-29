// Orthographic architectural illustration for the job discovery header.
export function drawCity(canvas) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = 610, h = 290, dpr = Math.min(devicePixelRatio || 1, 2);
  canvas.width = w*dpr; canvas.height = h*dpr; ctx.scale(dpr,dpr);
  const iso = (x,y,z=0)=>[349 + (x-y)*.92, 205+(x+y)*.38-z];
  function line(a,b,color,width=.8) {
    ctx.beginPath();ctx.moveTo(...a);ctx.lineTo(...b);ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
  }
  function poly(points, fill, edge, weight=.85) {
    ctx.beginPath();points.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.closePath();
    if(fill){ctx.fillStyle=fill;ctx.fill();}
    if(edge){ctx.strokeStyle=edge;ctx.lineWidth=weight;ctx.stroke();}
  }
  for(let i=-360;i<=360;i+=24){
    line(iso(i,-360),iso(i,360),'rgba(168,211,255,.13)');
    line(iso(-360,i),iso(360,i),'rgba(168,211,255,.13)');
  }
  function tower(x,y,a,b,height,tone,glow=false) {
    const p=(dx,dy,z)=>iso(x+dx,y+dy,z);
    const edge=glow?'#d1eeff':'rgba(180,211,255,.80)';
    const left=ctx.createLinearGradient(0,p(0,b,height)[1],0,p(0,b,0)[1]);left.addColorStop(0,tone[0]);left.addColorStop(1,tone[1]);
    const right=ctx.createLinearGradient(0,p(a,0,height)[1],0,p(a,b,0)[1]);right.addColorStop(0,tone[1]);right.addColorStop(1,'#254d9e');
    poly([p(0,b,0),p(a,b,0),p(a,b,height),p(0,b,height)],left,edge);
    poly([p(a,b,0),p(a,0,0),p(a,0,height),p(a,b,height)],right,edge);
    if(height>10){
      for(let z=7;z<height-1;z+=8){line(p(0,b,z),p(a,b,z),'rgba(194,225,255,.56)',.8);line(p(a,0,z),p(a,b,z),'rgba(187,227,255,.42)',.8);}
      for(let n=6;n<a;n+=8)line(p(n,b,0),p(n,b,height),'rgba(198,231,255,.54)');
      for(let n=6;n<b;n+=8)line(p(a,n,0),p(a,n,height),'rgba(178,223,255,.46)');
    }
    poly([p(0,0,height),p(a,0,height),p(a,b,height),p(0,b,height)],tone[2],edge,1.2);
  }
  const blue=['#7197e7','#446bc1','#9ebcf3'],light=['#94b4f4','#5f83cd','#c2d7ff'],violet=['#889ade','#5b6dbb','#b7c1ed'];
  for(const b of [[-128,-80,40,33,51,blue],[-80,-104,36,33,68,violet],[-36,-132,46,44,116,blue],[25,-116,49,40,82,violet],[-106,-18,46,45,73,light],[-42,-64,47,44,131,light],[38,-48,55,48,150,light],[61,-23,38,35,119,blue],[-88,65,68,38,37,blue],[-40,13,48,45,76,blue],[22,40,62,30,40,light],[108,5,41,36,87,violet],[121,71,51,37,43,blue]]) tower(...b);
  // A roof crown, a transit line and destination markers give the city a focal point.
  const roof=iso(49,-37,150);
  poly([[roof[0]-7,roof[1]],[roof[0]+15,roof[1]-9],[roof[0]+30,roof[1]-3],[roof[0]+8,roof[1]+6]],'#dfeaff','#eaf5ff');
  line([roof[0]+12,roof[1]-6],[roof[0]+12,roof[1]-23],'#daf0ff',1.4);
  const points=[iso(-150,112,1),iso(10,112,1),iso(10,85,1),iso(148,85,1)];
  for(let i=1;i<points.length;i++)line(points[i-1],points[i],'#a8eddf',2);
  for(const spot of [points[0],points[3]]){
    ctx.beginPath();ctx.ellipse(...spot,5,2.4,0,0,7);ctx.fillStyle='#c5ffef';ctx.fill();
  }
}
