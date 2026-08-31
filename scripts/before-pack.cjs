/**
 * electron-builder pre-pack guard.
 *
 * `scripts/build-native.mjs` compiles better-sqlite3 for the machine it runs
 * on. electron-builder will happily package that binary into a bundle for a
 * different architecture, producing an app that installs cleanly and then dies
 * on launch when dlopen refuses the wrong Mach-O.
 *
 * That failure is invisible until someone runs the app on the other kind of
 * Mac, which is exactly the sort of thing that ships. So it is checked here,
 * per architecture, and packaging stops rather than producing a broken artefact.
 */
/* eslint-disable @typescript-eslint/no-require-imports -- electron-builder
   loads this hook with require(), so it has to be CommonJS. */
const { readFileSync, existsSync } = require('node:fs');
const { resolve } = require('node:path');

/** Mach-O cpu types, from <mach/machine.h>. */
const CPU_TYPE_X86_64 = 0x01000007;
const CPU_TYPE_ARM64 = 0x0100000c;

const ARCH_NAMES = {
  [CPU_TYPE_X86_64]: 'x64',
  [CPU_TYPE_ARM64]: 'arm64',
};

/**
 * Read the architecture out of a Mach-O file.
 *
 * Parsed from the header rather than shelled out to `file`, so the check does
 * not depend on the wording of another tool's output.
 */
function machOArchitectures(path) {
  const buffer = readFileSync(path);
  if (buffer.length < 8) return [];

  const magic = buffer.readUInt32BE(0);

  // Universal ("fat") binary: a table of per-architecture slices.
  if (magic === 0xcafebabe || magic === 0xcafebabf) {
    const count = buffer.readUInt32BE(4);
    const architectures = [];
    for (let i = 0; i < count; i++) {
      const offset = 8 + i * (magic === 0xcafebabe ? 20 : 32);
      if (offset + 4 > buffer.length) break;
      architectures.push(ARCH_NAMES[buffer.readUInt32BE(offset)] ?? 'unknown');
    }
    return architectures;
  }

  // Thin 64-bit Mach-O, little-endian (0xfeedfacf) or big-endian.
  if (magic === 0xcffaedfe) return [ARCH_NAMES[buffer.readUInt32LE(4)] ?? 'unknown'];
  if (magic === 0xfeedfacf) return [ARCH_NAMES[buffer.readUInt32BE(4)] ?? 'unknown'];

  return [];
}

exports.default = async function beforePack(context) {
  if (context.electronPlatformName !== 'darwin') return;

  const target = context.arch === 1 ? 'x64' : context.arch === 3 ? 'arm64' : String(context.arch);
  const binary = resolve(__dirname, '..', 'native', 'electron', 'better_sqlite3.node');

  if (!existsSync(binary)) {
    throw new Error(
      `No Electron-ABI SQLite binary at ${binary}. Run \`pnpm rebuild:native\` before packaging.`,
    );
  }

  const found = machOArchitectures(binary);
  if (!found.includes(target)) {
    throw new Error(
      [
        `Refusing to package a ${target} app around a ${found.join('/') || 'unknown'} SQLite binary.`,
        '',
        'The bundle would install cleanly and then fail on launch, because the',
        'native addon cannot be loaded by a differently-architected Electron.',
        '',
        `Build on a ${target} machine, or restrict the target:`,
        `  pnpm --filter @jobos/desktop package -- --${found[0] ?? 'x64'}`,
      ].join('\n'),
    );
  }

  console.warn(`  • verified native SQLite binary matches ${target}`);
};
