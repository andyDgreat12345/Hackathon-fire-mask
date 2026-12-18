import {env} from 'cloudflare:workers';
import {requireChatGPTUser} from '../chatgpt-auth';
import {factoryCanWrite} from '../../lib/factory-cloud';
import {venueAlarmAreas} from '../../lib/operations/venue-alarm.mjs';
import venue from '../../public/models/escape/whole/venue.json';
import {VenueConsole} from './venue-console';

export const dynamic='force-dynamic';
const rooms=venueAlarmAreas(venue).map(({id,floor,label}:{id:string;floor:string;label:string})=>({id,floor,label}));
export default async function Page(){
 const user=await requireChatGPTUser('/venue-console');
 return <VenueConsole canSend={factoryCanWrite(user,env)} rooms={rooms}/>;
}
