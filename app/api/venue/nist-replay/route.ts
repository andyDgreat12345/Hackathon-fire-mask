import {getChatGPTUser} from '../../../chatgpt-auth';
import {nistFireReplay} from '../../../../lib/operations/nist-fire-replay.mjs';

export const dynamic='force-dynamic';

export async function GET(request:Request){
 if(!await getChatGPTUser())return Response.json({error:'sign_in_required'},{status:401});
 const id=new URL(request.url).searchParams.get('case')??'flaming';
 const replay=nistFireReplay(id);
 return replay?Response.json(replay):Response.json({error:'case_not_found'},{status:404});
}
