import {expect,it} from 'vitest';
import {planCommand} from '../../src/core/universal';

it.each([
  ['Tell me some AI latest news.', 'news'],
  ['GitHub par AI agents search karo','github'],
  ['यूट्यूब पर startup interviews खोजो','youtube'],
  ['कि YouTube पर स्टार्ट वीडियो सर्च करो अ','youtube'],
  ['Find all PDFs related to JEE in my computer','files'],
  ['Search my ARC project for the Freefall integration','files'],
  ['Find the official Ollama documentation','docs'],
  ['Search my inbox for interviews','gmail'],
])('routes %s to %s', (command,source)=>{
  expect(planCommand(command)).toMatchObject({kind:'search',sources:[source]});
});

it.each(['Open Spotify','Launch Antigravity','Open Microsoft Edge','क्रोम खोलो'])('plans installed app launch for %s',command=>{
  expect(planCommand(command)).toMatchObject({kind:'launch'});
});

it('preserves the research topic and spoken result count across sources',()=>{
  expect(planCommand('ARC arise. Find the latest research on local AI voice models and summarize the three most useful projects.')).toMatchObject({
    kind:'search',sources:['github','papers'],query:'local AI voice models',compare:true,limit:3,
  });
});
