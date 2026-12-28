import { expect, it } from 'vitest';
import { ModelMissingError, modelInstall } from '../../src/core/localModel.js';
import { modelReady } from '../../src/core/research/coverage.js';
import { failureHtml } from '../../src/ui/lib/h.js';

const copied = (html: string): string | undefined => /data-ask-copy="([^"]*)"/.exec(html)?.[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&');
it('the message ends with the command, so copying to the end is safe', () => { for (const e of [new ModelMissingError(), new ModelMissingError('It would not start (a reason).')]) expect(e.message.endsWith(` ${modelInstall()}`)).toBe(true); expect(modelInstall()).toMatch(/@\d+\.\d+\.\d+$/); });
it('a report passes the message on unchanged', async () => { const e = new ModelMissingError(); await expect(modelReady(async () => { throw e; })).rejects.toBe(e); });
it('the page copies the command and nothing else', () => {
  const html = failureHtml(new ModelMissingError().message, 'Nothing was spent.');
  expect(copied(html)).toBe(modelInstall()); expect(copied(failureHtml(`${modelInstall()}. Nothing was spent.`))).toBe(modelInstall()); expect(html.match(/Nothing was spent/g)).toHaveLength(1);
});
it('any other failure is one safe sentence', () => { const html = failureHtml('No <b>luck</b>.', 'Nothing was spent.'); expect(html).toContain('No &lt;b&gt;luck&lt;/b&gt;. Nothing was spent.'); expect(copied(html)).toBeUndefined(); });
