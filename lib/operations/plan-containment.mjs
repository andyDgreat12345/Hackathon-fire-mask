export function planContainment(loops, x, y) {
  let inside=false, distance=Infinity;
  for(const loop of loops){
    for(let i=0,j=loop.length-1;i<loop.length;j=i++){
      const [ax,ay]=loop[j],[bx,by]=loop[i],dx=bx-ax,dy=by-ay;
      if ((ay>y)!==(by>y) && x<(bx-ax)*(y-ay)/(by-ay)+ax) inside=!inside;
      const t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy||1)));
      distance=Math.min(distance,Math.hypot(x-ax-t*dx,y-ay-t*dy));
    }
  }
  return {inside,distance};
}
