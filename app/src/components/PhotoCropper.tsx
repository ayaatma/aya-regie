/**
 * Recadrer une photo, since 2026-10-23: the régie frames the face themselves, zoom and position,
 * and the square kept is drawn from that framing.
 *
 * The picture framed is the largest one at hand (`cropSource`): the form's upload asked again from
 * Drive, or the square already kept for a photo dropped by hand. Nothing is stored but the result,
 * a PHOTO_SIZE square, so a framing is redone from the original rather than undone.
 *
 * Since 2026-10-28 the photo turns as well, by a quarter turn or by the degree: the zoom is counted
 * from the largest square that fits at that angle, so the photo grows on its own while it turns
 * and no corner of the frame is ever left empty.
 */

import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from 'react';

import { MAX_PHOTO_ZOOM, clampFraming, framedSquare, squareCrop, type PhotoFraming } from '../engine.ts';
import { PHOTO_SIZE } from '../photos/photoStore.ts';

/** The side of the frame on screen, in CSS pixels. */
const VIEW = 300;

type Framing = PhotoFraming;
const MAX_ZOOM = MAX_PHOTO_ZOOM;
const clamp = clampFraming;
const squareOf = framedSquare;

/** Normalised to (-180, 180], so the slider always shows where the photo stands. */
function wrapAngle(angle: number): number {
  const turned = ((angle % 360) + 360) % 360;
  return turned > 180 ? turned - 360 : turned;
}

/** Draws the framed square onto a `side` x `side` canvas: the photo turned about the frame's centre. */
function drawFramed(context: CanvasRenderingContext2D, bitmap: ImageBitmap, framing: Framing, side: number): void {
  const square = squareOf(framing, bitmap.width, bitmap.height);
  context.save();
  context.clearRect(0, 0, side, side);
  context.imageSmoothingQuality = 'high';
  context.translate(side / 2, side / 2);
  context.rotate(((framing.angle ?? 0) * Math.PI) / 180);
  context.scale(side / square.size, side / square.size);
  context.drawImage(bitmap, -framing.cx, -framing.cy);
  context.restore();
}

async function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  const as = (type: string): Promise<Blob | null> => new Promise((resolve) => canvas.toBlob(resolve, type, 0.85));
  const webp = await as('image/webp');
  if (webp && webp.type === 'image/webp') return webp;
  const jpeg = await as('image/jpeg');
  if (!jpeg) throw new Error("Le navigateur n'a pas pu enregistrer l'image.");
  return jpeg;
}

