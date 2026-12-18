import {requireChatGPTUser} from '../chatgpt-auth';
import {OperationsPlatform} from './operations-platform';
export const dynamic='force-dynamic';
export default async function ShenzhenPage(){await requireChatGPTUser('/shenzhen');return <OperationsPlatform/>;}
