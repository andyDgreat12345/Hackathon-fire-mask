import {requireChatGPTUser} from '../chatgpt-auth';
import {FutianHallMap} from './venue-map';
export const dynamic='force-dynamic';
export default async function FutianFloor(){
 await requireChatGPTUser('/futian-1f');
 return <main className="venue-page"><nav><a href="/shenzhen">Futian dashboard</a> · <a href="/escape-model">Convention Center evacuation</a></nav><FutianHallMap/></main>;
}
