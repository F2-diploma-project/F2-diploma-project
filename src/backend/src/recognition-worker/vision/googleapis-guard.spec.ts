describe('test environment network guard', () => {
  it('throws on fetch to googleapis.com', async () => {
    await expect(fetch('https://generativelanguage.googleapis.com/v1beta/models')).rejects.toThrow(/googleapis/);
  });

  it('does not block other hosts at the guard level', async () => {
    await expect(fetch('http://127.0.0.1:1/')).rejects.not.toThrow(/googleapis/);
  });
});
