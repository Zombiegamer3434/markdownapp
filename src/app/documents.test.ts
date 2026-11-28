import { get } from 'svelte/store';
import { beforeEach, describe, expect, it } from 'vitest';

import { createDocuments, type EditorHost } from './documents';
import { inMemoryFileBackend, type InMemoryFileBackendOptions } from './fileBackend';
import { activeIndex, addDoc, openDocs, setActive, type Doc } from './stores';

interface FakeEditor extends EditorHost {
  captures: number[];
  loads: number[];
  focusCount: number;
}

function fakeEditor(): FakeEditor {
  const editor: FakeEditor = {
    captures: [],
    loads: [],
    focusCount: 0,
    captureViewState(index) {
      editor.captures.push(index);
    },
    loadActive(index) {
      editor.loads.push(index);
    },
    focus() {
      editor.focusCount += 1;
    },
    isRenameInputFocused() {
      return false;
    }
  };
  return editor;
}

function setup(backendOptions: InMemoryFileBackendOptions = {}) {
  const backend = inMemoryFileBackend(backendOptions);
  const editor = fakeEditor();
  const notices: Array<{ text: string; error: boolean }> = [];
  const documents = createDocuments({
    backend,
    editor,
    notify: (text, error = false) => notices.push({ text, error }),
    autosaveDelay: 5
  });
  return { backend, editor, notices, documents };
}

const docs = () => get(openDocs);

/** Patch one store document in place, as the editor's onChange does. */
function patch(index: number, changes: Partial<Doc>): void {
  openDocs.update((list) =>
    list.map((doc, i) => (i === index ? { ...doc, ...changes } : doc))
  );
}
const active = (): number => get(activeIndex);

beforeEach(() => {
  openDocs.set([]);
  activeIndex.set(0);
});

describe('tabs', () => {
  it('adds an empty tab and activates it', async () => {
    addDoc({ content: 'welcome' });
    setActive(0);
    const { documents, editor } = setup();

    await documents.newTab();

    expect(docs()).toHaveLength(2);
    expect(active()).toBe(1);
    expect(docs()[1].content).toBe('');
    expect(docs()[1].name).toBe('Untitled.md');
    expect(docs()[1].dirty).toBe(false);
    expect(editor.loads).toContain(1);
  });

  it('cycles tabs and serialises selectTab calls', async () => {
    ['a', 'b', 'c'].forEach((content) => addDoc({ content, name: `${content}.md` }));
    setActive(0);
    const { documents } = setup();

    await documents.cycleTab(-1);
    expect(active()).toBe(2);

    const first = addDoc({ content: 'd', name: 'd.md' });
    // Not awaited: the queue must still land on one coherent document.
    const one = documents.selectTab(first);
    const two = documents.selectTab(0);
    await Promise.all([one, two]);

    expect([0, first]).toContain(active());
  });

  it('keeps tab ids stable when a middle tab closes', async () => {
    const a = addDoc({ content: 'a', name: 'a.md' });
    const b = addDoc({ content: 'b', name: 'b.md' });
    addDoc({ content: 'c', name: 'c.md' });
    setActive(0);
    const { documents } = setup();
    const idsBefore = docs().map((doc) => doc.id);

    await documents.closeTab(b);

    const idsAfter = docs().map((doc) => doc.id);
    expect(idsAfter).toEqual([idsBefore[0], idsBefore[2]]);
    expect(a).toBe(0);
  });

  it('double-closing the same index removes exactly one tab', async () => {
    addDoc({ content: 'a', name: 'a.md' });
    addDoc({ content: 'b', name: 'b.md' });
    setActive(0);
    const { documents } = setup();

    await Promise.all([documents.closeTab(0), documents.closeTab(0)]);

    expect(docs()).toHaveLength(1);
    expect(docs()[0].name).toBe('b.md');
  });

  it('replaces the last tab with a pristine untitled one', async () => {
    addDoc({ content: '', name: 'Only.md' });
    setActive(0);
    const { documents } = setup();

    await documents.closeTab(0);

    expect(docs()).toHaveLength(1);
    expect(docs()[0].content).toBe('');
    expect(docs()[0].dirty).toBe(false);
    expect(docs()[0].path).toBeNull();
  });
});

