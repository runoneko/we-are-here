// Writes the legal drafts as Markdown from the same source the website uses:  npm run legal
import { mkdirSync, writeFileSync } from 'node:fs';
import { DRAFT_NOTICE, PRIVACY, TERMS, type Doc } from '../src/legal/content.ts';
const md = (d: Doc) => [`# ${d.title} (DRAFT)`, '', `> ${DRAFT_NOTICE}`, '', `_Last updated: ${d.updated}_`, '', ...d.intro.flatMap((t) => [t, '']),
  ...d.sections.flatMap((s) => [`## ${s.h}`, '', ...(s.p || []).flatMap((t) => [t, '']), ...(s.ul ? [...s.ul.map((t) => `- ${t}`), ''] : [])])].join('\n');
mkdirSync('docs/legal', { recursive: true });
writeFileSync('docs/legal/PRIVACY-POLICY-DRAFT.md', md(PRIVACY)); writeFileSync('docs/legal/TERMS-OF-USE-DRAFT.md', md(TERMS));
console.log('docs/legal written');
