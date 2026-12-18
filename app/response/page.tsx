import {env} from 'cloudflare:workers';
import {requireChatGPTUser} from '../chatgpt-auth';
import {readCatalog} from '../../lib/operations/store.mjs';
import {catalogWithUploads} from '../../lib/operations/catalog.mjs';
import {factoryRequest} from '../../lib/factory-cloud';
import {MaskMap} from './mask-map';
import {selectFactoryMask} from './factory-mask';
import {ResponseDisplay} from './response-display';

export const dynamic='force-dynamic';
export const metadata={title:'Firemask | Response display'};
export default async function Page({searchParams}:{searchParams:Promise<{area?:string,view?:string,replay?:string}>}){
 const params=await searchParams;
 const showVenue=params.view==='venue';
 const showNistReplay=params.replay==='nist';
 const showFutian=params.area==='futian'||(params.area!=='nanshan'&&(showVenue||showNistReplay));
 const query=new URLSearchParams();
 if(params.area==='futian'||params.area==='nanshan')query.set('area',params.area);
 if(showVenue)query.set('view','venue');
 if(showNistReplay)query.set('replay','nist');
 const user=await requireChatGPTUser(query.size?'/response?'+query:'/response');
 if(!showFutian){
  try{return <MaskMap initialDevice={selectFactoryMask(await factoryRequest(env,'/snapshot'))}/>;}
  catch{return <MaskMap initialDevice={null} initialError/>;}
 }
 const buildings=env.DB?await readCatalog(env.DB,user.userId).catch(()=>catalogWithUploads([])):catalogWithUploads([]);
 return <ResponseDisplay buildings={buildings} showVenue={showVenue} showNistReplay={showNistReplay}/>;
}