describe('opening', () => {
  it('reuses a pristine untitled tab', async () => {
    addDoc({ content: 'welcome' });
    setActive(0);
    const { backend, documents, editor } = setup({
      files: { '/tmp/note.md': '# Note\r\n\r\nbody' }
    });

    await documents.openPath('/tmp/note.md');

    expect(docs()).toHaveLength(1);
    expect(docs()[0].path).toBe('/tmp/note.md');
    expect(docs()[0].name).toBe('note.md');
    // The store keeps CodeMirror's LF form; CRLF is restored on the way out.
    expect(docs()[0].content).toBe('# Note\n\nbody');
    expect(docs()[0].eol).toBe('\r\n');
    expect(backend.readCalls).toEqual(['/tmp/note.md']);
    expect(editor.loads).toContain(0);
  });

  it('adds a tab when the untitled one is dirty', async () => {
    addDoc({ content: 'welcome', dirty: true });
    setActive(0);
    const { documents } = setup({ files: { '/tmp/note.md': 'body' } });

    await documents.openPath('/tmp/note.md');

    expect(docs()).toHaveLength(2);
    expect(active()).toBe(1);
    expect(docs()[1].path).toBe('/tmp/note.md');
  });

  it('switches to an already-open path instead of duplicating it', async () => {
    addDoc({ content: 'one', path: '/tmp/one.md', name: 'one.md' });
    addDoc({ content: 'two', path: '/tmp/two.md', name: 'two.md' });
    setActive(1);
    const { backend, documents } = setup();

    await documents.openPath('/tmp/one.md');

    expect(docs()).toHaveLength(2);
    expect(active()).toBe(0);
    expect(backend.readCalls).toEqual([]);
  });

  it('opens through the OS dialog into a pristine tab', async () => {
    addDoc({ content: '' });
    setActive(0);
    const { documents } = setup({
      openQueue: [{ path: '/tmp/dialog.md', contents: 'from dialog', mtime: 5, eol: '\n' }]
    });

    await documents.openViaDialog();

    expect(docs()).toHaveLength(1);
    expect(docs()[0].path).toBe('/tmp/dialog.md');
    expect(docs()[0].content).toBe('from dialog');
  });

  it('reports a failed read without adding a tab', async () => {
    const { documents, notices } = setup();

    await documents.openPath('/tmp/missing.md');

    expect(docs()).toHaveLength(0);
    expect(notices.some((notice) => notice.text === 'Could not open missing.md')).toBe(true);
  });
});

