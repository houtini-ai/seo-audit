import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isNetworkPath, sanitizeProperty } from '../../src/core/paths.js';

describe('names made from a property', () => {
  it('stay in the reports folder, whatever the property is called', () => {
    const dir = path.resolve('reports');
    for (const s of ['../../evil', 'sc-domain:../../../x', 'https://x/../../../y', '..\\..\\evil', 'C:\\Windows\\evil', 'https://a.com/..%2f..%2fz', 'x\0y', '\\\\srv\\share\\x', '/etc/cron.d/x', '..', '.', ''])
      for (const end of ['-dashboard.html', '-report-a4.html', '.db']) expect(path.dirname(path.join(dir, `${sanitizeProperty(s)}${end}`)), s).toBe(dir);
  });
  it('knows a folder on another computer', () => {
    expect(['\\\\srv\\share', '//srv/share', ' \\\\srv\\share', '\\\\?\\C:\\x'].map(isNetworkPath)).toEqual([true, true, true, true]);
    expect(['C:\\data', '/home/me/data', 'data', 'D:/x'].map(isNetworkPath)).toEqual([false, false, false, false]);
  });
});
