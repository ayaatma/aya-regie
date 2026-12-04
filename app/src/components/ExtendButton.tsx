/**
 * The green « + » drawn at the end of a box when the person can go on into the next créneau. See
 * `extend.ts` for when it shows, and `boxFit.ts` for why it is the first thing to go.
 */

export function ExtendButton({ name, until, onExtend }: { name: string; until: string; onExtend(): void }) {
  return (
    <span
      className="box-extend"
      role="button"
      tabIndex={-1}
      title={`Prolonger ${name} sur le créneau suivant, jusqu'à ${until}`}
      // A press here is not a press on the créneau, which « mode édition » would start moving.
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        onExtend();
      }}
    >
      +
    </span>
  );
}
