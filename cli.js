import {Store} from './lib/store.js';
import {serve} from './lib/server.js';
const store=new Store();
const server=serve(store);
server.on('error',e=>{console.error('DSH-Work editor:',e.code);process.exitCode=1});
server.on('listening',()=>{console.log('DSH-Work editor on loopback port',server.address().port);const t=setInterval(()=>{try{store.sync()}catch{console.error('DSH-Work roster sync unavailable')}},10000);t.unref()});
