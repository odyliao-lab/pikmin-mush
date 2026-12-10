import {maintenanceAuthorized,ensureSchema,runtime,noStoreJson,readBoundedUtf8} from '../../../../../lib/cloud';
import {drainExpiredBackups,readExpiredBackupDrain} from '../../../../../lib/expired-backup-drain.mjs';

// Dedicated maintenance credential only; controller and Agent credentials do
// not gain any new write capability. No payloads, row keys or owner tokens leave.
export async function GET(request:Request) {
  if(!maintenanceAuthorized(request))return noStoreJson({error:'unauthorized'},401);
  await ensureSchema();
  return noStoreJson({now:Date.now(),drain:await readExpiredBackupDrain(runtime().DB)});
}
export async function POST(request:Request) {
  if(!maintenanceAuthorized(request))return noStoreJson({error:'unauthorized'},401);
  const body=await readBoundedUtf8(request,256);
  if('error' in body)return noStoreJson({error:'payload too large'},413);
  try {
    const input=JSON.parse(body.text);
    if(!input||input.action!=='collect_expired_backups'||Object.keys(input).length!==1)
      return noStoreJson({error:'invalid action'},400);
  }catch{return noStoreJson({error:'invalid payload'},400);}
  await ensureSchema();
  try {
    const result=await drainExpiredBackups(runtime().DB);
    return noStoreJson({now:Date.now(),...result},result.busy||!result.active?409:200);
  }catch{return noStoreJson({error:'backup drain incomplete; reconcile the retained receipt'},503);}
}
