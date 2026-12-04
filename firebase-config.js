// =========================================================================
// CONFIGURACIÓN DE FIREBASE — DOLCE MOOD (YA CONFIGURADA)
// =========================================================================

export const firebaseConfig = {
  apiKey: "AIzaSyCNW9yOYlGphwRCakE2FeWet_yuFX3Ri4c",
  authDomain: "dolce-mood.firebaseapp.com",
  projectId: "dolce-mood",
  storageBucket: "dolce-mood.firebasestorage.app",
  messagingSenderId: "761798090456",
  appId: "1:761798090456:web:0902a3574ec6a56da841ad",
  measurementId: "G-GT4W7V1KFB"
};

export const SELLER_NAMES = {
  "santybasecs97@gmail.com": "Santiago",
  "adrianaaa1703@gmail.com": "Adriana"
};

export function isFirebaseConfigured() {
  return (
    Boolean(firebaseConfig.apiKey) &&
    firebaseConfig.apiKey !== "TU_API_KEY" &&
    Boolean(firebaseConfig.projectId) &&
    firebaseConfig.projectId !== "TU_PROYECTO"
  );
}

export function getSellerDisplayName(email) {
  if (!email) return "Local";
  const key = email.trim().toLowerCase();
  return SELLER_NAMES[key] || key.split("@")[0];
}
