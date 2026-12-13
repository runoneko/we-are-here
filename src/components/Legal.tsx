import { DRAFT_NOTICE, PRIVACY, TERMS } from '../legal/content';
import { Panel, useGoBack } from './Shell';

/** /privacy and /terms. Public pages, no account needed. The text lives in src/legal/content.ts (draft for ONEKO OÜ to review). */
export function Legal({ page }: { page: 'privacy' | 'terms' }) {
  const back = useGoBack('/'), d = page === 'privacy' ? PRIVACY : TERMS;
  return <Panel title={d.title} onBack={back} wide>
    <p className="box warn" role="note">{DRAFT_NOTICE}</p>
    <p className="fine">Last updated: {d.updated}</p>
    {d.intro.map((t, i) => <p key={i}>{t}</p>)}
    {d.sections.map((s) => <section key={s.h} className="legal"><h2>{s.h}</h2>
      {s.p?.map((t, i) => <p key={i}>{t}</p>)}
      {s.ul && <ul>{s.ul.map((t, i) => <li key={i}>{t}</li>)}</ul>}
    </section>)}
    <p className="fine">{page === 'privacy' ? <a href="/terms">Terms of Use</a> : <a href="/privacy">Privacy Policy</a>}</p>
  </Panel>;
}
