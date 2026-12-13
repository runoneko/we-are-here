
import { useEffect, useMemo, useState } from 'react';
import { configured } from './config';
import { rpc, type Artist } from './api';
import { SessionProvider, useSession } from './auth';
import { countryFromSlug, countryName, countrySlug } from './countries';
import { go, onLinkClick, parse, useLocation } from './route';
import { Globe } from './components/Globe';
import { About, CountrySearch, Header, NotConnected, Panel } from './components/Shell';
import { CountryPanel } from './components/Directory';
import { CommunityView } from './components/CommunityView';
import { CreateCommunity } from './components/Forms';
import { MySpace } from './components/Space';
import { ArtistPage, CommunitiesPage, CountryPage } from './components/Communities';
import { MeetupsPage } from './components/Meetups';
import { ProfilePage } from './components/ProfilePage';
import { Admin, Review } from './components/Admin';
import { pageview } from './analytics';
import { Legal } from './components/Legal';
import { useMeta } from './seo';

export function App() {
  return (
    <SessionProvider>
      <Shell />
    </SessionProvider>
  );
}

function Shell() {
  const loc = useLocation();
  const route = useMemo(() => parse(location.pathname), [loc]);

  const [artists, setArtists] = useState<Artist[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [search, setSearch] = useState(false);
  const [about, setAbout] = useState(false);
  const [offline, setOffline] = useState('');

  const { userId } = useSession();

  const home = route.name === 'globe';
  const artist = route.name === 'globe' ? route.artist : null;

  const countryParam =
    route.name === 'globe'
      ? route.country ||
        new URLSearchParams(location.search).get('country')
      : null;

  const country = countryParam
    ? countryFromSlug(countryParam.toLowerCase())
    : null;

  const artistKnown =
    !artist ||
    !artists.length ||
    artists.some((a) => a.slug === artist);

  useEffect(() => {
    if (!configured()) return;

    rpc<Artist[]>('community_artists')
      .then(setArtists)
      .catch(() =>
        setOffline(
          'We could not reach the community directory. Try again in a moment.'
        )
      );
  }, []);

  useEffect(() => {
    if (!configured()) return;

    rpc<Record<string, number>>(
      'community_country_counts',
      { p_artist: artist }
    )
      .then(setCounts)
      .catch(() => setCounts({}));
  }, [artist, loc]);

  useEffect(() => {
    const a = artists.find((x) => x.slug === artist)?.name;

    if (route.name === 'globe') {
      document.title =
        [country && countryName(country), a, 'We Are Here']
          .filter(Boolean)
          .join(' · ') +
        (country ? '' : ' · Find your people');
    }
  }, [route, country, artist, artists]);

  useMeta(
    home
      ? {
          title: document.title,
          path: country
            ? '/countries/' + countrySlug(country)
            : artist
              ? '/' + artist
              : '/',
          description:
            'A map of fan communities around the world. Find the fan clubs and groups near you, for the artists you love.',
        }
      : {}
  );

  useEffect(() => {
    pageview(location.pathname);
  }, [loc.split('?')[0]]);

  // Dismiss search and information panels.
  useEffect(() => {
    if (!search && !about) return;

    const outside = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;

      if (
        target.closest(
          '.search, .panel[aria-label="We Are Here"], [data-overlay-toggle]'
        )
      ) return;

      setSearch(false);
      setAbout(false);
    };

    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;

      setSearch(false);
      setAbout(false);

      const toggle = search ? 'search' : 'about';
      document.querySelector<HTMLElement>(
        `[data-overlay-toggle="${toggle}"]`
      )?.focus({ preventScroll: true });
    };

    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape);

    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape);
    };
  }, [search, about]);

  // Legacy routes.
  useEffect(() => {
    if (route.name === 'community' && route.legacy) {
      go('/communities/' + route.slug + location.search, true);
    }

    if (route.name === 'mine') {
      go('/my-space?tab=communities', true);
    }
  }, [route]);

  const pickCountry = (iso: string) => {
    setSearch(false);
    setAbout(false);

    go(
      artist
        ? `/${artist}/${countrySlug(iso)}`
        : `/?country=${countrySlug(iso)}`
    );
  };

  const closeCountry = () => {
    go(artist ? `/${artist}` : '/');
  };

  const setArtist = (a: string | null) => {
    go(
      a
        ? `/${a}${country ? '/' + countrySlug(country) : ''}`
        : country
          ? `/?country=${countrySlug(country)}`
          : '/'
    );
  };

  let overlay: React.ReactNode = null;

  if (!configured()) {
    overlay = (
      <Panel title="Setup needed">
        <NotConnected />
      </Panel>
    );
  } else if (route.name === 'missing' || !artistKnown) {
    overlay = (
      <Panel title="Page not found" onClose={() => go('/')}>
        <p>This page does not exist.</p>
        <a className="primary" href="/">
          Back to the globe
        </a>
      </Panel>
    );
  } else if (route.name === 'globe' && country) {
    overlay = (
      <CountryPanel
        key={`${country}:${artist || ''}`}
        iso={country}
        artist={artist}
        artists={artists}
        count={counts[country] || 0}
        onClose={closeCountry}
        onArtist={setArtist}
      />
    );
  } else if (route.name === 'community') {
    overlay = <CommunityView slug={route.slug} />;
  } else if (route.name === 'new') {
    overlay = <CreateCommunity artists={artists} />;
  } else if (route.name === 'mine') {
    overlay = null;
  } else if (route.name === 'space') {
    overlay = <MySpace />;
  } else if (route.name === 'communities') {
    overlay = <CommunitiesPage />;
  } else if (route.name === 'artist') {
    overlay = <ArtistPage slug={route.slug} />;
  } else if (route.name === 'country') {
    overlay = <CountryPage code={route.code} />;
  } else if (route.name === 'meetups') {
    overlay = <MeetupsPage />;
  } else if (route.name === 'profile') {
    overlay = <ProfilePage />;
  } else if (route.name === 'admin') {
    overlay = <Admin id={route.id} />;
  } else if (route.name === 'review') {
    overlay = <Review />;
  } else if (route.name === 'legal') {
    overlay = <Legal page={route.page} />;
  } else if (about) {
    overlay = <About onClose={() => setAbout(false)} />;
  }

  const total = Object.values(counts).reduce(
    (a, b) => a + b,
    0
  );

  const lit = Object.keys(counts).length;

  const fullPage = [
    'space',
    'communities',
    'artist',
    'country',
    'meetups',
  ].includes(route.name);

  return (
    <div
      className={
        'app' +
        (overlay ? ' has-panel' : '') +
        (fullPage ? ' has-page' : '')
      }
      onClick={onLinkClick}
    >
      <Header
        route={route}
        searchOpen={search}
        aboutOpen={about && home && !country}
        onSearch={() => {
          setAbout(false);
          setSearch((open) => !open);
        }}
        onAbout={() => {
          setSearch(false);

          if (about && home && !country) {
            setAbout(false);
            return;
          }

          if (!home || country) {
            go(artist ? '/' + artist : '/');
          }

          setAbout(true);
        }}
      />

      <Globe
        counts={counts}
        selected={country}
        onSelect={(iso) => {
          if (home || route.name === 'community') {
            pickCountry(iso);
          }
        }}
        onEmptyClick={() => {
          if (!home && route.name !== 'community') return;

          setSearch(false);
          setAbout(false);

          if (route.name === 'community') {
            go('/');
          } else if (country) {
            closeCountry();
          }
        }}
        panelOpen={!!overlay}
        rotate={home && !country && !about && !search}
      />

      {search && (
        <CountrySearch
          onPick={pickCountry}
          onClose={() => setSearch(false)}
        />
      )}

      {route.name === 'globe' && !country && !about && (
        <section
          className="hint"
          aria-label="Explore the map"
        >
          <h1 className="home-title">Find your people.</h1>

          <p className="home-count">
            {total
              ? `${total} ${total === 1 ? 'community' : 'communities'} · ${lit} ${lit === 1 ? 'country' : 'countries'}`
              : 'Be the first to put your community on the map'}
          </p>

          <a
            className="home-register"
            href={artist ? `/new?artist=${artist}` : '/new'}
          >
            <span aria-hidden="true">+</span> Register a community
          </a>

          {artists.length > 1 && (
            <label className="artist-pick">
              Artist

              <select
                value={artist || ''}
                onChange={(e) =>
                  setArtist(e.target.value || null)
                }
              >
                <option value="">Any</option>

                {artists.map((a) => (
                  <option key={a.slug} value={a.slug}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          )}

          {offline && (
            <p className="error">{offline}</p>
          )}
        </section>
      )}

      {/* Reset open panels when the signed-in account changes. */}
      {overlay && (
        <div
          key={userId || 'anon'}
          style={{ display: 'contents' }}
        >
          {overlay}
        </div>
      )}
    </div>
  );
}
