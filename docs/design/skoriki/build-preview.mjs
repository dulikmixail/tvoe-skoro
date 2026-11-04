import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import shared from '../../../packages/shared/src';

const { QUESTIONS, compareRanges } = shared;

const directory = new URL('./', import.meta.url);
let fragment = await readFile(new URL('skoriki-concepts.template.html', directory), 'utf8');
for (const name of ['soft-duo', 'soft-pair', 'club-duo', 'club-pair']) {
  let svg = await readFile(new URL(`assets/${name}.svg`, directory), 'utf8');
  const ids = [...svg.matchAll(/id="([^"]+)"/g)].map(match => match[1]);
  for (const id of ids) {
    svg = svg.replaceAll(`id="${id}"`, `id="${name}-${id}"`)
      .replaceAll(`url(#${id})`, `url(#${name}-${id})`);
  }
  svg = svg.replace(/aria-labelledby="([^"]+)"/g, (_, value) => `aria-labelledby="${value.split(' ').map(id => `${name}-${id}`).join(' ')}"`);
  fragment = fragment.replace(`<!-- ART:${name} -->`, svg.replace(/<\?xml[^>]*\?>/g, ''));
}
const own = [[10, 20], [5, 10], [30, 60], [5, 15], [3, 10]];
const other = [[10, 20], [10, 20], [90, 120], [10, 20], [0, 0]];
const comparisons = QUESTIONS.map((q, index) => {
  const yourRange = { minMinutes: own[index][0], maxMinutes: own[index][1] };
  const partnerRange = { minMinutes: other[index][0], maxMinutes: other[index][1] };
  return { questionId: q.id, yourRange, partnerRange, ...compareRanges(yourRange, partnerRange) };
});
fragment = fragment.replace('/* QUESTIONS */ []', JSON.stringify(QUESTIONS))
  .replace('/* COMPARISONS */ []', JSON.stringify(comparisons));
const destination = new URL('skoriki-concepts.html', directory);
await writeFile(destination, fragment);
if (process.argv[2]) await writeFile(process.argv[2], fragment);
console.log(`Готово: ${fileURLToPath(destination)}`);
