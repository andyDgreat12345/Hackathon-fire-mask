import {requireChatGPTUser} from '../../chatgpt-auth';
import {EscapeDemo} from '../escape-demo';

export const dynamic='force-dynamic';
export default async function OtherEscapeModels(){
 await requireChatGPTUser('/escape-model/examples');
 return <EscapeDemo/>;
}
