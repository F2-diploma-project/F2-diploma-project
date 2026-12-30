import { reportError } from '../log';

describe('reportError', () => {
  it('пише подію й причину в журнал, а не ковтає збій мовчки', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    reportError('offline.sync_failed', new Error('storage'));
    reportError('auth.logout_failed', 'timeout');
    expect(warn.mock.calls).toEqual([['[offline.sync_failed] storage'], ['[auth.logout_failed] timeout']]);
    warn.mockRestore();
  });
});
