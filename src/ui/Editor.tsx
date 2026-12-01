/**
 * Block editor (TipTap) storing Markdown. Selecting text shows a bubble menu that turns
 * the selection into a new object (task, person, meeting…) or links it to an existing one;
 * the selection becomes a link `[text](yanota:<id>)`.
 */
import { Markdown } from '@tiptap/markdown';
import { EditorContent, useEditor, type Editor as TEditor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import Placeholder from '@tiptap/extension-placeholder';
import StarterKit from '@tiptap/starter-kit';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ulid } from 'ulid';
import { repo } from '../app';
import { idFromHref, objectHref } from '../core/links';
import { getType, type PropValue, type YObject } from '../core/types';
import { ObjectPicker } from './ObjectPicker';
import { useCancelOnDelete } from './pendingSaves';

const QUICK_TYPES = ['task', 'person', 'meeting', 'project', 'note'];
const SAVE_DELAY = 500;

interface Props {
  obj: YObject;
}

export function Editor({ obj }: Props) {
  const navigate = useNavigate();
  const lastSaved = useRef(obj.body);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [linking, setLinking] = useState<{ text: string } | null>(null);
  const [toast, setToast] = useState<YObject | null>(null);

  const save = (editor: TEditor) => {
    // No trailing blank lines (TipTap keeps an empty trailing paragraph after lists etc.).
    const md = editor.getMarkdown().trimEnd();
    lastSaved.current = md;
    void repo.update(obj.id, { body: md });
  };

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        link: {
          openOnClick: false,
          autolink: true,
          protocols: ['yanota'],
          isAllowedUri: (url, ctx) => url.startsWith('yanota:') || ctx.defaultValidate(url),
        },
      }),
      Placeholder.configure({ placeholder: 'Write something… select text to turn it into a task, person, meeting…' }),
      Markdown,
    ],
    content: obj.body,
    contentType: 'markdown',
    onUpdate: ({ editor }) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        save(editor);
      }, SAVE_DELAY);
    },
    // Leaving the editor saves right away (don't leave edits waiting on the debounce).
    onBlur: ({ editor }) => {
      if (!timer.current) return;
      clearTimeout(timer.current);
      timer.current = null;
      save(editor);
    },
  });

  useCancelOnDelete(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  });

  // Flush pending edits when leaving the page.
  useEffect(
    () => () => {
      if (timer.current && editor && !editor.isDestroyed) {
        clearTimeout(timer.current);
        save(editor);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [editor],
  );

  // Body changed elsewhere (sync from another device) while we're not typing: reload it.
  useEffect(() => {
    if (!editor || editor.isFocused || timer.current) return;
    if (obj.body.trim() === lastSaved.current.trim()) return;
    lastSaved.current = obj.body;
    editor.commands.setContent(obj.body, { contentType: 'markdown', emitUpdate: false });
  }, [editor, obj.body]);

  const selectedText = () => {
    if (!editor) return '';
    const { from, to } = editor.state.selection;
    return editor.state.doc.textBetween(from, to, ' ').trim().replace(/\s+/g, ' ');
  };

  const linkSelection = (id: string) => {
    editor?.chain().focus().setLink({ href: objectHref(id) }).run();
  };

  const createFromSelection = async (type: string) => {
    const text = selectedText();
    if (!text) return;
    const props: Record<string, PropValue> = {};
    // Created from a daily note: meetings default to that day.
    if (type === 'meeting' && obj.type === 'daily' && typeof obj.props.date === 'string') {
      props.start = `${obj.props.date}T09:00`;
    }
    // Link the selection before the (asynchronous) save, so the link goes on the text selected at
    // the click even if the selection changes while the object is being created.
    const id = ulid();
    linkSelection(id);
    const created = await repo.create(type, text.slice(0, 200), {
      id,
      props,
      body: `Created from [${obj.title.replace(/[[\]]/g, '') || 'Untitled'}](${objectHref(obj.id)}).\n`,
    });
    setToast(created);
    setTimeout(() => setToast((t) => (t?.id === created.id ? null : t)), 4000);
  };

  // Where the mouse went down: a click that ends a drag (selecting link text) must not follow the link.
  const downAt = useRef<{ x: number; y: number } | null>(null);
  const onMouseDown = (e: React.MouseEvent) => {
    downAt.current = { x: e.clientX, y: e.clientY };
  };

  const onClick = (e: React.MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    const d = downAt.current;
    if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4) return;
    const href = a.getAttribute('href');
    const id = idFromHref(href);
    if (id) {
      e.preventDefault();
      navigate(`/o/${id}`);
    } else if (href && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      window.open(href, '_blank', 'noopener');
    }
  };

  if (!editor) return null;

  return (
    <div className="editor" onMouseDown={onMouseDown} onClick={onClick}>
      <BubbleMenu
        editor={editor}
        shouldShow={({ editor, state }) => editor.isEditable && !state.selection.empty && !editor.isActive('codeBlock')}
      >
        <div className="bubble">
          <span className="bubble-label">Make</span>
          {QUICK_TYPES.map((t) => (
            <button key={t} onMouseDown={(e) => e.preventDefault()} onClick={() => createFromSelection(t)} title={`Create ${t} from selection`}>
              {getType(t).icon} {getType(t).label}
            </button>
          ))}
          <span className="bubble-sep" />
          <button onMouseDown={(e) => e.preventDefault()} onClick={() => setLinking({ text: selectedText() })}>
            🔗 Link…
          </button>
          {editor.isActive('link') && (
            <button onMouseDown={(e) => e.preventDefault()} onClick={() => editor.chain().focus().unsetLink().run()}>
              Unlink
            </button>
          )}
          <span className="bubble-sep" />
          <button className={editor.isActive('bold') ? 'on' : ''} onClick={() => editor.chain().focus().toggleBold().run()}>
            <b>B</b>
          </button>
          <button className={editor.isActive('italic') ? 'on' : ''} onClick={() => editor.chain().focus().toggleItalic().run()}>
            <i>I</i>
          </button>
        </div>
      </BubbleMenu>
      <EditorContent editor={editor} />
      {linking && (
        <ObjectPicker
          initialQuery={linking.text}
          placeholder="Link selection to…"
          onClose={() => {
            setLinking(null);
            editor.commands.focus();
          }}
          onPick={(o) => {
            setLinking(null);
            linkSelection(o.id);
          }}
        />
      )}
      {toast && (
        <div className="toast">
          {getType(toast.type).icon} Created {getType(toast.type).label.toLowerCase()} “{toast.title}” —{' '}
          <a href={`/o/${toast.id}`} onClick={(e) => { e.preventDefault(); navigate(`/o/${toast.id}`); }}>
            open
          </a>
        </div>
      )}
    </div>
  );
}
