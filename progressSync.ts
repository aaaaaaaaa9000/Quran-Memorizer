// Online copy of the child's progress, shared between devices that use the same Google account,
// or the same code when nobody is signed in.
//
// localStorage stays the source the app works from, so everything keeps working offline.
// Each value carries the time it last changed, and merging keeps the newest one. That way
// two devices can both change things while offline and nothing is lost when they meet.
import { useCallback, useEffect, useRef, useState } from 'react';
import { getToken, signIn, signOut, type Account, type SignInFailure } from './account';

type Stamp = [value: number, changedAt: number];
type Stamps = Record<string, Stamp>;
export type AyahSets = Record<number, Set<number>>;

export interface Progress {
  /** Memorized ayahs: "surah:ayah" -> [1 or 0, time] */
  m: Stamps;
  /** Bookmarks: "surah:ayah" -> [1 or 0, time] */
  b: Stamps;
  /** Last ayah index in each surah: "surah" -> [index, time] */
  p: Stamps;
  /** Last opened surah: "surah" -> [number, time] */
  l: Stamps;
}

/** Where the online copy lives. A signed-in device uses the account and has no code. */
interface Identity {
  code: string | null;
  account: Account | null;
}

interface SyncState extends Identity {
  progress: Progress;
}

/** 'signed-out': the Google session on this device ended, so saving online is paused until signing in again. */
export type SyncStatus = 'idle' | 'saving' | 'saved' | 'error' | 'signed-out';
export type LinkResult = 'ok' | 'invalid' | 'not-found' | 'error';
export type SignInResult = 'ok' | SignInFailure;
type ExchangeResult = 'ok' | 'not-found' | 'signed-out' | 'error';

const NO_PROGRESS: Progress = { m: {}, b: {}, p: {}, l: {} };

const SYNC_URL = import.meta.env.VITE_SYNC_URL || 'https://n8n.aaaaaaaaa9000.cloud/webhook/quran-progress';
const STORAGE_KEY = 'quranMemorizer_sync';
const SAVE_DELAY_MS = 4000;
const RECHECK_MS = 60_000;
const REQUEST_TIMEOUT_MS = 15_000;
// Time given to progress made before online saving existed: any later change wins over it.
const LEGACY_TIME = 1;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no look-alikes (I, L, O, 0, 1)
const CODE_LENGTH = 12;

export const formatCode = (code: string) => code.match(/.{1,4}/g)?.join('-') ?? code;

const normalizeCode = (input: string): string | null => {
  const code = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.length === CODE_LENGTH && [...code].every(c => CODE_ALPHABET.includes(c)) ? code : null;
};

const createCode = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(CODE_LENGTH)), n => CODE_ALPHABET[n % CODE_ALPHABET.length]).join('');

const mergeStamps = (a: Stamps, b: Stamps): Stamps => {
  const result = { ...a };
  for (const key in b) {
    const mine = result[key];
    const other = b[key];
    if (!mine || other[1] > mine[1] || (other[1] === mine[1] && other[0] > mine[0])) result[key] = other;
  }
  return result;
};

const mergeProgress = (a: Progress, b: Progress): Progress => ({
  m: mergeStamps(a.m, b.m),
  b: mergeStamps(a.b, b.b),
  p: mergeStamps(a.p, b.p),
  l: mergeStamps(a.l, b.l),
});

/** Never go back in time, even if this device's clock is behind the other one. */
const nextTime = (previous: Stamp | undefined, now: number) => (previous ? Math.max(now, previous[1] + 1) : now);

/** Records what changed in the sets since the last call. Returns the same object if nothing did. */
const stampSets = (stamps: Stamps, sets: AyahSets, now: number): Stamps => {
  const changes: Stamps = {};
  for (const surah in sets) {
    for (const ayah of sets[surah]) {
      const key = `${surah}:${ayah}`;
      if (stamps[key]?.[0] !== 1) changes[key] = [1, nextTime(stamps[key], now)];
    }
  }
  for (const key in stamps) {
    if (stamps[key][0] !== 1) continue;
    const [surah, ayah] = key.split(':').map(Number);
    if (!sets[surah]?.has(ayah)) changes[key] = [0, nextTime(stamps[key], now)];
  }
  return Object.keys(changes).length > 0 ? { ...stamps, ...changes } : stamps;
};

const toSets = (stamps: Stamps): AyahSets => {
  const sets: AyahSets = {};
  for (const key in stamps) {
    if (stamps[key][0] !== 1) continue;
    const [surah, ayah] = key.split(':').map(Number);
    (sets[surah] ??= new Set()).add(ayah);
  }
  return sets;
};

const loadState = (): SyncState | null => {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as SyncState | null;
    if (!saved?.progress) return null;
    const { m = {}, b = {}, p = {}, l = {} } = saved.progress;
    return { code: saved.code ?? null, account: saved.account ?? null, progress: { m, b, p, l } };
  } catch {
    return null;
  }
};