describe('autosave', () => {
  function seedSaved(content = 'body') {
    addDoc({ path: '/tmp/a.md', name: 'a.md', content, mtime: 10 });
    setActive(0);
  }

  it('writes the debounced snapshot and clears dirty', async () => {
    seedSaved();
    const { backend, documents } = setup({ files: { '/tmp/a.md': { contents: 'body', mtime: 10 } } });

    patch(0, { content: 'body plus', dirty: true });
    documents.scheduleAutosave();
    const ok = await documents.flushAutosave();

    expect(ok).toBe(true);
    expect(backend.saveCalls).toEqual([
      { path: '/tmp/a.md', contents: 'body plus', expectedMtime: 10 }
    ]);
    expect(docs()[0].dirty).toBe(false);
    expect(docs()[0].mtime).not.toBe(10);
  });

  it('never writes an untitled tab', async () => {
    addDoc({ content: 'draft', dirty: true });
    setActive(0);
    const { backend, documents } = setup();

    documents.scheduleAutosave();
    const ok = await documents.flushAutosave();

    expect(ok).toBe(true);
    expect(backend.saveCalls).toEqual([]);
    expect(docs()[0].dirty).toBe(true);
  });

  it('keeps a conflicted tab dirty and blocks the debounce', async () => {
    seedSaved();
    const { backend, documents } = setup({
      files: { '/tmp/a.md': { contents: 'changed elsewhere', mtime: 99 } }
    });

    patch(0, { content: 'mine', dirty: true });
    documents.scheduleAutosave();
    const ok = await documents.flushAutosave();

    expect(ok).toBe(false);
    expect(docs()[0].dirty).toBe(true);
    expect(backend.saveCalls).toHaveLength(1);

    // The timer must not re-attempt the same conflict.
    patch(0, { content: 'mine plus' });
    documents.scheduleAutosave();
    await documents.flushAutosave();
    expect(backend.saveCalls).toHaveLength(1);
  });

  it('retries after an explicit save once the disk settles', async () => {
    seedSaved();
    const { backend, documents } = setup({
      files: { '/tmp/a.md': { contents: 'changed elsewhere', mtime: 99 } }
    });
    patch(0, { content: 'mine', dirty: true });
    await documents.flushAutosave();
    expect(docs()[0].dirty).toBe(true);

    // Pretend the user resolved the external edit; the baseline now matches.
    backend.files.get('/tmp/a.md')!.mtime = docs()[0].mtime ?? 0;
    await documents.saveActive();

    expect(docs()[0].dirty).toBe(false);
    expect(docs()[0].content).toBe('mine');
  });
});

describe('save and save-as', () => {
  it('save-as writes the path and renames the tab', async () => {
    addDoc({ content: 'draft', dirty: true });
    setActive(0);
    const { backend, documents } = setup({ savePathQueue: ['/tmp/new.md'] });

    await documents.saveAsActive();

    expect(backend.saveCalls).toEqual([
      { path: '/tmp/new.md', contents: 'draft', expectedMtime: null }
    ]);
    expect(docs()[0].path).toBe('/tmp/new.md');
    expect(docs()[0].name).toBe('new.md');
    expect(docs()[0].dirty).toBe(false);
  });

  it('refuses save-as onto a path open in another tab', async () => {
    addDoc({ content: 'one', path: '/tmp/one.md', name: 'one.md' });
    addDoc({ content: 'two', dirty: true });
    setActive(1);
    const { backend, documents, notices } = setup({ savePathQueue: ['/tmp/one.md'] });

    await documents.saveAsActive();

    expect(backend.saveCalls).toEqual([]);
    expect(docs()).toHaveLength(2);
    expect(docs()[1].path).toBeNull();
    expect(notices.some((notice) => notice.text.includes('already open'))).toBe(true);
  });

  it('restores CRLF when saving a CRLF document', async () => {
    addDoc({ path: '/tmp/crlf.md', name: 'crlf.md', content: 'a\nb', eol: '\r\n', mtime: 1 });
    setActive(0);
    const { backend, documents } = setup({
      files: { '/tmp/crlf.md': { contents: 'a\r\nb', mtime: 1, eol: '\r\n' } }
    });

    await documents.saveActive();

    expect(backend.saveCalls[0].contents).toBe('a\r\nb');
  });

  it('does nothing when the backend is unavailable', async () => {
    addDoc({ content: 'draft', dirty: true });
    setActive(0);
    const { backend, documents } = setup({ available: false, savePathQueue: ['/tmp/new.md'] });

    await documents.saveActive();
    await documents.saveAsActive();

    expect(backend.saveCalls).toEqual([]);
  });
});

