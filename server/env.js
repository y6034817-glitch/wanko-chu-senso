// .env があれば読み込む(Gitには含めない)
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../.env', import.meta.url));
if (fs.existsSync(file) && !process.env.WANKO_NO_ENV) process.loadEnvFile(file);