interface ProgressSyncOptions {
  memorized: AyahSets;
  bookmarked: AyahSets;
  positionsRef: { readonly current: Record<number, number> };
  /** Used to notice that `positionsRef` changed. */
  ayahIndex: number;
  lastSurah: number;
  /** The progress was replaced by a newer one (another device, or signing out). `resume` is false once the user started using the app. */
  onRemoteProgress: (remote: {
    memorized: AyahSets;
    bookmarked: AyahSets;
    positions: Record<number, number>;
    lastSurah: number;
    resume: boolean;
  }) => void;
}

export function useProgressSync(options: ProgressSyncOptions) {
  const { memorized, bookmarked, ayahIndex, lastSurah } = options;
  const [code, setCode] = useState<string | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [status, setStatus] = useState<SyncStatus>('idle');
  const stateRef = useRef<SyncState | null>(null);
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const timerRef = useRef<number | null>(null);
  const busyRef = useRef(false);
  const dirtyRef = useRef(false);
  const touchedRef = useRef(false);
  const lastSyncRef = useRef(0);

  const persist = (state: SyncState) => {
    stateRef.current = state;
    setCode(state.code);
    setAccount(state.account);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.error('Failed to save sync state', e);
    }
  };

  /** Replaces the progress on screen. */
  const show = (progress: Progress, resume: boolean) => {
    const positions: Record<number, number> = {};
    for (const surah in progress.p) positions[Number(surah)] = progress.p[surah][0];
    optionsRef.current.onRemoteProgress({
      memorized: toSets(progress.m),
      bookmarked: toSets(progress.b),
      positions,
      lastSurah: progress.l.surah?.[0] ?? optionsRef.current.lastSurah,
      resume,
    });
  };

  /**
   * Sends this device's progress and takes in what the other devices saved.
   * `moveTo` is set when this device starts using another online copy.
   */
  const exchange = useCallback(async (
    target: { code: string; join: boolean } | { token: string },
    moveTo?: Identity & { discardLocal?: boolean },
  ): Promise<ExchangeResult> => {
    const start = stateRef.current;
    if (!start) return 'error';
    const own = (progress: Progress): Progress => {
      if (moveTo?.discardLocal) return NO_PROGRESS;
      // When joining, continue from the surah the other device was on.
      return moveTo ? { ...progress, l: {} } : progress;
    };
    const body = JSON.stringify({ ...target, progress: own(start.progress) });
    // text/plain keeps this a simple request, so the browser sends no extra preflight.
    const response = await fetch(SYNC_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body,
      keepalive: body.length < 50_000, // lets the last save finish while the app is closing
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), // a hung request must not block later saves
    });
    if (response.status === 404) return 'not-found';
    if (response.status === 401) return 'signed-out';
    if (!response.ok) return 'error';
    const data = (await response.json()) as { ok?: boolean; progress?: Progress };
    if (!data.ok || !data.progress) return 'error';

    // Changes made while waiting for the answer are in stateRef, so merge into that.
    const current = stateRef.current!;
    if (!moveTo && (current.code !== start.code || current.account?.uid !== start.account?.uid)) {
      return 'ok'; // signed in or out meanwhile: this answer belongs to the previous online copy
    }
    const before = current.progress;
    const merged = mergeProgress(own(before), data.progress);
    const { code: nextCode, account: nextAccount } = moveTo ?? current;
    persist({ code: nextCode, account: nextAccount, progress: merged });
    lastSyncRef.current = Date.now();
    if (JSON.stringify(before) !== JSON.stringify(merged)) show(merged, !!moveTo || !touchedRef.current);
    return 'ok';
  }, []);

  const syncNow = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const state = stateRef.current;
    if (!state) return;
    let { code: currentCode } = state;
    if (!currentCode && !state.account) {
      // Nothing worth saving yet: don't create an online copy for someone just looking around.
      if (Object.keys(state.progress.m).length + Object.keys(state.progress.b).length === 0) return;
      currentCode = createCode();
      persist({ ...state, code: currentCode });
    }
    if (busyRef.current) {
      dirtyRef.current = true;
      return;
    }
    busyRef.current = true;
    dirtyRef.current = false;
    setStatus('saving');
    let result: ExchangeResult = 'error';
    try {
      if (state.account) {
        const token = await getToken(state.account.uid);
        result = token ? await exchange({ token }) : 'signed-out';
      } else {
        result = await exchange({ code: currentCode!, join: false });
      }
    } catch {
      // Offline or server down: everything is still on this device and goes out next time.
    }
    busyRef.current = false;
    setStatus(result === 'ok' ? 'saved' : result === 'signed-out' ? 'signed-out' : 'error');
    if (dirtyRef.current) scheduleRef.current();
  }, [exchange]);

  const scheduleRef = useRef(() => {});
  scheduleRef.current = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => void syncNow(), SAVE_DELAY_MS);
  };

  // Record every local change, then save it online shortly after.
  useEffect(() => {
    const previous = stateRef.current ?? loadState();
    const { progress, ...identity }: SyncState = previous ?? { code: null, account: null, progress: NO_PROGRESS };
    const now = previous ? Date.now() : LEGACY_TIME;
    const allPositions = optionsRef.current.positionsRef.current;

    const p = { ...progress.p };
    let positionsChanged = false;
    for (const surah in allPositions) {
      const value = allPositions[surah];
      if (p[surah]?.[0] === value) continue;
      // Just opening a surah lands on its first ayah; that must not beat a real position elsewhere.
      p[surah] = [value, !p[surah] && value === 0 ? LEGACY_TIME : nextTime(p[surah], now)];
      positionsChanged = true;
    }
    const lastStamp = progress.l.surah;
    const l: Stamps = lastStamp?.[0] === lastSurah
      ? progress.l
      : { surah: [lastSurah, lastStamp ? nextTime(lastStamp, now) : LEGACY_TIME] };
    const next: Progress = {
      m: stampSets(progress.m, memorized, now),
      b: stampSets(progress.b, bookmarked, now),
      p: positionsChanged ? p : progress.p,
      l,
    };
    const firstRun = !stateRef.current;
    const changed = next.m !== progress.m || next.b !== progress.b || positionsChanged || l !== progress.l;
    if (firstRun || changed) persist({ ...identity, progress: next });
    if (firstRun) {
      void syncNow();
    } else if (changed) {
      scheduleRef.current();
    }
  }, [memorized, bookmarked, lastSurah, ayahIndex, syncNow]);

  useEffect(() => {
    const markTouched = () => { touchedRef.current = true; };
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        if (timerRef.current) void syncNow();
      } else if (Date.now() - lastSyncRef.current > RECHECK_MS) {
        void syncNow();
      }
    };
    const handleOnline = () => void syncNow();
    window.addEventListener('pointerdown', markTouched);
    window.addEventListener('keydown', markTouched);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pointerdown', markTouched);
      window.removeEventListener('keydown', markTouched);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [syncNow]);

  /** Join the progress of another device. Both sides are merged; nothing is deleted. */
  const linkTo = useCallback(async (input: string): Promise<LinkResult> => {
    const target = normalizeCode(input);
    const state = stateRef.current;
    if (!target || !state) return 'invalid';
    setStatus('saving');
    let result: ExchangeResult = 'error';
    try {
      // A signed-in device only brings the progress in; it keeps saving to the account.
      const next = state.account ? { code: null, account: state.account } : { code: target, account: null };
      result = await exchange({ code: target, join: true }, next);
    } catch {
      // Reported to the user as 'error'.
    }
    if (state.account) void syncNow();
    else setStatus(result === 'ok' || stateRef.current?.code ? 'saved' : 'idle');
    return result === 'signed-out' ? 'error' : result;
  }, [exchange, syncNow]);

  /** Move to the user's Google account. This device's progress is merged into the account's. */
  const signInWithGoogle = useCallback(async (): Promise<SignInResult> => {
    const signedIn = await signIn();
    if (typeof signedIn === 'string') return signedIn;
    const { account: next, token } = signedIn;
    const previous = stateRef.current?.account;
    // The session of another account ended here. Its progress must not leak into this one.
    const discardLocal = !!previous && previous.uid !== next.uid;
    if (discardLocal && !window.confirm(
      `التقدم الموجود على هذا الجهاز يخص حساباً آخر (${previous.email}). سيظهر تقدم الحساب الجديد بدلاً منه. هل تريد المتابعة؟`,
    )) {
      await signOut().catch(() => {});
      return 'cancelled';
    }
    setStatus('saving');
    let result: ExchangeResult = 'error';
    try {
      result = await exchange({ token }, { code: null, account: next, discardLocal });
    } catch {
      // Reported to the user as 'error'.
    }
    if (result === 'ok') {
      setStatus('saved');
      return 'ok';
    }
    // Leave everything as it was, so trying again starts clean.
    await signOut().catch(() => {});
    setStatus(previous ? 'signed-out' : stateRef.current?.code ? 'saved' : 'idle');
    return 'error';
  }, [exchange]);

  /** Sign out and clear this device, once everything on it is safely in the account. */
  const signOutOfGoogle = useCallback(async (): Promise<boolean> => {
    const current = stateRef.current?.account;
    if (!current) return true;
    setStatus('saving');
    try {
      const token = await getToken(current.uid);
      const result = token ? await exchange({ token }) : 'signed-out';
      if (result !== 'ok') {
        setStatus(result === 'signed-out' ? 'signed-out' : 'error');
        return false;
      }
      await signOut();
    } catch {
      setStatus('error');
      return false;
    }
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    persist({ code: null, account: null, progress: NO_PROGRESS });
    show(NO_PROGRESS, true);
    setStatus('idle');
    return true;
  }, [exchange]);

  return { code, account, status, syncNow, linkTo, signInWithGoogle, signOutOfGoogle };
}
