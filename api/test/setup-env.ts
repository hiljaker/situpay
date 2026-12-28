import { config } from 'dotenv';
import path from 'node:path';

config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

process.env.NODE_ENV = 'test';
process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  'postgresql://situpay:situpay@localhost:54320/situpay_test?schema=public';
