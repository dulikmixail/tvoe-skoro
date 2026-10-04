import { readFile, writeFile } from 'node:fs/promises';
import { WALK_THEME } from '../../../packages/shared/src/themes/walk.ts';

const directory = new URL('./', import.meta.url);
const escapeHtml = (text) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const phrase = (question) => question.context.match(/«[^»]+»/g)?.at(-1) ?? question.text;
let html = await readFile(new URL('walk.template.html', directory), 'utf8');
const art = await readFile(
  new URL('../../../apps/web/src/assets/skoriki/club-walk.svg', directory),
  'utf8',
);
const first = WALK_THEME.questions[0];
const replacements = {
  '<!-- THEME_TITLE -->': escapeHtml(WALK_THEME.title),
  '<!-- THEME_DESCRIPTION -->': escapeHtml(WALK_THEME.description),
  '<!-- ART:club-walk -->': art,
  '<!-- FIRST_PHRASE -->': escapeHtml(phrase(first)),
  '<!-- FIRST_CONTEXT -->': escapeHtml(first.context),
  '<!-- FIRST_TEXT -->': escapeHtml(first.text),
  '<!-- QUESTION_BUTTONS -->': WALK_THEME.questions
    .map(
      (question, index) =>
        `<button class="question-choice" type="button" aria-pressed="${index === 0}" aria-label="Вопрос ${index + 1}: ${escapeHtml(phrase(question))}"><span class="question-number" aria-hidden="true">${index + 1}</span><span class="choice-label">${escapeHtml(phrase(question))}</span></button>`,
    )
    .join('\n'),
  '/* THEME_DATA */ {}': JSON.stringify(WALK_THEME).replaceAll('<', '\\u003c'),
};
for (const [marker, value] of Object.entries(replacements)) html = html.replace(marker, value);
await writeFile(new URL('walk.html', directory), html);
console.log('Walk theme preview built.');
