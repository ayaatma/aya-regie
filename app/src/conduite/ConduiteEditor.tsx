/**
 * The conduite's text, 2026-11-17: a TipTap editor « le plus éditable possible, style Word, avec
 * des images de taille limitée », and the same editor read only for the personal pages.
 *
 * ONE LIST OF EXTENSIONS for both, `extensions()`: a page only ever draws what the editor could
 * write, and nothing it does not know (an unknown node is dropped by ProseMirror, never rendered
 * as HTML). Links are checked by the Link extension, which refuses `javascript:` and its kin.
 *
 * PICTURES are shrunk in the browser before they enter the text (`shrinkImage`): at most
 * IMAGE_MAX_SIDE pixels on the long side, WebP, and refused above IMAGE_MAX_BYTES once shrunk.
 * They are kept inside the document, as data, so the table's rights cover them with no bucket.
 */

import { useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, type Editor, type JSONContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Image } from '@tiptap/extension-image';
import TextAlign from '@tiptap/extension-text-align';
import { Color, TextStyle } from '@tiptap/extension-text-style';
import { Highlight } from '@tiptap/extension-highlight';

import type { ConduiteDoc } from '../engine.ts';

export const IMAGE_MAX_SIDE = 1600;
export const IMAGE_MAX_BYTES = 450_000;

export function extensions() {
  return [
    StarterKit.configure({
      heading: { levels: [2, 3] },
      link: { openOnClick: false, autolink: true, defaultProtocol: 'https', HTMLAttributes: { rel: 'noopener noreferrer nofollow', target: '_blank' } },
    }),
    Image.configure({ allowBase64: true, inline: false }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    TextStyle,
    Color,
    Highlight.configure({ multicolor: false }),
  ];
}

/** A picture made small enough for the text: a data URL, or a sentence saying why not. */
export async function shrinkImage(file: File): Promise<{ src: string } | { error: string }> {
  if (!file.type.startsWith('image/')) return { error: `« ${file.name} » n'est pas une image.` };
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return { error: `« ${file.name} » ne se lit pas dans ce navigateur. Essayez une capture d'écran ou un JPEG.` };
  }
  const tryAt = (side: number, quality: number): string => {
    const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/webp', quality);
  };
  // Smaller and smaller until it fits: most photos fit at the first try.
  for (const [side, quality] of [[IMAGE_MAX_SIDE, 0.82], [1200, 0.75], [900, 0.7], [700, 0.6]] as const) {
    const src = tryAt(side, quality);
    if (src.length * 0.75 <= IMAGE_MAX_BYTES) return { src };
  }
  return { error: `« ${file.name} » reste trop lourde même réduite.` };
}

const COLOURS: Array<{ label: string; value: string | null }> = [
  { label: 'Couleur du texte', value: null },
  { label: 'Rouge', value: '#d1242f' },
  { label: 'Orange', value: '#d4700a' },
  { label: 'Vert', value: '#1a7f37' },
  { label: 'Bleu', value: '#1f6feb' },
  { label: 'Violet', value: '#8250df' },
];