describe('rename', () => {
  it('adds the markdown suffix to an untitled tab', async () => {
    addDoc({ content: 'draft', name: 'Untitled.md' });
    setActive(0);
    const { documents } = setup();

    await documents.renameTab(0, '  notes  ');

    expect(docs()[0].name).toBe('notes.md');
    expect(docs()[0].path).toBeNull();
  });

  it('rejects separators and duplicate untitled names', async () => {
    addDoc({ content: 'a', name: 'one.md' });
    addDoc({ content: 'b', name: 'two.md' });
    setActive(0);
    const { documents, notices } = setup();

    await documents.renameTab(0, 'bad/name');
    expect(docs()[0].name).toBe('one.md');
    expect(notices.at(-1)?.text).toBe('Names cannot contain "/" or "\\"');

    await documents.renameTab(0, 'two');
    expect(docs()[0].name).toBe('one.md');
    expect(notices.at(-1)?.text).toContain('already open');
  });

  it('renames a saved file through the backend and updates the path', async () => {
    addDoc({ content: 'body', path: '/tmp/whisper/disk.md', name: 'disk.md' });
    setActive(0);
    const { backend, documents } = setup({
      files: { '/tmp/whisper/disk.md': 'body' }
    });

    await documents.renameTab(0, 'renamed');

    expect(backend.renameCalls).toEqual([
      { oldPath: '/tmp/whisper/disk.md', newPath: '/tmp/whisper/renamed.md' }
    ]);
    expect(docs()[0].path).toBe('/tmp/whisper/renamed.md');
    expect(docs()[0].name).toBe('renamed.md');
    expect(backend.files.has('/tmp/whisper/renamed.md')).toBe(true);
  });

  it('honours the DEV rename seam', async () => {
    addDoc({ content: 'body', path: '/tmp/disk.md', name: 'disk.md' });
    setActive(0);
    const { backend, documents } = setup();
    const calls: Array<[string, string]> = [];

    documents.setRenameFile(async (oldPath, newPath) => {
      calls.push([oldPath, newPath]);
    });
    await documents.renameTab(0, 'other');

    expect(calls).toEqual([['/tmp/disk.md', '/tmp/other.md']]);
    expect(backend.renameCalls).toEqual([]);
    expect(docs()[0].path).toBe('/tmp/other.md');
  });

  it('reports a failed disk rename and keeps the old path', async () => {
    addDoc({ content: 'body', path: '/tmp/disk.md', name: 'disk.md' });
    setActive(0);
    const { documents, notices } = setup();

    // No file exists on the fake disk, so the rename rejects.
    await documents.renameTab(0, 'other');

    expect(docs()[0].path).toBe('/tmp/disk.md');
    expect(notices.at(-1)?.text).toContain('Could not rename disk.md');
  });
});

describe('close and quit prompts', () => {
  it('prompts for a dirty untitled tab and honours a decline', async () => {
    addDoc({ content: 'draft', dirty: true });
    setActive(0);
    const { backend, documents } = setup({ confirmAnswer: false });

    await documents.closeTab(0);

    expect(docs()).toHaveLength(1);
    expect(docs()[0].dirty).toBe(true);
    expect(backend.confirmCalls).toHaveLength(1);
    expect(backend.confirmCalls[0]).toContain('unsaved changes');
  });

  it('closes a dirty untitled tab after confirmation', async () => {
    addDoc({ content: 'draft', dirty: true });
    setActive(0);
    const { backend, documents } = setup({ confirmAnswer: true });

    await documents.closeTab(0);

    expect(docs()).toHaveLength(1);
    expect(docs()[0].content).toBe('');
    expect(docs()[0].dirty).toBe(false);
    expect(backend.confirmCalls).toHaveLength(1);
  });

  it('does not prompt for a pristine tab', async () => {
    addDoc({ content: '' });
    setActive(0);
    const { backend, documents } = setup();

    await documents.closeTab(0);

    expect(backend.confirmCalls).toEqual([]);
  });

  it('quits only after a confirmed flush', async () => {
    addDoc({ content: 'draft', dirty: true });
    setActive(0);
    const { backend, documents } = setup({ confirmAnswer: false });

    await documents.quit();
    expect(backend.quitCalls).toBe(0);

    backend.confirmAnswer = true;
    await documents.quit();
    expect(backend.quitCalls).toBe(1);
  });

  it('does not call quit in browser dev', async () => {
    const { backend, documents } = setup({ available: false });

    await documents.quit();

    expect(backend.quitCalls).toBe(0);
  });
});
