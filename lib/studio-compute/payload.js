'use strict';
const {TASKS}=require('./registry');
const {problem}=require('../studio-network');
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const SECRET=/(?:-----BEGIN [^-]*PRIVATE KEY|\b(?:bearer|basic)\s+[a-z0-9._~+/-]{16,}|(?:sk-|ghp_|github_pat_|xox[baprs]-)[a-z0-9_-]{16,}|(?:api[_-]?key|access[_-]?token|password|secret)\s*[:=]\s*["']?[^\s"']{8,})/i;
function validateInput(args,{fromArtifact=false}={}) {
  const input=Object.hasOwn(TASKS,args.task)?TASKS[args.task][0]:null;
  if (!input || typeof args.text!=='undefined' && (typeof args.text!=='string'||args.text.length>16000||SECRET.test(args.text)||args.text.includes('\0')))
    throw problem('INVALID_COMPUTE_INPUT','Check the worker input and remove any credentials.');
  if (['code','text'].includes(input)&&!args.text?.trim()) throw problem('INPUT_REQUIRED','Provide the requested text or source code.');
  if (['image','audio','video','file'].includes(input) && !args.file_id && !fromArtifact) throw problem('FILE_REQUIRED','This capability requires a file attached to this run.');
  if (args.file_id && (!UUID.test(args.file_id)||!['image','audio','video','file'].includes(input)))
    throw problem('INVALID_COMPUTE_FILE','Select a compatible input for the chosen capability.');
  if (['model-remove','model-install','capability-test'].includes(args.task)&&(!args.profile||args.text||args.file_id))
    throw problem('PROFILE_REQUIRED','Select the exact reviewed profile without extra input.');
  if(args.task==='voice-cloning'&&(!args.profile||fromArtifact||!require('./voice').script(args.text)||args.seed!=null))
    throw problem('VOICE_AUTHORIZATION_REQUIRED','Choose an authorized voice profile, attach the original WAV and enter only the English script, up to 160 characters.');
  if(args.capability_id!==undefined&&(!['capability-test','custom'].includes(args.task)||!args.profile||
    typeof args.capability_id!=='string'||!UUID.test(args.capability_id)))
    throw problem('INVALID_CAPABILITY','Choose an exact version in the capability catalogue.');
  return input;
}
module.exports={UUID,SECRET,validateInput};