function Toolbar({ editor, onPicture }: { editor: Editor; onPicture(): void }) {
  const button = (label: string, title: string, active: boolean, run: () => void, disabled = false) => (
    <button
      type="button"
      className={`conduite-tool${active ? ' is-on' : ''}`}
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={run}
    >
      {label}
    </button>
  );
  const chain = () => editor.chain().focus();
  const [link, setLinkDraft] = useState<string | null>(null);
  const applyLink = (): void => {
    const href = (link ?? '').trim();
    if (href === '') chain().extendMarkRange('link').unsetLink().run();
    else chain().extendMarkRange('link').setLink({ href }).run();
    setLinkDraft(null);
  };
  const setLink = (): void => setLinkDraft((editor.getAttributes('link').href as string | undefined) ?? '');
  return (
    <div className="conduite-toolbar" role="toolbar" aria-label="Mise en forme">
      {link !== null && (
        <span className="conduite-link">
          <input
            className="select"
            autoFocus
            placeholder="https://… (vide pour retirer le lien)"
            aria-label="Adresse du lien"
            value={link}
            onChange={(event) => setLinkDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                applyLink();
              }
              if (event.key === 'Escape') setLinkDraft(null);
            }}
          />
          <button type="button" className="btn" onClick={applyLink}>
            OK
          </button>
        </span>
      )}
      {button('↶', 'Annuler (Ctrl+Z)', false, () => chain().undo().run(), !editor.can().undo())}
      {button('↷', 'Rétablir (Ctrl+Y)', false, () => chain().redo().run(), !editor.can().redo())}
      <span className="conduite-sep" />
      {button('T1', 'Titre', editor.isActive('heading', { level: 2 }), () => chain().toggleHeading({ level: 2 }).run())}
      {button('T2', 'Sous-titre', editor.isActive('heading', { level: 3 }), () => chain().toggleHeading({ level: 3 }).run())}
      <span className="conduite-sep" />
      {button('G', 'Gras (Ctrl+B)', editor.isActive('bold'), () => chain().toggleBold().run())}
      {button('I', 'Italique (Ctrl+I)', editor.isActive('italic'), () => chain().toggleItalic().run())}
      {button('S', 'Souligné (Ctrl+U)', editor.isActive('underline'), () => chain().toggleUnderline().run())}
      {button('ab', 'Barré', editor.isActive('strike'), () => chain().toggleStrike().run())}
      {button('🖍', 'Surligner', editor.isActive('highlight'), () => chain().toggleHighlight().run())}
      <select
        className="conduite-colour"
        aria-label="Couleur du texte"
        value={(editor.getAttributes('textStyle').color as string | undefined) ?? ''}
        onChange={(event) => {
          const value = event.target.value;
          if (value === '') chain().unsetColor().run();
          else chain().setColor(value).run();
        }}
      >
        {COLOURS.map((c) => (
          <option key={c.label} value={c.value ?? ''}>
            {c.label}
          </option>
        ))}
      </select>
      <span className="conduite-sep" />
      {button('•', 'Liste à puces', editor.isActive('bulletList'), () => chain().toggleBulletList().run())}
      {button('1.', 'Liste numérotée', editor.isActive('orderedList'), () => chain().toggleOrderedList().run())}
      {button('❝', 'Citation', editor.isActive('blockquote'), () => chain().toggleBlockquote().run())}
      {button('―', 'Ligne de séparation', false, () => chain().setHorizontalRule().run())}
      <span className="conduite-sep" />
      {button('⇤', 'Aligner à gauche', editor.isActive({ textAlign: 'left' }), () => chain().setTextAlign('left').run())}
      {button('⇔', 'Centrer', editor.isActive({ textAlign: 'center' }), () => chain().setTextAlign('center').run())}
      {button('⇥', 'Aligner à droite', editor.isActive({ textAlign: 'right' }), () => chain().setTextAlign('right').run())}
      <span className="conduite-sep" />
      {button('🔗', 'Lien', editor.isActive('link'), setLink)}
      {button('🖼', 'Insérer une image', false, onPicture)}
    </div>
  );
}

/** The editor itself, with its toolbar. `onChange` hears every change of the document. */
export function ConduiteEditor({
  initial,
  onChange,
  label,
}: {
  initial: ConduiteDoc | null;
  onChange(doc: ConduiteDoc): void;
  label: string;
}) {
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const editorRef = useRef<Editor | null>(null);

  const insertFiles = async (files: readonly File[]): Promise<boolean> => {
    const images = files.filter((f) => f.type.startsWith('image/'));
    if (images.length === 0) return false;
    setProblem(null);
    for (const file of images) {
      const made = await shrinkImage(file);
      if ('error' in made) setProblem(made.error);
      else editorRef.current?.chain().focus().setImage({ src: made.src, alt: file.name }).run();
    }
    return true;
  };

  const editor = useEditor({
    extensions: extensions(),
    content: (initial ?? { type: 'doc', content: [{ type: 'paragraph' }] }) as JSONContent,
    shouldRerenderOnTransaction: true,
    editorProps: {
      attributes: { class: 'conduite-text', 'aria-label': label },
      handlePaste: (_view, event) => {
        const files = [...(event.clipboardData?.files ?? [])];
        if (!files.some((f) => f.type.startsWith('image/'))) return false;
        void insertFiles(files);
        return true;
      },
      handleDrop: (_view, event) => {
        const files = [...((event as DragEvent).dataTransfer?.files ?? [])];
        if (!files.some((f) => f.type.startsWith('image/'))) return false;
        event.preventDefault();
        void insertFiles(files);
        return true;
      },
    },
    onUpdate: ({ editor: changed }) => onChange(changed.getJSON() as ConduiteDoc),
  });
  editorRef.current = editor;

  if (!editor) return null;
  return (
    <div className="conduite-editor">
      <Toolbar editor={editor} onPicture={() => picker.current?.click()} />
      <input
        ref={picker}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(event) => {
          void insertFiles([...(event.target.files ?? [])]);
          event.target.value = '';
        }}
      />
      {problem && <p className="conduite-problem">{problem}</p>}
      <EditorContent editor={editor} />
    </div>
  );
}

/** The same text, read only: on the personal pages, and in the régie's preview. */
export function ConduiteView({ doc }: { doc: ConduiteDoc }) {
  const editor = useEditor({
    extensions: extensions(),
    content: doc as JSONContent,
    editable: false,
    editorProps: { attributes: { class: 'conduite-text is-read' } },
  });
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.commands.setContent(doc as JSONContent);
  }, [editor, doc]);
  return <EditorContent editor={editor} />;
}
