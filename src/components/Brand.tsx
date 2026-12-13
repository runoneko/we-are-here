/** The brand: the typographic wordmark "wearehe.re" (the dot is the domain's dot and a "you are here" marker) and its compact mark. Colours come from tokens. */
export const Mark = ({ size = 22 }: { size?: number }) => <svg className="mark" viewBox="0 0 64 64" width={size} height={size} aria-hidden="true"><circle className="mark-ring" cx="32" cy="32" r="19" /><circle className="mark-dot" cx="32" cy="32" r="7.5" /></svg>;
export const Wordmark = () => <span className="wordmark" aria-label="wearehe.re">wearehe<i>.</i>re</span>;
