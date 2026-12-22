import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';

import { expoProjectFiles } from '@/services/storage/expoProjectFiles';
import type { VideoDraft } from '@/types/project';

interface DraftStore {
  draft: VideoDraft | null;
  /** Replaces the draft and deletes the previous one's temporary files. */
  setDraft(next: VideoDraft | null): void;
  /** Forgets the draft after its files have been moved into a project. */
  consumeDraft(): void;
}

const Context = createContext<DraftStore | null>(null);

export function DraftProvider({ children }: { children: ReactNode }) {
  const [draft, setState] = useState<VideoDraft | null>(null);
  const current = useRef<VideoDraft | null>(null);

  const setDraft = useCallback((next: VideoDraft | null) => {
    const previous = current.current;
    if (previous && previous.videoUri !== next?.videoUri) {
      expoProjectFiles.discardTemporary(previous.videoUri);
      expoProjectFiles.discardTemporary(previous.thumbnailUri);
    }
    current.current = next;
    setState(next);
  }, []);

  const consumeDraft = useCallback(() => {
    current.current = null;
    setState(null);
  }, []);

  const value = useMemo(() => ({ draft, setDraft, consumeDraft }), [draft, setDraft, consumeDraft]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useDraft(): DraftStore {
  const store = useContext(Context);
  if (!store) throw new Error('useDraft must be used inside DraftProvider');
  return store;
}
