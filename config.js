// Configuration du site.
// 1) Colle ici la config Firebase de ton projet (Console Firebase > Paramètres du projet > Tes applis > Web).
//    Laisse apiKey vide pour tester en mode local (un seul navigateur, pas de partage).
// 2) Change le code MJ.
export const firebaseConfig = {
  apiKey: "AIzaSyCRN3pmWDtFQSe2I3oHBmW663OvBj-V26s",
  authDomain: "carte-anarchy.firebaseapp.com",
  databaseURL: "https://carte-anarchy-default-rtdb.firebaseio.com",
  projectId: "carte-anarchy",
  storageBucket: "carte-anarchy.firebasestorage.app",
  messagingSenderId: "908054143696",
  appId: "1:908054143696:web:7feead670ae7b7643434d5"
};

export const GM_PIN = "MrJohnson-Paie";

// Nom de la salle par défaut (on peut en ouvrir d'autres avec #nom-de-salle dans l'adresse).
export const DEFAULT_ROOM = "anarchy";
