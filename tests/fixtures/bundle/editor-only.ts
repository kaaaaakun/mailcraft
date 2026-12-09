// Entry for tests/bundle.test.ts: an app that embeds the editor but never uses templates or the sample.
import { createEditor } from '../../../src/index';
export const mount = createEditor;
