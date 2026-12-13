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
export const PaletteIcon = () => <I><path d="M12 3.5a8.5 8.5 0 1 0 0 17c1.3 0 2-.8 2-1.7 0-.5-.2-.9-.5-1.3-.3-.4-.5-.8-.5-1.3 0-.9.7-1.6 1.6-1.6H17a3.5 3.5 0 0 0 3.5-3.5C20.5 7 16.7 3.5 12 3.5z" /><circle cx="7.8" cy="11" r=".9" /><circle cx="10.5" cy="7.6" r=".9" /><circle cx="15" cy="7.8" r=".9" /></I>;
export const ExploreIcon = GlobeIcon;
export const CommunitiesIcon = () => <I><circle cx="6.5" cy="7" r="2.2" /><circle cx="17.5" cy="7" r="2.2" /><circle cx="12" cy="16.5" r="2.2" /><path d="M8.4 8l2.2 6.3M15.6 8l-2.2 6.3M8.8 7h6.4" /></I>;
export const MeetupsIcon = () => <I><rect x="4" y="5.5" width="16" height="14" rx="2.5" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" /></I>;
export const MySpaceIcon = AccountIcon;
export const HeartIcon = () => <I d="M12 19.5s-7-4.3-7-9.6A3.9 3.9 0 0 1 12 7.6a3.9 3.9 0 0 1 7 2.3c0 5.3-7 9.6-7 9.6z" />;
export const ShareIcon = () => <I><path d="M12 15V4M8 7.5 12 3.5l4 4M5 12v6.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V12" /></I>;
// Platform pictograms: our own monoline glyphs (NOT the platforms' trademarked logos), always shown next to the platform's name.
export const PLATFORM_ICON: Record<string, () => React.ReactElement> = {
  whatsapp: () => <I><path d="M5 19.5 6.3 15.6A7.5 7.5 0 1 1 9 18.3z" /><path d="M9.5 9.3c.2 2.7 2.6 5 5.2 5.3" /></I>,
  telegram: () => <I><path d="M20 4.5 3.8 11l5 1.9L10 18.5l2.6-3.2 4.4 3.2z" /><path d="m8.8 12.9 8.5-6.1" /></I>,
  facebook: () => <I><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M14 20v-6.5h2.3M14 13.5h-2.3M14 13.5V10.8c0-1.2.7-1.8 1.8-1.8h.8" /></I>,
  instagram: () => <I><rect x="4" y="4" width="16" height="16" rx="5" /><circle cx="12" cy="12" r="3.6" /><path d="M16.9 7.2v.1" /></I>,
  discord: () => <I><path d="M6.5 7.5c1.7-1 3.4-1.4 5.5-1.4s3.8.4 5.5 1.4c1.4 2.3 2.1 4.8 2.2 8-1.5 1.3-3.3 2-4.9 2.4l-.8-1.4M6.5 7.5c-1.4 2.3-2.1 4.8-2.2 8 1.5 1.3 3.3 2 4.9 2.4l.8-1.4" /><circle cx="9.3" cy="12.2" r="1.1" /><circle cx="14.7" cy="12.2" r="1.1" /></I>,
  reddit: () => <I><ellipse cx="12" cy="13.8" rx="7" ry="4.7" /><circle cx="17.6" cy="6.4" r="1.4" /><path d="M12 9.1l1-4.3 3.6.9M9.4 13.3v.1M14.6 13.3v.1M10 15.9c1.2.8 2.8.8 4 0" /></I>,
  tiktok: () => <I><path d="M13.5 4v9.8a3.3 3.3 0 1 1-3.3-3.3M13.5 4c.3 2.3 1.8 3.7 4 3.9" /></I>,
  youtube: () => <I><rect x="3.5" y="6.5" width="17" height="11" rx="3.5" /><path d="m10.5 9.7 4 2.3-4 2.3z" /></I>,
  x: () => <I><path d="m5 5 14 14M19 5 5 19" /></I>,
  website: () => <I><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.6 2.3 3.9 5.1 3.9 8.5s-1.3 6.2-3.9 8.5c-2.6-2.3-3.9-5.1-3.9-8.5s1.3-6.2 3.9-8.5z" /></I>,
  other: () => <I><path d="M10 14a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1M14 10a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1" /></I>,
};
export const PlatformIcon = ({ platform }: { platform: string }) => { const C = PLATFORM_ICON[platform] || PLATFORM_ICON.other; return <C />; };
export const LockIcon = () => <I><rect x="5.5" y="10.5" width="13" height="9" rx="2.2" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></I>;
export const FlagIcon = () => <I d="M6 20.5V4.5M6 5.5h11l-2 3.5 2 3.5H6" />;
export const ImageIcon = () => <I><rect x="4" y="5" width="16" height="14" rx="2.5" /><circle cx="9" cy="10" r="1.6" /><path d="m5 17 4.5-4.5L13 16l3-3 4 4" /></I>;
export const FilterIcon = () => <I d="M4 6.5h16M7 12h10M10 17.5h4" />;
export const ArrowIcon = () => <I d="M5 12h14M13 6l6 6-6 6" />;
