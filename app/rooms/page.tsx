import {OfficeExample} from '../shenzhen/office-example';
import {requireChatGPTUser} from '../chatgpt-auth';
export const dynamic='force-dynamic';
export default async function RoomDemo(){
 await requireChatGPTUser('/rooms');
 return <main className="room-page"><header><a href="/shenzhen">Firemask dashboard</a> · <a href="/futian-1f">Real Futian venue · 1F SOS map</a> · <a href="/escape-model">3D evacuation simulation</a></header><OfficeExample/></main>;
}
