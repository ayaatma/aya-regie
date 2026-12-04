/**
 * An act in the planning's right-hand pane, since 2026-11-02: a click on its band on the ruler.
 *
 * THE CODES OF A PERSON'S FICHE, as the régisseur asked: the photo large at the top (one per act,
 * filed in the photos bucket under `artistPhotoKey`, framed with the same cropper), the facts to
 * read, and the 🖍️ that turns them into their fields. The fields are the Artistes tab's own
 * sections, imported rather than copied, so the two can never disagree; the colour of the band on
 * the grids is added here (the name is the set section's « Nom du groupe »), with « Retirer » armed by a second click as on the tab.
 */

import { Fragment, useState } from 'react';

import { artistInvitations, artistPhotoKey, cateringReport } from '../engine.ts';
import {
  MembersSection,
  SetSection,
  SoundcheckSection,
  TechSection,
  windowLine,
  type Setter,
} from '../screens/ArtistsScreen.tsx';
import { removeArtist } from '../store/artistEdits.ts';
import { setArtist } from '../store/setupEdits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { FicheEditButton } from './FicheEditButton.tsx';
import { PersonPhoto } from './PersonPhoto.tsx';
import { useNavigation } from './personNav.ts';
import { isColour } from './poleColours.ts';
import type { Selection } from './selection.ts';

const toMinutes = (hours: number): number => Math.round(hours * 60);

export function ArtistPane({
  artistKey,
  readOnly,
  onSelect,
}: {
  artistKey: string;
  readOnly: boolean;
  onSelect(selection: Selection | null): void;
}) {
  const { plan, index, edit } = useLoadedPlan();
  const nav = useNavigation();
  const [editing, setEditing] = useState(false);
  const [armed, setArmed] = useState(false);
  const artist = plan.artists.find((a) => a.key === artistKey);
  if (!artist) return <p className="pool-empty">Cet artiste n'est plus dans le plan.</p>;

  const who = artist.name || 'ce groupe';
  const live = editing && !readOnly;
  const set: Setter = (field, value, what) => edit((p) => setArtist(p, artist.key, { [field]: value }), `${what} de ${who}`);
  const named = plan.volunteers.filter((v) => v.artistKeys.includes(artist.key)).length;
  const invitations = artistInvitations(artist);
  const facts: Array<[string, string]> = [
    ['Set', windowLine(plan.startISO, artist.start, artist.end)],
    [
      'Groupe',
      `${artist.size} personne${artist.size > 1 ? 's' : ''}` +
        (artist.members.length > 0 ? ` : ${artist.members.map((m) => `${m.firstName} ${m.lastName}`.trim()).filter(Boolean).join(', ')}` : ''),
    ],
    [
      'Plateau',
      artist.changeoverBefore > 0 || artist.changeoverAfter > 0
        ? `${toMinutes(artist.changeoverBefore)} min avant, ${toMinutes(artist.changeoverAfter)} min après`
        : '',
    ],
    [
      'Balances',
      artist.soundcheckNeeded
        ? windowLine(plan.startISO, artist.soundcheckStart, artist.soundcheckEnd) + (artist.soundcheckEngineer ? ', avec ingé son' : '')
        : 'pas de balances',
    ],
    ['Contact', artist.contactPhone],
    ['Technique', [artist.patchSize > 0 ? `patch ${artist.patchSize}` : '', artist.technicalNeeds.trim()].filter(Boolean).join(' · ')],
    ['Invitations', invitations > 0 ? String(invitations) : ''],
    ['Notes', artist.notes.trim()],
    ['Bénévoles', named > 0 ? `${named} ne veulent pas manquer ce set` : ''],
  ];

  return (
    <>
      <div className="fiche-head">
        <div className="fiche-head-name">
          <p className="panel-kind">Artiste</p>
          <h2 className="panel-title">
            {artist.colour && <span className="artist-swatch" style={{ background: artist.colour }} aria-hidden="true" />}
            {artist.name || 'Sans nom'}
          </h2>
        </div>
        {!readOnly && <FicheEditButton editing={editing} onToggle={() => setEditing(!editing)} />}
      </div>

      <PersonPhoto personKey={artistPhotoKey(artist.key)} name={artist.name} readOnly={readOnly} editing={live} />

      {live ? (
        <div className="artist-body artist-pane-body">
          <div className="rule">
            <span className="rule-label">Couleur sur la grille</span>
            <span className="setup-confirm">
              <label className="setup-colour" title={`Couleur de ${who} sur la grille`}>
                <input
                  type="color"
                  aria-label={`Couleur de ${who}`}
                  value={artist.colour ?? '#4f7cff'}
                  onChange={(changed) => {
                    const value = changed.target.value;
                    if (isColour(value)) set('colour', value, 'couleur');
                  }}
                />
              </label>
              {artist.colour !== undefined && (
                <button
                  className="btn is-small"
                  onClick={() =>
                    edit((p) => ({
                      ...p,
                      artists: p.artists.map((a) => {
                        if (a.key !== artist.key) return a;
                        const { colour: _gone, ...rest } = a;
                        return rest;
                      }),
                    }), `couleur de ${who}`)
                  }
                >
                  Couleur par défaut
                </button>
              )}
            </span>
          </div>
          <SetSection artist={artist} set={set} />
          <SoundcheckSection artist={artist} set={set} />
          <TechSection artist={artist} set={set} />
          <MembersSection artist={artist} catering={plan.catering.rules.enabled ? cateringReport(plan, index) : null} />
        </div>
      ) : (
        <dl className="kv is-near">
          {facts
            .filter(([, value]) => value.trim() !== '')
            .map(([label, value]) => (
              <Fragment key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </Fragment>
            ))}
        </dl>
      )}

      {nav && (
        <p>
          <button className="btn is-small" onClick={() => nav.openArtists()}>
            Ouvrir dans Artistes
          </button>
        </p>
      )}

      {!readOnly &&
        (armed ? (
          <span className="setup-confirm">
            <span className="people-meta">
              {named > 0
                ? `Retire ${who}, ses ${artist.members.length} membre(s), leurs repas et leurs invitations. Les ${named} bénévoles qui l'ont nommé gardent leur réponse.`
                : `Retire ${who}, ses ${artist.members.length} membre(s), leurs repas et leurs invitations.`}
            </span>
            <button
              className="btn is-danger"
              onClick={() => {
                edit((p) => removeArtist(p, artist.key), `retrait de ${who}`);
                onSelect(null);
              }}
            >
              Retirer
            </button>
            <button className="btn" onClick={() => setArmed(false)}>
              Annuler
            </button>
          </span>
        ) : (
          <button className="btn is-danger" onClick={() => setArmed(true)}>
            Retirer cet artiste
          </button>
        ))}
    </>
  );
}
