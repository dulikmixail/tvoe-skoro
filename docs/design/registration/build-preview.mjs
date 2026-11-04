import { readFile, writeFile } from 'node:fs/promises';
import shared from '../../../packages/shared/src';

const { QUESTIONS, compareRanges } = shared;

const directory = new URL('./', import.meta.url);
let fragment = await readFile(new URL('registration-flow.template.html', directory), 'utf8');
let svg = await readFile(new URL('../skoriki/assets/club-pair.svg', directory), 'utf8');
svg = svg.replaceAll('id="title"', 'id="reg-mascots-title"').replaceAll('id="desc"', 'id="reg-mascots-desc"')
  .replace('aria-labelledby="title desc"', 'aria-labelledby="reg-mascots-title reg-mascots-desc"');
const own = [[10,20],[5,10],[30,60],[5,15],[3,10]];
const partner = [[10,20],[10,20],[90,120],[10,20],[0,0]];
const comparisons = QUESTIONS.map((question,index) => {
  const yourRange = { minMinutes:own[index][0], maxMinutes:own[index][1] };
  const partnerRange = { minMinutes:partner[index][0], maxMinutes:partner[index][1] };
  return { questionId:question.id, yourRange, partnerRange, ...compareRanges(yourRange,partnerRange) };
});
fragment = fragment.replace('<!-- ART:club-pair -->', svg)
  .replace('/* QUESTIONS */ []', JSON.stringify(QUESTIONS))
  .replace('/* COMPARISONS */ []', JSON.stringify(comparisons));
await writeFile(new URL('registration-flow.html', directory), fragment);
console.log('Registration flow preview built.');
