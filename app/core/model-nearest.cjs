const {vec3}=require('gl-matrix');
module.exports=function nearestPoint(coords){
  // Median splits avoid a quadratic search after a brush changes vertex positions.
  function tree(ids,axis=0){
    if(!ids.length)return null;
    ids.sort((a,b)=>coords[a][axis]-coords[b][axis]);
    const m=ids.length>>1,next=(axis+1)%3;
    return {i:ids[m],axis,left:tree(ids.slice(0,m),next),right:tree(ids.slice(m+1),next)};
  }
  const root=tree(coords.map((_,i)=>i));
  function nearest(point){
    let best=Infinity,id;
    function visit(node){
      if(!node)return;
      const {i,axis,left,right}=node,d=point[axis]-coords[i][axis],dist=vec3.squaredDistance(point,coords[i]);
      if(dist<best){best=dist;id=i;}
      visit(d<0?left:right);
      if(d*d<=best)visit(d<0?right:left);
    }
    visit(root);
    return id;
  }
  return nearest;
};
