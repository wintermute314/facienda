// Bundelt de nodige delen van de Firebase-SDK tot vendor/firebase.js.
// Gebruik: node tools/build-vendor.mjs [versie]   (vraagt npm en internet; enkel nodig bij een update)
import { execSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const version = process.argv[2] || '13.3.0';
const out = resolve('vendor/firebase.js');
const dir = mkdtempSync(join(tmpdir(), 'fb-'));
writeFileSync(join(dir, 'package.json'), '{"private":true}');
writeFileSync(join(dir, 'entry.js'), `
export { initializeApp } from 'firebase/app';
export { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut, setPersistence, indexedDBLocalPersistence } from 'firebase/auth';
export { getFunctions, httpsCallable } from 'firebase/functions';
export { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, collection, doc, setDoc, updateDoc, deleteDoc, onSnapshot, writeBatch, serverTimestamp, query, where, getDocs } from 'firebase/firestore';
`);
execSync(`npm i firebase@${version} esbuild@0.25.0 --silent`, { cwd: dir, stdio: 'inherit' });
execSync(`npx esbuild entry.js --bundle --format=esm --minify --legal-comments=eof --outfile=${out}`, { cwd: dir, stdio: 'inherit' });
console.log(`vendor/firebase.js gemaakt met firebase ${version}`);
