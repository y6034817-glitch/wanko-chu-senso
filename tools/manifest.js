// JSONを手で編集した後に実行: npm run manifest -- "更新内容"
import { writeManifest, readContentFiles } from '../server/content.js';
import { validateContent } from '../shared/validate.js';

const errors = validateContent(readContentFiles());
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log('manifest version', writeManifest(process.argv[2] || '手動更新').version);
