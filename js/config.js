// Firebase-webconfiguratie. Dit is geen geheim: de beveiliging zit in firestore.rules,
// die enkel de ingelogde eigenaar toegang geven tot zijn eigen gegevens.
// Staat hier null, dan draait de app in demomodus met voorbeeldtaken op dit toestel.
export const firebaseConfig = {
  apiKey: 'AIzaSyB1p5nVeRIDcRKUwLuuzb7WaiG436x9i70',
  authDomain: 'facienda-360b6.firebaseapp.com',
  projectId: 'facienda-360b6',
  storageBucket: 'facienda-360b6.firebasestorage.app',
  messagingSenderId: '449052029425',
  appId: '1:449052029425:web:a48a2f2c22874df62ad450',
};
