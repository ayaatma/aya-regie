/**
 * Where the source code is, 2026-12-04. The tool is AGPL-3.0-or-later, whose section 13 asks that
 * everybody who uses a modified version over a network be offered its source. Showing the link in
 * the tool itself is how a fork keeps that promise without thinking about it: a fork changes
 * SOURCE_URL to its own repository, and every screen follows.
 *
 * Shown on the login card, in the « ⋯ » menu and at the foot of the personal page, the three
 * doors people actually come through.
 */

export const SOURCE_URL = 'https://github.com/ayaatma/aya-regie';

/** One discreet line: free software, licence, link. */
export function SourceLink({ className = 'source-link' }: { className?: string }) {
  return (
    <p className={className}>
      Aya Régie est un logiciel libre, sous licence AGPL v3.{' '}
      <a href={SOURCE_URL} target="_blank" rel="noopener noreferrer">
        Code source
      </a>
    </p>
  );
}
