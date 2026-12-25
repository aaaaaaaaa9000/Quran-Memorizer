// Optional Google sign-in. It uses the same Firebase project as the "فلوسي" app, only to prove who
// the user is: the progress itself is still saved by the n8n workflow (see progressSync.ts).
//
// Firebase is loaded on demand, so people who never sign in don't download it.
import type { Auth, User } from 'firebase/auth';

export interface Account {
  uid: string;
  email: string;
}

export type SignInFailure = 'cancelled' | 'blocked' | 'unavailable' | 'error';

// Public web config: access is controlled by Firebase's authorized domains, not by hiding this.
const FIREBASE_CONFIG = {
  projectId: 'gen-lang-client-0360132284',
  appId: '1:264656624583:web:6c611f69fcdc8781e797e2',
  apiKey: 'AIzaSyCytn2j2jjHhHDl2LE90a2U_AimRA3PLvI',
  authDomain: 'gen-lang-client-0360132284.firebaseapp.com',
};
const EMULATOR_URL = import.meta.env.VITE_AUTH_EMULATOR_URL; // local testing only

const FAILURES: Record<string, SignInFailure> = {
  'auth/popup-closed-by-user': 'cancelled',
  'auth/cancelled-popup-request': 'cancelled',
  'auth/user-cancelled': 'cancelled',
  'auth/popup-blocked': 'blocked',
  'auth/unauthorized-domain': 'unavailable',
  'auth/operation-not-supported-in-this-environment': 'unavailable',
};

type Firebase = typeof import('firebase/auth') & { auth: Auth };
let loading: Promise<Firebase> | null = null;

const load = (): Promise<Firebase> => {
  loading ??= (async () => {
    const [{ initializeApp }, sdk] = await Promise.all([import('firebase/app'), import('firebase/auth')]);
    const auth = sdk.getAuth(initializeApp(FIREBASE_CONFIG));
    auth.languageCode = 'ar';
    if (EMULATOR_URL) sdk.connectAuthEmulator(auth, EMULATOR_URL, { disableWarnings: true });
    return { ...sdk, auth };
  })().catch(e => {
    loading = null; // offline: try again next time
    throw e;
  });
  return loading;
};

/** Load Firebase ahead of the click: browsers block popups that open too long after it. */
export const prepareSignIn = () => void load().catch(() => {});

export const signIn = async (): Promise<{ account: Account; token: string } | SignInFailure> => {
  try {
    const { auth, signInWithPopup, GoogleAuthProvider } = await load();
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' }); // shared family devices
    const { user } = await signInWithPopup(auth, provider);
    return { account: toAccount(user), token: await user.getIdToken() };
  } catch (e) {
    const failure = FAILURES[(e as { code?: string }).code ?? ''];
    if (!failure) console.error('Google sign-in failed', e);
    return failure ?? 'error';
  }
};

const toAccount = (user: User): Account => ({ uid: user.uid, email: user.email ?? '' });

/** Proof of identity for the server, or null if this account is no longer signed in here. Throws when offline. */
export const getToken = async (uid: string): Promise<string | null> => {
  const { auth } = await load();
  await auth.authStateReady();
  if (auth.currentUser?.uid !== uid) return null;
  try {
    return await auth.currentUser.getIdToken();
  } catch (e) {
    if ((e as { code?: string }).code === 'auth/network-request-failed') throw e;
    return null; // access was revoked or the account was disabled
  }
};

export const signOut = async () => {
  const { auth } = await load();
  await auth.signOut();
};
