// Claude plugin options: CLAUDE_PLUGIN_OPTION_* values reach the env names the server reads.
// Run: npm run build:server && node scripts/probe-plugin-options.mjs
import { applyPluginOptions } from '../dist/core/pluginOptions.js';

let pass = 0, fail = 0;
const check = (name, cond, detail) => { if (cond) { pass++; console.log(`  ok  ${name}`); } else { fail++; console.log(`FAIL  ${name} :: ${detail}`); } };

let env = {
  CLAUDE_PLUGIN_OPTION_GOOGLE_CREDENTIALS_FILE: 'C:\\keys\\gsc.json',
  CLAUDE_PLUGIN_OPTION_DATAFORSEO_USERNAME: 'seo@agency.co.uk',
  CLAUDE_PLUGIN_OPTION_DATAFORSEO_PASSWORD: 's3cretpass',
};
let set = applyPluginOptions(env);
check('the credentials file maps to GOOGLE_APPLICATION_CREDENTIALS', env.GOOGLE_APPLICATION_CREDENTIALS === 'C:\\keys\\gsc.json', env.GOOGLE_APPLICATION_CREDENTIALS);
check('DataForSEO login and password map across', env.DATAFORSEO_USERNAME === 'seo@agency.co.uk' && env.DATAFORSEO_PASSWORD === 's3cretpass', JSON.stringify(env));
check('it reports what it set', set.length === 3, JSON.stringify(set));

env = { CLAUDE_PLUGIN_OPTION_MAJESTIC_API_KEY: 'from-plugin', MAJESTIC_API_KEY: 'real-shell-key' };
applyPluginOptions(env);
check('a real value already set under the usual name wins', env.MAJESTIC_API_KEY === 'real-shell-key', env.MAJESTIC_API_KEY);

env = { CLAUDE_PLUGIN_OPTION_CRUX_API_KEY: 'AIzaRealKey', CRUX_API_KEY: '${user_config.crux_api_key}' };
applyPluginOptions(env);
check('an unsubstituted template under the usual name is replaced', env.CRUX_API_KEY === 'AIzaRealKey', env.CRUX_API_KEY);

env = { CLAUDE_PLUGIN_OPTION_MAJESTIC_API_KEY: '', CLAUDE_PLUGIN_OPTION_CRUX_API_KEY: '   ', CLAUDE_PLUGIN_OPTION_DATAFORSEO_USERNAME: '${user_config.dataforseo_username}' };
set = applyPluginOptions(env);
check('blank, whitespace and unsubstituted options set nothing', set.length === 0 && !('MAJESTIC_API_KEY' in env) && !('CRUX_API_KEY' in env) && !('DATAFORSEO_USERNAME' in env), JSON.stringify(env));

env = { CLAUDE_PLUGIN_OPTION_CRUX_API_KEY: '  AIzaPadded  ' };
applyPluginOptions(env);
check('values are trimmed', env.CRUX_API_KEY === 'AIzaPadded', JSON.stringify(env.CRUX_API_KEY));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
