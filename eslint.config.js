import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  // scripts/hub/session.js, companion.js, webgpu-webgl.js, catalogue-check.mjs and harness/ are the AI Hub's own, vendored unmodified (docs/game/session.md)
  { ignores: ['dist', 'dist-single', 'bundle', 'node_modules', '.scratch', 'public', '.claude/worktrees', 'scripts/hub/session.js', 'scripts/hub/companion.js', 'scripts/hub/webgpu-webgl.js', 'scripts/hub/catalogue-check.mjs', 'scripts/hub/harness'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts'],
    languageOptions: { globals: globals.browser },
  },
  {
    // Every runtime has its own `**` (src/engine/math.ts); whole powers of two are exact.
    files: ['src/**/*.ts'],
    ignores: ['src/**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...["BinaryExpression[operator='**']:not([left.value=2][right.raw=/^\\d+$/]):not([left.value=2][right.operator='-'][right.argument.raw=/^\\d+$/])", "AssignmentExpression[operator='**=']", "MemberExpression[object.name='Math'][property.name='pow']", "MemberExpression[object.name='Math'][property.value='pow']"].map((selector) => ({
          selector,
          message: 'Use pow, sq or cube of src/engine/math.ts: the same in every browser and in Node, so a recording replays.',
        })),
      ],
    },
  },
  {
    files: ['scripts/**/*.mjs', '*.config.{js,ts}'],
    languageOptions: { globals: globals.node },
  },
  {
    // Playwright page.evaluate callbacks run in the browser.
    files: ['scripts/e2e.mjs', 'scripts/e2e-moves.mjs', 'scripts/e2e-systems.mjs', 'scripts/e2e-riftlight.mjs', 'scripts/e2e-hub.mjs', 'scripts/e2e-hub-companion.mjs', 'scripts/e2e-hub-webgl.mjs', 'scripts/lang-audit.mjs', 'scripts/hub/package.mjs', 'scripts/bundle/check.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
);
