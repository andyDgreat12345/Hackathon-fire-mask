import {publicAsset} from './public-asset.mjs';
// Public visitor drawings printed at different scales. All positions are in the
// original full-resolution sheet's pixel coordinates, north at the top.
import {sheet} from './venue-plan.mjs';

// A display trace of the east–west visitor concourse and the illustrated north
// entry. The blank exhibition hall volumes on 2F are deliberately left open.
// Stair graphics are projected on the drawing plane, not reconstructed treads.
const concourse = [
 [230,1698],[618,1698],[618,1660],[1450,1660],
 [1450,1496],[1625,1496],[1625,1562],[2915,1562],
 [2915,1496],[3088,1496],[3088,1660],[3930,1660],
 [3930,1698],[4310,1698],[4310,1910],[3930,1910],
 [3930,1950],[618,1950],[618,1910],[230,1910]
];
const northEntry = [
 [1995,894],[2540,894],[2540,1008],[2580,1008],
 [2580,1562],[1960,1562],[1960,1008],[1995,1008]
];

export const venueLayers = [
 {floor:sheet.floor, width:sheet.width, height:sheet.height, image:sheet.image,
  source:sheet.source, sha256:sheet.sha256, rect:[220,510,3900,2555], elevationM:0},
 {floor:'2F', width:4516, height:3195, image:publicAsset('/models/szcec-1f/level-2.webp'),
  source:'https://www.szcec.com/thinkitcmsresource/image/20241119/1043460610878078976.jpg',
  sha256:'83d62d5a85fc326b4d12e071e4c23069c291849a0f1f907d0aceba76731da8bd',
  rect:[82,398,4452,2832], elevationM:7.5, surface:[concourse,northEntry]}
];

// Match outer hall structural marks on the two operator sheets. The shared
// rectangular view uses independent x/y scale and translation. No rotation is
// warranted by these three pairs to within the point-picking precision.
export const venueLayerRegistration = {
 controls:[
  {name:'NW exterior column',first:[492,873],second:[405,830]},
  {name:'NE exterior column',first:[3632,873],second:[4134,831]},
  {name:'SW exterior column',first:[492,2514],second:[405,2783]}
 ],
 heldOut:{name:'South end of west hall wing, inner column',first:[1188,2514],second:[1233,2784]},
 fieldValidated:false
};

export function venueLayerPoint(point,fromFloor,toFloor) {
 const from=venueLayers.find(layer=>layer.floor===fromFloor);
 const to=venueLayers.find(layer=>layer.floor===toFloor);
 if(!from||!to||!Array.isArray(point)||point.length!==2||!point.every(Number.isFinite)) return null;
 return point.map((coordinate,axis)=>
  to.rect[axis]+(coordinate-from.rect[axis])*(to.rect[axis+2]-to.rect[axis])/(from.rect[axis+2]-from.rect[axis])
 );
}
