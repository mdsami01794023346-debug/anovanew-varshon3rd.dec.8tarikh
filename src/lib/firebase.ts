import { initializeApp } from "firebase/app";
import { getDatabase, goOffline } from "firebase/database";

// Check if user has explicitly supplied private Firebase credentials via environment variables
const metaEnv = ((import.meta as any).env || {}) as Record<string, string | undefined>;

export const isFirebaseConfigured = Boolean(
  metaEnv.VITE_FIREBASE_API_KEY &&
  metaEnv.VITE_FIREBASE_DATABASE_URL
);

// Safe isolated dummy configuration when no private project is linked, preventing unwanted cloud writes
const firebaseConfig = {
  apiKey: metaEnv.VITE_FIREBASE_API_KEY || "AIzaSy-isolated-local-placeholder-key",
  authDomain: metaEnv.VITE_FIREBASE_AUTH_DOMAIN || "localhost",
  databaseURL: metaEnv.VITE_FIREBASE_DATABASE_URL || "https://local-isolated-app.firebaseio.com",
  projectId: metaEnv.VITE_FIREBASE_PROJECT_ID || "isolated-project",
  storageBucket: metaEnv.VITE_FIREBASE_STORAGE_BUCKET || "",
  messagingSenderId: metaEnv.VITE_FIREBASE_MESSAGING_SENDER_ID || "",
  appId: metaEnv.VITE_FIREBASE_APP_ID || ""
};

export const app = initializeApp(firebaseConfig);
export const db = getDatabase(app);

// Disconnect from network immediately if unconfigured to prevent connection attempts and warning logs
if (!isFirebaseConfigured) {
  try {
    goOffline(db);
  } catch (_) {}
}

