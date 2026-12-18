import {env} from "cloudflare:workers";
import {getChatGPTUser} from "../../../chatgpt-auth";
import {handleFactoryMutation} from "../../../../lib/factory-mutation";
export const dynamic="force-dynamic";
export async function POST(request:Request){return handleFactoryMutation(request,await getChatGPTUser(),env,"maintenance");}

