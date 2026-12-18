import React from 'react';
import {createRoot} from 'react-dom/client';
import {catalogWithUploads} from '../lib/operations/catalog.mjs';
import {ResponseDisplay} from '../app/response/response-display';
import './judge.css';

const query=new URLSearchParams(location.search);
const mode=query.get('mode')==='live'?'live':'demo';
const endpoint='https://rwjegnjgjmbrbczzcirj.supabase.co/functions/v1/firemask-conrad-demo?mode='+mode;
createRoot(document.getElementById('root')!).render(<ResponseDisplay
 buildings={catalogWithUploads([])}
 showVenue={query.get('view')==='venue'}
 showNistReplay={query.get('replay')==='nist'}
 judgeMode={mode}
 feedEndpoint={endpoint}
/>);
