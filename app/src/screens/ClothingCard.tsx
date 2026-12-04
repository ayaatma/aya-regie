/**
 * Réglages > Vêtements, since 2026-11-04: on or off for the event, the garments it hands out, their
 * sizes, whether they come in Homme / Femme, and the statuses each goes to by default. Off, nothing
 * about clothing shows anywhere in the tool.
 */

import { useState } from 'react';

import {
  addClothingType,
  clothingTypeHolders,
  deleteClothingType,
  parseClothingSizes,
  setClothingEnabled,
  setClothingType,
} from '../store/clothingEdits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { SetupSection } from './SetupSection.tsx';

export function ClothingCard() {
  const { plan, edit } = useLoadedPlan();
  const { enabled, types } = plan.clothing;
  const [fresh, setFresh] = useState('');
  const [armed, setArmed] = useState<string | null>(null);

  const add = (): void => {
    if (fresh.trim() === '') return;
    edit((p) => addClothingType(p, fresh), `vêtement ${fresh.trim()}`);
    setFresh('');
  };

  return (
    <SetupSection
      className="setup-clothing"
      title="Vêtements"
      meta={enabled ? `${types.length} vêtement(s)` : 'Désactivé'}
    >
      <label className="checkline">
        <input
          type="checkbox"
          name="clothing-enabled"
          checked={enabled}
          onChange={(event) => edit((p) => setClothingEnabled(p, event.target.checked), 'vêtements')}
        />
        Cet événement prévoit des vêtements pour ses équipes
      </label>

      {enabled && (
        <div className="setup-lineup">
          <p className="panel-sub">
            La catégorie Règles dit qui reçoit quoi. Une personne qui a répondu n'en vouloir aucun n'en
            reçoit pas. Sa taille vient du formulaire, et l'onglet Personnes change tout personne par
            personne.
          </p>
          {types.map((type) => (
            <div key={type.key} className="setup-clothing-type">
              <input
                className="select"
                name={`clothing-label-${type.key}`}
                autoComplete="off"
                value={type.label}
                aria-label="Nom du vêtement"
                onChange={(event) => edit((p) => setClothingType(p, type.key, { label: event.target.value }), `vêtement ${type.label}`)}
              />
              <SizesField
                key={type.sizes.join(',')}
                name={`clothing-sizes-${type.key}`}
                sizes={type.sizes}
                onCommit={(sizes) => edit((p) => setClothingType(p, type.key, { sizes }), `tailles de ${type.label}`)}
              />
              <label className="checkline">
                <input
                  type="checkbox"
                  name={`clothing-gendered-${type.key}`}
                  checked={type.gendered}
                  onChange={(event) => edit((p) => setClothingType(p, type.key, { gendered: event.target.checked }), `coupe de ${type.label}`)}
                />
                Coupe Homme / Femme
              </label>
              {armed === type.key ? (
                <span className="setup-confirm">
                  <span className="people-meta">
                    {clothingTypeHolders(plan, type.key) > 0
                      ? `${clothingTypeHolders(plan, type.key)} choix faits à la main sur ce vêtement seront perdus.`
                      : 'Retire ce vêtement.'}
                  </span>
                  <button
                    className="btn is-danger"
                    onClick={() => {
                      edit((p) => deleteClothingType(p, type.key), `retrait du vêtement ${type.label}`);
                      setArmed(null);
                    }}
                  >
                    Retirer
                  </button>
                  <button className="btn" onClick={() => setArmed(null)}>
                    Annuler
                  </button>
                </span>
              ) : (
                <button className="btn is-small" onClick={() => setArmed(type.key)}>
                  Retirer
                </button>
              )}
            </div>
          ))}
          <span className="setup-confirm">
            <input
              className="select"
              name="clothing-new"
              autoComplete="off"
              placeholder="Tee-shirt Bénévole"
              aria-label="Nom du nouveau vêtement"
              value={fresh}
              onChange={(event) => setFresh(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') add();
              }}
            />
            <button className="btn" disabled={fresh.trim() === ''} onClick={add}>
              Ajouter un vêtement
            </button>
          </span>
        </div>
      )}
    </SetupSection>
  );
}

/** The sizes as one line of text, written on leaving the field. */
function SizesField({ name, sizes, onCommit }: { name: string; sizes: readonly string[]; onCommit(sizes: string[]): void }) {
  const [draft, setDraft] = useState(sizes.join(', '));
  return (
    <input
      className="select"
      name={name}
      autoComplete="off"
      aria-label="Tailles, séparées par des virgules"
      title="Tailles, séparées par des virgules"
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        const parsed = parseClothingSizes(draft);
        if (parsed.join('|') !== sizes.join('|')) onCommit(parsed);
      }}
    />
  );
}
