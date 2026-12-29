// Runs next to the emulators for trying out the app on this computer. Started by: npm start
import {once} from 'node:events';

// Any practice account may have a store. On the live project, only the people listed in "allowed" can.
await fetch('http://127.0.0.1:8089/v1/projects/demo-sarisari/databases/(default)/documents/allowed/everyone',
  {method: 'PATCH', headers: {Authorization: 'Bearer owner'}, body: '{"fields":{}}'});
console.log('\n  The app is ready: open http://localhost:5005\n  Press Enter here to stop. Your practice data is kept.\n');
await once(process.stdin, 'data');
process.exit();
