import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getAuth,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);

export async function signUpWithEmail(
  email: string,
  password: string,
  displayName?: string,
) {
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (displayName?.trim()) {
    await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 80) });
  }
  try {
    await sendEmailVerification(cred.user);
  } catch {
    // non-fatal if rate-limited; user can resend verification later
  }
  return cred;
}

export const signInWithEmail = (email: string, password: string) =>
  signInWithEmailAndPassword(auth, email.trim(), password);

export const sendResetPasswordEmail = (email: string) =>
  sendPasswordResetEmail(auth, email.trim());

export async function sendVerificationToCurrentUser() {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in first to verify your email address.');
  await sendEmailVerification(user);
}

/**
 * Reauthenticates the currently signed-in user before sensitive actions
 * (account/company deletion, backup restore, or security changes).
 */
export async function reauthenticateCurrentUser(password?: string) {
  const user = auth.currentUser;
  if (!user) throw new Error('No active signed-in session.');
  const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');
  if (hasPasswordProvider && password && user.email) {
    const credential = EmailAuthProvider.credential(user.email, password);
    return reauthenticateWithCredential(user, credential);
  }
  return reauthenticateWithPopup(user, googleAuthProvider);
}

export const logOut = () => signOut(auth);

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in to sync cloud data.');
  }
  let token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  let res = await fetch(input, { ...init, headers });
  // Transparently refresh once if ID token expired
  if (res.status === 401) {
    token = await user.getIdToken(true);
    headers.set('Authorization', `Bearer ${token}`);
    res = await fetch(input, { ...init, headers });
  }
  return res;
}
