// Path: src/lib/firebase.js
import { getApp, getApps, initializeApp } from 'firebase/app'
import { GoogleAuthProvider, getAuth, signInWithPopup, signOut } from 'firebase/auth'
import bundledConfig from '../../firebase-applet-config.json'

function getFirebaseConfig() {
  return {
    ...bundledConfig,
    ...(import.meta.env.VITE_FIREBASE_PROJECT_ID ? { projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID } : {}),
    ...(import.meta.env.VITE_FIREBASE_API_KEY ? { apiKey: import.meta.env.VITE_FIREBASE_API_KEY } : {}),
    ...(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ? { authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN } : {}),
    ...(import.meta.env.VITE_FIREBASE_APP_ID ? { appId: import.meta.env.VITE_FIREBASE_APP_ID } : {}),
  }
}

function hasValidFirebaseConfig() {
  const cfg = getFirebaseConfig()
  return Boolean(
    cfg?.projectId &&
      cfg.projectId !== 'remixed-project-id' &&
      cfg.apiKey &&
      cfg.authDomain,
  )
}

function getFirebaseAuthClient() {
  const cfg = getFirebaseConfig()
  if (!hasValidFirebaseConfig()) {
    throw new Error('Google sign-in is not configured for this environment yet.')
  }
  const app = getApps().length ? getApp() : initializeApp(cfg)
  return getAuth(app)
}

export function isGoogleAuthAvailable() {
  return hasValidFirebaseConfig()
}

export async function signInWithGooglePopup() {
  const cfg = getFirebaseConfig()
  const auth = getFirebaseAuthClient()
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })

  try {
    const credential = await signInWithPopup(auth, provider)
    const idToken = await credential.user.getIdToken()
    const result = {
      idToken,
      email: credential.user.email || '',
      fullName: credential.user.displayName || '',
      avatarUrl: credential.user.photoURL || '',
    }
    // ChombuTar's authoritative session is the server HTTP-only cookie;
    // sign out of the client Firebase SDK once the verified token is retrieved.
    await signOut(auth).catch(() => {})
    return result
  } catch (err) {
    const code = err?.code || ''
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Google sign-in was cancelled.')
    }
    if (code === 'auth/popup-blocked') {
      throw new Error('Pop-up blocked by your browser. Allow pop-ups for this site and try again.')
    }
    if (code === 'auth/unauthorized-domain') {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain'
      throw new Error(
        `Domain "${host}" is not authorized for Google sign-in yet. Add "${host}" in Firebase Console → Authentication → Settings → Authorized domains (project ${cfg.projectId}).`,
      )
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error(`Google sign-in provider is not enabled in Firebase Authentication (project ${cfg.projectId}).`)
    }
    if (code === 'auth/network-request-failed') {
      throw new Error('Network error while connecting to Google. Check your connection and try again.')
    }
    throw new Error(err?.message || 'Google sign-in could not be completed.')
  }
}
