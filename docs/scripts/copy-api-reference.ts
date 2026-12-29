/**
 * Publishes the API reference on the French side too, in English, so that its readers keep their
 * menu and can change language from any page.
 */
import { cpSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const docs = fileURLToPath(new URL('..', import.meta.url));
const target = `${docs}fr/reference/api`;
rmSync(target, { recursive: true, force: true });
cpSync(`${docs}reference/api`, target, { recursive: true });
