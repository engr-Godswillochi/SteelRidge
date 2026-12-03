// Copies the APK Gradle built to apk/SteelRidge-v<version>-<build>.apk
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';

const build = process.argv[2] ?? 'debug';
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const from = `android/app/build/outputs/apk/${build}/app-${build}.apk`;
const to = `apk/SteelRidge-v${version}-${build}.apk`;
mkdirSync('apk', { recursive: true });
copyFileSync(from, to);
console.log(`APK: ${to}`);
