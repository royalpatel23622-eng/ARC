// Native inference in a disposable process. Audio and text stay in memory.
const sherpa = require('sherpa-onnx-node');
const { join } = require('node:path');
const { existsSync } = require('node:fs');
const root = process.argv[2];
const cpu = { numThreads: 2, provider: 'cpu', debug: 0 };
const voices = new Map();
let recognizer;
function generate(text, speed) {
  const file = name => join(root, 'kokoro-int8-multi-lang-v1_0', name);
  const hindi = /[\u0900-\u097f]/u.test(text);
  const lang = hindi ? 'hi' : 'en-us';
  if (!voices.has(lang)) voices.set(lang,new sherpa.OfflineTts({ model: { ...cpu, kokoro: {
    model: file('model.int8.onnx'), voices: file('voices.bin'), tokens: file('tokens.txt'),
    dataDir: file('espeak-ng-data'), lexicon: hindi ? '' : file('lexicon-us-en.txt'), lang,
  }}}));
  const result = voices.get(lang).generate({text, speed, sid: hindi ? 31 : 3});
  if (!result.samples.length) throw Error('Empty audio');
  return result;
}
function recognize(audio) {
  const model = ['small','base','tiny'].find(size=>existsSync(join(root,'sherpa-onnx-whisper-'+size,size+'-decoder.int8.onnx'))) || 'tiny';
  const file = name => join(root, 'sherpa-onnx-whisper-'+model, model+'-'+name);
  recognizer ??= new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: 80 },
    modelConfig: { ...cpu, tokens: file('tokens.txt'), whisper: {
      encoder: file('encoder.int8.onnx'), decoder: file('decoder.int8.onnx'), language: 'hi', task: 'transcribe',
    }},
  });
  const stream = recognizer.createStream();
  stream.acceptWaveform(audio);
  recognizer.decode(stream);
  const result = recognizer.getResult(stream);
  if (!process.send) console.log('decoder language',result.lang);
  return result.text.trim();
}
function wave({samples, sampleRate}) {
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF'); buf.writeUInt32LE(buf.length-8,4); buf.write('WAVEfmt ',8);
  buf.writeUInt32LE(16,16); buf.writeUInt16LE(1,20); buf.writeUInt16LE(1,22);
  buf.writeUInt32LE(sampleRate,24); buf.writeUInt32LE(sampleRate*2,28);
  buf.writeUInt16LE(2,32); buf.writeUInt16LE(16,34); buf.write('data',36);
  buf.writeUInt32LE(buf.length-44,40);
  samples.forEach((v,i) => buf.writeInt16LE(Math.max(-32768,Math.min(32767,v*32767)),44+i*2));
  return buf.toString('base64');
}
if (process.send) {
  process.on('message', ({text,speed,pcm,sampleRate}) => {
    try {
      if (text) process.send({audio: wave(generate(text,speed))});
      else {
        const bytes = Buffer.from(pcm,'base64');
        const samples = Float32Array.from(new Int16Array(bytes.buffer,bytes.byteOffset,bytes.length/2),v=>v/32768);
        process.send({transcript: recognize({samples,sampleRate})});
      }
    } catch { process.send({error:true}); }
  });
} else if (process.argv.includes('--test')) {
  for (const text of ['क्रोम खोलो।','गूगल क्रोम खोलो।','कैलकुलेटर खोलो।','नोटपैड खोलो।','कृपया मेरे कंप्यूटर पर गूगल क्रोम खोल दीजिए।']) {
    const start = Date.now();
    const audio = generate(text,1);
    console.log(text, wave(audio).length, recognize(audio), Date.now()-start);
  }
}
