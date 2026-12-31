// Local preview only (never used by `npm run build`): the same app and proxy
// as vite.config.js, answering whatever Host the preview gateway sends.
import { mergeConfig } from 'vite';
import base from './vite.config.js';

export default mergeConfig(base, { server: { allowedHosts: true } });
