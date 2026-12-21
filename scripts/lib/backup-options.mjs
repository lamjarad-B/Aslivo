import { parseArgs } from 'node:util';
export function backupOptions(mode, args = process.argv.slice(2)) {
  const value = { type: 'string' };
  const options =
    mode === 'backup'
      ? { out: value, plaintext: { type: 'boolean' } }
      : { file: value, into: value, 'restore-bucket': value };
  return parseArgs({ options, args: args[0] === '--' ? args.slice(1) : args, strict: true }).values;
}