export function PhotoCropper({
  name,
  self = false,
  load,
  onCancel,
  onDone,
}: {
  name: string;
  /** The person framing their own photo from their page, since 2026-10-26: tutoiement. */
  self?: boolean;
  /** The picture to frame; a rejection is shown as the reason. */
  load(): Promise<Blob>;
  onCancel(): void;
  onDone(square: Blob): Promise<void>;
}) {
  const [bitmap, setBitmap] = useState<ImageBitmap | null>(null);
  const [framing, setFraming] = useState<Framing | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; from: Framing } | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const blob = await load();
        let picture: ImageBitmap;
        try {
          picture = await createImageBitmap(blob);
        } catch {
          throw new Error(
            self
              ? "Cette image ne s'ouvre pas dans ton navigateur (une photo HEIC, par exemple). Fais une capture d'écran de la photo et choisis la capture."
              : "Cette image ne se lit pas dans le navigateur (une photo HEIC d'iPhone, par exemple). Enregistrez-la en JPEG ou en PNG.",
          );
        }
        if (!live) return picture.close();
        const crop = squareCrop(picture.width, picture.height);
        setBitmap(picture);
        setFraming({ zoom: 1, cx: crop.x + crop.size / 2, cy: crop.y + crop.size / 2, angle: 0 });
      } catch (cause) {
        if (live) setProblem(cause instanceof Error ? cause.message : String(cause));
      }
    })();
    return () => {
      live = false;
    };
    // `load` is a new function on every render of the parent; the picture is read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context || !bitmap || !framing) return;
    drawFramed(context, bitmap, framing, VIEW);
  }, [bitmap, framing]);

  const set = (next: Framing): void => {
    if (bitmap) setFraming(clamp(next, bitmap.width, bitmap.height));
  };

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (!framing) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, from: framing };
  };
  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>): void => {
    if (!drag.current || !bitmap) return;
    const { from } = drag.current;
    // A screen pixel is this many pixels of the picture at the current zoom, and a move on screen
    // is turned back by the photo's angle to become a move in the picture.
    const ratio = squareOf(from, bitmap.width, bitmap.height).size / VIEW;
    const radians = ((from.angle ?? 0) * Math.PI) / 180;
    const dx = event.clientX - drag.current.x;
    const dy = event.clientY - drag.current.y;
    set({
      ...from,
      cx: from.cx - (dx * Math.cos(radians) + dy * Math.sin(radians)) * ratio,
      cy: from.cy - (-dx * Math.sin(radians) + dy * Math.cos(radians)) * ratio,
    });
  };
  const onWheel = (event: WheelEvent<HTMLCanvasElement>): void => {
    if (!framing) return;
    set({ ...framing, zoom: framing.zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1) });
  };
  const turn = (angle: number): void => {
    if (framing) set({ ...framing, angle: wrapAngle(angle) });
  };

  const save = async (): Promise<void> => {
    if (!bitmap || !framing) return;
    setBusy(true);
    setProblem(null);
    try {
      const out = document.createElement('canvas');
      out.width = PHOTO_SIZE;
      out.height = PHOTO_SIZE;
      const context = out.getContext('2d');
      if (!context) throw new Error("Le navigateur n'a pas pu redimensionner l'image.");
      drawFramed(context, bitmap, framing, PHOTO_SIZE);
      await onDone(await encode(out));
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : String(cause));
      setBusy(false);
    }
  };

  return (
    <div className="dialog-backdrop" onClick={onCancel}>
      <div className="dialog is-small photo-crop" role="dialog" aria-modal="true" aria-label={self ? 'Cadrer ma photo' : `Recadrer la photo de ${name}`} onClick={(event) => event.stopPropagation()}>
        <h2 className="dialog-title">{self ? 'Cadre ta photo' : `Recadrer la photo de ${name}`}</h2>
        <p className="panel-sub">
          {self
            ? 'Fais glisser la photo avec le doigt pour centrer ton visage, zoome et tourne-la avec les curseurs.'
            : 'Faites glisser la photo pour la placer, zoomez avec le curseur ou la molette, tournez-la si besoin.'}
        </p>
        <div className="photo-crop-frame">
          {bitmap ? (
            <canvas
              ref={canvas}
              width={VIEW}
              height={VIEW}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={() => (drag.current = null)}
              onPointerCancel={() => (drag.current = null)}
              onWheel={onWheel}
            />
          ) : (
            <span className="people-meta">{problem ? '' : 'Chargement de la photo…'}</span>
          )}
        </div>
        <label className="photo-crop-zoom">
          <span className="people-meta">Zoom</span>
          <input
            type="range"
            min={1}
            max={MAX_ZOOM}
            step={0.01}
            value={framing?.zoom ?? 1}
            disabled={!framing}
            aria-label="Zoom"
            onChange={(event) => framing && set({ ...framing, zoom: Number(event.target.value) })}
          />
        </label>
        <div className="photo-crop-zoom">
          <span className="people-meta">Rotation</span>
          <button
            type="button"
            className="btn is-small"
            disabled={!framing}
            title="Un quart de tour vers la gauche"
            aria-label="Un quart de tour vers la gauche"
            onClick={() => framing && turn((framing.angle ?? 0) - 90)}
          >
            ↺
          </button>
          <input
            type="range"
            min={-180}
            max={180}
            step={1}
            value={framing?.angle ?? 0}
            disabled={!framing}
            aria-label="Rotation"
            onChange={(event) => turn(Number(event.target.value))}
            onDoubleClick={() => turn(0)}
          />
          <button
            type="button"
            className="btn is-small"
            disabled={!framing}
            title="Un quart de tour vers la droite"
            aria-label="Un quart de tour vers la droite"
            onClick={() => framing && turn((framing.angle ?? 0) + 90)}
          >
            ↻
          </button>
          <span className="people-meta photo-crop-angle">{Math.round(framing?.angle ?? 0)}°</span>
        </div>
        {problem && <p className="person-photo-problem">{problem}</p>}
        <span className="setup-confirm">
          <button type="button" className="btn is-primary" disabled={!framing || busy} onClick={() => void save()}>
            {busy ? 'Enregistrement…' : self ? 'Envoyer ma photo' : 'Enregistrer ce cadrage'}
          </button>
          <button type="button" className="btn" disabled={busy} onClick={onCancel}>
            Annuler
          </button>
        </span>
      </div>
    </div>
  );
}
