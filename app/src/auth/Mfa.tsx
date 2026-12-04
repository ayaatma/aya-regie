/**
 * La double authentification, since 2026-11-17 (security plan point 5).
 *
 * A password alone stops being enough to open an event: after it, the régisseur types the six
 * digits their authenticator app shows (Google Authenticator, Aegis, 1Password, any TOTP app).
 * Supabase Auth holds the factors; this file only drives its `mfa` API.
 *
 * THREE STATES once a session exists, read from Supabase each time the session changes:
 *   - no verified factor: the account must set one up before the tool opens (`EnrollCard`). That
 *     is the « obligatoire » the régisseur asked for, applied at the next login of each account
 *     rather than by a date, so nobody is locked out by a deploy;
 *   - a factor, session still at aal1 (password or link only): the code is asked (`ChallengeCard`);
 *   - aal2: the tool.
 *
 * THE DATABASE AGREES (migration 69): an account holding a verified factor reads and writes no
 * event with an aal1 session. So a stolen password opens nothing, whatever this screen does.
 *
 * A LOST PHONE. Several devices may be enrolled from « Mon compte » (`MfaDevices`), which is the
 * remedy the régisseur controls. Without any, the factor is removed from the Supabase dashboard
 * (Authentication, Users, the account, its MFA factors), and the next login asks for a new one.
 */

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';

import { getSupabase } from '../persistence/supabaseClient.ts';
import { frenchAuthError } from './errors.ts';

interface Factor {
  id: string;
  friendly_name?: string;
  factor_type: string;
  status: string;
  created_at: string;
}

type MfaState =
  | { kind: 'checking' }
  | { kind: 'enroll' }
  | { kind: 'challenge'; factorId: string }
  | { kind: 'ok' }
  | { kind: 'error'; message: string };

const say = (cause: unknown): string => frenchAuthError(cause instanceof Error ? cause.message : String(cause));

async function verifiedTotp(): Promise<Factor[]> {
  const { data, error } = await getSupabase().auth.mfa.listFactors();
  if (error) throw error;
  return ((data?.totp ?? []) as Factor[]).filter((f) => f.status === 'verified');
}

/** Where this session stands. Re-read whenever the session object changes (login, verify, refresh). */
function useMfaState(session: Session): [MfaState, () => void] {
  const [state, setState] = useState<MfaState>({ kind: 'checking' });
  const [tick, setTick] = useState(0);
  const recheck = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const supabase = getSupabase();
        const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
        if (error) throw error;
        if (data?.currentLevel === 'aal2') return live && setState({ kind: 'ok' });
        const factors = await verifiedTotp();
        if (!live) return;
        setState(factors.length === 0 ? { kind: 'enroll' } : { kind: 'challenge', factorId: factors[0]!.id });
      } catch (cause) {
        if (live) setState({ kind: 'error', message: say(cause) });
      }
    })();
    return () => {
      live = false;
    };
  }, [session.access_token, tick]);

  return [state, recheck];
}

export function MfaGate({ session, signOut, children }: { session: Session; signOut(): void; children: ReactNode }) {
  const [state, recheck] = useMfaState(session);

  if (state.kind === 'ok') return <>{children}</>;

  return (
    <div className="centered">
      <div className="card">
        <h1 className="brand-title">
          <img className="brand-logo" src="/favicon-192.png" alt="" />
          Aya Régie
        </h1>
        {state.kind === 'checking' && (
          <p>
            <span className="spinner" /> Vérification du compte…
          </p>
        )}
        {state.kind === 'error' && (
          <>
            <p className="alert is-bad">{state.message}</p>
            <button className="btn" onClick={recheck}>
              Réessayer
            </button>
          </>
        )}
        {state.kind === 'challenge' && <ChallengeForm factorId={state.factorId} onDone={recheck} />}
        {state.kind === 'enroll' && (
          <>
            <p>
              <strong>Double authentification obligatoire.</strong> En plus du mot de passe, chaque connexion
              demandera un code à six chiffres affiché par une application sur votre téléphone (Google
              Authenticator, Aegis, Microsoft Authenticator, 1Password…).
            </p>
            <EnrollForm onDone={recheck} />
          </>
        )}
        <p className="card-note">
          <button className="btn is-link" type="button" onClick={signOut}>
            Se déconnecter
          </button>
        </p>
      </div>
    </div>
  );
}

/** Six digits, nothing else: what an app shows, typed or pasted with its space. */
function CodeInput({ value, onChange, autoFocus }: { value: string; onChange(next: string): void; autoFocus?: boolean }) {
  return (
    <input
      className="text-input"
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]{6}"
      maxLength={7}
      placeholder="123456"
      aria-label="Code à six chiffres"
      autoFocus={autoFocus}
      value={value}
      onChange={(event) => onChange(event.target.value.replace(/\D/g, '').slice(0, 6))}
      required
    />
  );
}

