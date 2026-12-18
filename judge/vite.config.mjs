import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
const root=fileURLToPath(new URL('.',import.meta.url));
export default defineConfig({
 root,base:'/Hackathon-fire-mask/conrad/',
 plugins:[react()],
 publicDir:resolve(root,'../public'),
 build:{outDir:resolve(root,'../judge-dist'),emptyOutDir:true,sourcemap:false}
});
