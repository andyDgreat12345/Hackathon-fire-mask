import {requireChatGPTUser} from '../chatgpt-auth';
import {ShenzhenDemo} from '../shenzhen/shenzhen-demo';
export const dynamic='force-dynamic';
export default async function Engineering(){await requireChatGPTUser('/engineering');return <ShenzhenDemo/>;}
