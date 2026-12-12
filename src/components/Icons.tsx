// Small 1.6px stroke icons, the same weight and size as the Millennium Lights toolbar.
const I = ({ d, children }: { d?: string; children?: React.ReactNode }) => <svg viewBox="0 0 24 24" aria-hidden="true">{d ? <path d={d} /> : children}</svg>;
export const GlobeIcon = () => <I><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.6 2.3 3.9 5.1 3.9 8.5s-1.3 6.2-3.9 8.5c-2.6-2.3-3.9-5.1-3.9-8.5s1.3-6.2 3.9-8.5z" /></I>;
export const PeopleIcon = () => <I><circle cx="9" cy="8.5" r="3.2" /><path d="M3 19.5c.8-3.3 3.2-5 6-5s5.2 1.7 6 5" /><circle cx="17" cy="9.5" r="2.4" /><path d="M16.5 14.6c2.3.2 3.9 1.7 4.5 4.4" /></I>;
export const PlusIcon = () => <I d="M12 5v14M5 12h14" />;
export const SearchIcon = () => <I><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></I>;
export const InfoIcon = () => <I><circle cx="12" cy="12" r="8.5" /><path d="M12 11v5.5M12 7.6v.1" /></I>;
export const AccountIcon = () => <I><circle cx="12" cy="8.5" r="3.8" /><path d="M4.5 20.5c1.2-3.7 4-5.6 7.5-5.6s6.3 1.9 7.5 5.6" /></I>;
export const CloseIcon = () => <I d="M6 6l12 12M18 6 6 18" />;
export const BackIcon = () => <I d="M15 18l-6-6 6-6" />;
export const ShieldIcon = () => <I d="M12 3.5 5 6.5v5c0 4.3 3 7.6 7 9 4-1.4 7-4.7 7-9v-5z" />;
export const CheckIcon = () => <I d="m5 12.5 4.5 4.5L19 7.5" />;
