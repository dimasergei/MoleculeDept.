'use strict';

// The owner panel and Work planner share instructions from trusted code.
// A model listing, README or workflow title can never supply this text.
const workflows=Object.freeze({
  'saved-html-v1':'Attach one non-sensitive saved HTML file up to 1 MiB. Try “Extract the table” or {"steps":[{"op":"count","target":"h2"}]}. Use read, count, table, check or expand. Add value for fill, assert or select. Target one tag, #id or .class. Page scripts and stored fields are removed.',
  'solid-v1':'Describe a box, sphere, cylinder, bottle, torus or vase. Try "Create a teal 3D vase 95 mm wide and 18 cm tall" or "Create a 3D box 80 × 70 × 40 mm".',
  'relief-v1':'Attach an image up to 12 MiB. Bright pixels rise above a solid base. Enter "3D relief" or {"shape":"relief","height_mm":12,"invert":true}.',
  'english-ocr-v1':'Attach a PNG, JPEG or WebP up to 12 MiB. Review the extracted English text against the original.',
  'pdf-extract-v1':'Attach a PDF up to 12 MiB and 24 pages. Work extracts embedded text and uses English OCR on scanned pages.',
  'classify-v1':'Attach an image and ask to classify it, or provide 2 to 24 candidate labels as {"labels":["a bicycle","a boat"]}. CLIP ranks the labels by similarity.',
  'predict-v1':'Attach the fitted JSON model. Enter rows in feature order, for example {"rows":[[1,4],[2,5]]}.',
  'rows-v1':'Attach a CSV or JSON table up to 2 MiB. Try “Filter rows where Sales > 0 then group by Region and sum Sales as CSV” or “Deduplicate rows by SKU”. Quote column names containing spaces.',
  'numeric-summary-v1':'Attach a numeric CSV with a header or a JSON table with columns and rows.',
  'ridge-v1':'Attach at least 10 numeric CSV rows with a header. The last column is the regression target. Work fits and evaluates a ridge model.',
  'logistic-v1':'Attach a numeric CSV with a header. Put the target in the last column. Use zero and one with at least five rows per class.',
  'render-lora-v1':'Attach the trained adapter from Files and enter an image prompt. The matching local worker deletes its temporary copy after rendering.',
  'train-sd-v1':'Attach a licensed PNG or JPEG. Enter a caption describing the example. Work saves the trained adapter as a private Safetensors file.',
  'interpolate-v2':'Attach a short constant-frame-rate MP4 with even dimensions and at most one audio track. Work adds frames and checks that playback speed stays the same. Output is limited to 120 fps, 3,600 frames and 100 million pixels across the clip.',
  'matte-v1':'Attach a PNG or JPEG showing a clear subject against a background. Work checks the PNG for transparent areas and visible foreground.',
  'inpaint-v1':'Attach an 8-bit PNG with an alpha channel, a transparent mask and a visible area. Use dimensions of at least 64 pixels in multiples of eight. Describe what should replace the transparent pixels.',
  'interpolate-v1':'This legacy profile renders at a fixed frame rate. Select it explicitly only if the playback speed matches your clip.',
  'reframe-v1':'Attach an MP4 to resize and center crop it to the configured dimensions. This workflow does not change the visual style.',
  'pitch-raise-3':'Raise the pitch by three semitones and keep the original duration.',
  'pitch-lower-3':'Lower the pitch by three semitones and keep the original duration.',
  'sd-loop-v1':'Describe a visual theme for an abstract loop. Work generates three variations and blends them through a repeating cycle.',
  'sd-restyle-v1':'Attach a short constant-frame-rate MP4 and describe the new style. Work processes the frames with the same seed and keeps the original playback rate and audio track.',
  'wan-v1':'Describe the scene, motion and camera. For image-to-video, attach a PNG or JPEG as the first frame.',
  'upscale-v1':'Attach a constant-frame-rate MP4 with even dimensions and at most one audio track. Work checks resolution, frame count and playback speed.',
  'pan-v1':'Attach one photo. This creates a camera move across the source image.',
  'gguf-vision-v1':'Attach a PNG or JPEG and ask a visual question. The worker requires a verified image projector matched to the model.'
});
const models=Object.freeze({
  'score-synth':'Enter a score such as {"tempo":120,"instrument":"bell","notes":[[69,1],[0,0.5],[72,2]]}. Each pair gives a MIDI note and its length in beats. Zero is a rest.',
  'stereo-ica':'Attach a stereo recording with two distinct microphone mixes. Mono audio cannot be separated with this worker.',
  'pitch-shift':'Shift the pitch by three semitones while keeping the original duration. This changes pitch only.'
});
function guidance(p){
  if(p.task==='audio-classification'&&require('./sound').summary(p))return require('./sound').summary(p)+' Attach a WAV, MP3, FLAC or WebM audio recording up to eight minutes.';
  if(p.frame_multiplier)return require('./media-intent').summary(p)+' '+workflows['interpolate-v2'];
  if(Object.hasOwn(workflows,p.workflow))return workflows[p.workflow];
  if(Object.hasOwn(models,p.model.id))return models[p.model.id];
  if(p.task==='voice-cloning')return 'Use the authorized 3–10 second mono PCM WAV and enter only the English script, up to 160 characters. The output starts with a spoken AI disclosure.';
  if(p.task==='embeddings'&&require('./semantic').typed(p))return 'Enter the exact text to embed. Work saves the vector as a private JSON file.';
  if(p.task==='reranking'&&require('./semantic').typed(p))return 'Provide 1 to 50 passages as {"query":"Capital of Italy?","documents":["Madrid","Rome"]}. The highest score comes first. Index 0 is the first passage.';
  if(p.engine==='sandbox')return 'Enter only the '+p.task+' source. It runs offline in a temporary container, with no saved files or credentials.';
  if(p.task==='text-to-speech'&&p.model.id==='espeak-ng')return 'Enter up to 4,000 characters to read aloud. To select a language automatically, start with “Narrate in Spanish: ” and supply the script in that language.';
  if(p.task==='text-to-speech')return 'Enter only the text to read aloud.';
  return undefined;
}
module.exports={guidance};
