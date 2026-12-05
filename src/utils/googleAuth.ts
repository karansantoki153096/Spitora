import type { Auth, GoogleAuthProvider, User } from 'firebase/auth';
import { isFirebaseConfigured } from './firebaseConfig.ts';

export const GOOGLE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
] as const;

let googleProvider: GoogleAuthProvider | null = null;
let firebaseLoaded = false;

// In-memory access token cache ONLY (never stored in localStorage or sessionStorage).
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export function isFirebaseGoogleConfigured(): boolean {
  return isFirebaseConfigured();
}

async function loadFirebaseAuthModules(): Promise<{
  auth: Auth;
  provider: GoogleAuthProvider;
  authMod: typeof import('firebase/auth');
}> {
  if (!isFirebaseGoogleConfigured()) {
    throw new Error('Google Sign-In is not configured.');
  }
  const [authMod, firebaseMod] = await Promise.all([
    import('firebase/auth'),
    import('./firebase.ts'),
  ]);
  firebaseLoaded = true;
  const auth = firebaseMod.getFirebaseAuth();
  if (!googleProvider) {
    const provider = new authMod.GoogleAuthProvider();
    for (const scope of GOOGLE_OAUTH_SCOPES) {
      provider.addScope(scope);
    }
    provider.setCustomParameters({ prompt: 'select_account' });
    googleProvider = provider;
  }
  return { auth, provider: googleProvider, authMod };
}

export function initGoogleAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
): () => void {
  if (!isFirebaseGoogleConfigured()) {
    onAuthFailure?.();
    return () => {};
  }
  let cancelled = false;
  let unsub: (() => void) | null = null;
  void loadFirebaseAuthModules()
    .then(({ auth, authMod }) => {
      if (cancelled) return;
      unsub = authMod.onAuthStateChanged(auth, (user: User | null) => {
        if (user) {
          if (cachedAccessToken) {
            onAuthSuccess?.(user, cachedAccessToken);
          } else if (!isSigningIn) {
            cachedAccessToken = null;
            onAuthFailure?.();
          }
        } else {
          cachedAccessToken = null;
          onAuthFailure?.();
        }
      });
    })
    .catch(() => {
      if (!cancelled) onAuthFailure?.();
    });
  return () => {
    cancelled = true;
    unsub?.();
  };
}

// Must be invoked directly from a user click/interaction so browsers allow the sign-in popup.
export async function googleSignIn(): Promise<{
  user: User;
  idToken: string;
  accessToken: string;
}> {
  const { auth, provider, authMod } = await loadFirebaseAuthModules();
  try {
    isSigningIn = true;
    const result = await authMod.signInWithPopup(auth, provider);
    const idToken = await result.user.getIdToken(true);
    const credential = authMod.GoogleAuthProvider.credentialFromResult(result);
    if (!idToken && !credential?.accessToken) {
      throw new Error('Could not obtain Google sign-in token. Please try again.');
    }
    cachedAccessToken = credential?.accessToken || idToken;
    return {
      user: result.user,
      idToken,
      accessToken: credential?.accessToken || '',
    };
  } finally {
    isSigningIn = false;
  }
}

export async function getGoogleAccessToken(): Promise<string | null> {
  return cachedAccessToken;
}

export async function googleLogout(): Promise<void> {
  cachedAccessToken = null;
  if (!isFirebaseGoogleConfigured() || !firebaseLoaded) return;
  try {
    const { getFirebaseAuth } = await import('./firebase.ts');
    await getFirebaseAuth().signOut();
  } catch {
    // Non-fatal cleanup
  }
}
