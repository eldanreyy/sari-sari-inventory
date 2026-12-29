// Copies the browser files of the Firebase SDK into public/vendor, so the app also starts without internet.
// Run after updating the SDK: npm run sdk
import {readFileSync, writeFileSync} from 'node:fs';

for (const part of ['app', 'auth', 'firestore']) {
  const file = `firebase-${part}.js`, code = readFileSync(new URL('../node_modules/firebase/' + file, import.meta.url), 'utf8');
  writeFileSync(new URL('../public/vendor/' + file, import.meta.url),
    code.replace(/(from\s*)"https:\/\/www\.gstatic\.com\/firebasejs\/[\d.]+\/(firebase-app\.js)"/g, '$1"./$2"').replace(/\n\/\/# sourceMappingURL=.*/, ''));
}
