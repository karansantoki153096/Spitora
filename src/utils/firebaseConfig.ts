import firebaseConfig from '../../firebase-applet-config.json';

export interface FirebaseAppletConfig {
  projectId?: string;
  appId?: string;
  apiKey?: string;
  authDomain?: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
}

export const FIREBASE_APPLET_CONFIG = firebaseConfig as FirebaseAppletConfig;

export function isFirebaseConfigured(): boolean {
  return Boolean(
    FIREBASE_APPLET_CONFIG?.apiKey?.trim() &&
      FIREBASE_APPLET_CONFIG?.authDomain?.trim()
  );
}

export function isFirestoreConfigured(): boolean {
  return Boolean(
    isFirebaseConfigured() &&
      FIREBASE_APPLET_CONFIG?.projectId?.trim() &&
      FIREBASE_APPLET_CONFIG?.firestoreDatabaseId?.trim()
  );
}
