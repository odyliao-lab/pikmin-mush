import {adminAuthorized, readBoundedUtf8, runtime} from '../../../../../lib/cloud';
import {browserWrite, privateJson} from '../../../../../lib/gps-access.mjs';
import {archiveSelectedJob, listRemovableJobs} from '../../../../../lib/history-retention.mjs';

export async function GET(request: Request) {
  if (!adminAuthorized(request)) return privateJson({error:'forbidden'},403);
  const params = new URL(request.url).searchParams;
  const raw = params.get('after') ?? '0';
  const after = Number(raw);
  if (params.size>1 || (params.size===1 && !params.has('after')) ||
    !/^(0|[1-9][0-9]{0,15})$/.test(raw) || !Number.isSafeInteger(after))
    return privateJson({error:'invalid_cursor'},400);
  try {
    return privateJson(await listRemovableJobs(runtime().DB,after));
  } catch {
    return privateJson({error:'job_preview_unavailable'},503);
  }
}

export async function POST(request: Request) {
  if (!adminAuthorized(request) || !browserWrite(request)) return privateJson({error:'forbidden'},403);
  const body = await readBoundedUtf8(request,256);
  if ('error' in body) return privateJson({error:'payload_too_large'},413);
  let input;
  try {
    input = JSON.parse(body.text);
  } catch {
    return privateJson({error:'invalid_selection'},400);
  }
  if (!input || typeof input!=='object' || Object.keys(input).length!==2 ||
    !Number.isSafeInteger(input.id) || input.id<1 ||
    !Number.isSafeInteger(input.updatedAt) || input.updatedAt<0)
    return privateJson({error:'invalid_selection'},400);
  try {
    const outcome = await archiveSelectedJob(runtime().DB,input.id,input.updatedAt);
    return privateJson(outcome,outcome.result==='removed'?200:409);
  } catch {
    return privateJson({error:'archive_verification_unavailable'},503);
  }
}