function ChallengeForm({ factorId, onDone }: { factorId: string; onDone(): void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || code.length !== 6) return;
    setBusy(true);
    setError(null);
    getSupabase()
      .auth.mfa.challengeAndVerify({ factorId, code })
      .then(({ error: cause }) => {
        setBusy(false);
        if (cause) {
          setError(say(cause));
          setCode('');
        } else onDone();
      })
      .catch((cause: unknown) => {
        setBusy(false);
        setError(say(cause));
      });
  };

  return (
    <>
      <p>Tapez le code à six chiffres affiché par votre application d'authentification.</p>
      {error && <p className="alert is-bad">{error}</p>}
      <form className="inline-form" onSubmit={submit}>
        <CodeInput value={code} onChange={setCode} autoFocus />
        <button className="btn is-primary" type="submit" disabled={busy || code.length !== 6}>
          {busy ? 'Vérification…' : 'Valider'}
        </button>
      </form>
    </>
  );
}

/**
 * A new device: a QR code to scan (or the secret to type), then one code to prove it works. Only
 * a verified factor counts; one left half-way is removed before the next attempt, so abandoned
 * tries never pile up against Supabase's limit of factors per account.
 */
export function EnrollForm({ onDone, onCancel }: { onDone(): void; onCancel?: () => void }) {
  const [factor, setFactor] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const mfa = getSupabase().auth.mfa;
        const { data: listed } = await mfa.listFactors();
        for (const stale of ((listed?.all ?? []) as Factor[]).filter((f) => f.status !== 'verified')) {
          await mfa.unenroll({ factorId: stale.id });
        }
        const { data, error: cause } = await mfa.enroll({
          factorType: 'totp',
          friendlyName: `Appareil du ${new Date().toLocaleString('fr-FR')}`,
        });
        if (cause) throw cause;
        if (live && data) setFactor({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
      } catch (cause) {
        if (live) setError(say(cause));
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!factor || busy || code.length !== 6) return;
    setBusy(true);
    setError(null);
    getSupabase()
      .auth.mfa.challengeAndVerify({ factorId: factor.id, code })
      .then(({ error: cause }) => {
        setBusy(false);
        if (cause) {
          setError(say(cause));
          setCode('');
        } else onDone();
      })
      .catch((cause: unknown) => {
        setBusy(false);
        setError(say(cause));
      });
  };

  return (
    <div className="mfa-enroll">
      {error && <p className="alert is-bad">{error}</p>}
      {!factor && !error && (
        <p>
          <span className="spinner" /> Préparation…
        </p>
      )}
      {factor && (
        <>
          <p>1. Dans l'application, ajoutez un compte en scannant ce code :</p>
          <img className="mfa-qr" src={factor.qr} alt="QR code à scanner avec l'application" width={180} height={180} />
          <p className="panel-sub">
            Pas d'appareil photo ? Tapez cette clé à la place : <code>{factor.secret}</code>
          </p>
          <p>2. Tapez le code à six chiffres que l'application affiche :</p>
          <form className="inline-form" onSubmit={submit}>
            <CodeInput value={code} onChange={setCode} />
            <button className="btn is-primary" type="submit" disabled={busy || code.length !== 6}>
              {busy ? 'Vérification…' : 'Activer'}
            </button>
            {onCancel && (
              <button className="btn" type="button" onClick={onCancel}>
                Annuler
              </button>
            )}
          </form>
        </>
      )}
    </div>
  );
}

/** « Mon compte »: the devices enrolled, another one added, one removed. */
export function MfaDevices() {
  const [factors, setFactors] = useState<Factor[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let live = true;
    verifiedTotp()
      .then((found) => live && setFactors(found))
      .catch((cause: unknown) => live && setError(say(cause)));
    return () => {
      live = false;
    };
  }, [tick]);

  const remove = (factor: Factor) => {
    setError(null);
    getSupabase()
      .auth.mfa.unenroll({ factorId: factor.id })
      .then(({ error: cause }) => {
        if (cause) setError(say(cause));
        setTick((t) => t + 1);
      })
      .catch((cause: unknown) => setError(say(cause)));
  };

  return (
    <div className="banner is-quiet">
      <strong>Double authentification.</strong>{' '}
      {factors === null
        ? 'Lecture…'
        : factors.length === 1
          ? 'Un appareil donne les codes. Ajoutez-en un second pour ne pas rester bloqué si vous perdez le téléphone.'
          : `${factors.length} appareils donnent les codes.`}
      {factors && factors.length > 0 && (
        <ul className="mfa-devices">
          {factors.map((f) => (
            <li key={f.id}>
              {f.friendly_name || 'Appareil'}{' '}
              {factors.length > 1 && (
                <button className="btn is-link" type="button" onClick={() => remove(f)}>
                  Retirer
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <EnrollForm
          onDone={() => {
            setAdding(false);
            setTick((t) => t + 1);
          }}
          onCancel={() => setAdding(false)}
        />
      ) : (
        <div className="banner-actions">
          <button className="btn" type="button" onClick={() => setAdding(true)}>
            Ajouter un appareil
          </button>
        </div>
      )}
      {error && <span className="banner-note is-bad">{error}</span>}
    </div>
  );
}
